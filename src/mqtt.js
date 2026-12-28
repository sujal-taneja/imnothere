/**
 * imnothere — MQTT 3.1.1 + Meta LightSpeed frame parser filter.
 * Handles QoS-1 PUBACK generation and batched /ls_req task stripping (label 21 = read).
 */
(function (root) {
  "use strict";

  const MAX_VARINT = 268435455; // MQTT 3.1.1 4-byte max
  const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;
  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

  function readVarint(bytes, start) {
    const offset = start || 0;
    let value = 0;
    let mul = 1;
    const end = Math.min(bytes.length, offset + 4);
    for (let i = offset; i < end; i++) {
      const b = bytes[i];
      value += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) {
        if (i > offset && b === 0) return null;
        return { value, next: i + 1 };
      }
      mul *= 128;
    }
    return null;
  }

  function writeVarint(n) {
    if (!Number.isInteger(n) || n < 0 || n > MAX_VARINT) return null;
    const out = [];
    let rem = n;
    do {
      let b = rem % 128;
      rem = Math.floor(rem / 128);
      if (rem > 0) b |= 0x80;
      out.push(b);
    } while (rem > 0);
    return out;
  }

  function decodeUtf8(bytes) {
    if (!decoder) return null;
    try {
      return decoder.decode(bytes);
    } catch (_) {
      return null;
    }
  }

  function encodeUtf8(str) {
    if (!encoder) return null;
    try {
      return encoder.encode(str);
    } catch (_) {
      return null;
    }
  }

  function parseMqttPublish(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
    const flags = bytes[0];
    if ((flags >> 4) !== 3) return null; // Not PUBLISH
    const qos = (flags >> 1) & 3;
    if (qos === 3) return null;

    const len = readVarint(bytes, 1);
    if (!len || len.next + len.value !== bytes.length) return null;

    const headerStart = len.next;
    if (headerStart + 2 > bytes.length) return null;
    const topicLen = (bytes[headerStart] << 8) | bytes[headerStart + 1];
    if (topicLen === 0) return null;

    const topicStart = headerStart + 2;
    const topicEnd = topicStart + topicLen;
    const headerEnd = topicEnd + (qos > 0 ? 2 : 0);
    if (headerEnd > bytes.length) return null;

    const topic = decodeUtf8(bytes.subarray(topicStart, topicEnd));
    if (topic === null) return null;

    const packetId = qos > 0 ? ((bytes[topicEnd] << 8) | bytes[topicEnd + 1]) : null;
    return {
      flags,
      qos,
      topic,
      packetId,
      header: bytes.subarray(headerStart, headerEnd),
      payloadBytes: bytes.subarray(headerEnd)
    };
  }

  function encodeMqttPublish(flags, header, payloadBytes) {
    if (!(header instanceof Uint8Array) || !(payloadBytes instanceof Uint8Array)) return null;
    const remLen = header.length + payloadBytes.length;
    const lenBytes = writeVarint(remLen);
    if (!lenBytes) return null;
    const out = new Uint8Array(1 + lenBytes.length + remLen);
    out[0] = flags & 0xff;
    out.set(lenBytes, 1);
    out.set(header, 1 + lenBytes.length);
    out.set(payloadBytes, 1 + lenBytes.length + header.length);
    return out;
  }

  function buildMqttPubAck(frame) {
    if (!frame || frame.qos !== 1 || frame.packetId === null) return null;
    return new Uint8Array([0x40, 0x02, (frame.packetId >> 8) & 0xff, frame.packetId & 0xff]);
  }

  function isReadTask(task) {
    // Never classify a send by looking for keywords in its message text.
    return task?.label === 21 || task?.label === "21";
  }

  /**
   * Filter a parsed /ls_req JSON payload string.
   * Returns { changed, dropAll, rewrittenJson, strippedReadJson, category, reason }
   */
  function filterLightspeedPayload(jsonText, opts) {
    const noChange = { changed: false };
    if (typeof jsonText !== "string" || !jsonText || !opts || !opts.ghostDirect) return noChange;

    let req;
    try {
      req = JSON.parse(jsonText);
    } catch (_) {
      return noChange;
    }
    if (!req || typeof req !== "object" || Array.isArray(req)) return noChange;
    if (typeof req.payload !== "string") return noChange;

    let inner;
    try {
      inner = JSON.parse(req.payload);
    } catch (_) {
      return noChange;
    }
    if (!inner || typeof inner !== "object" || Array.isArray(inner)) return noChange;
    if (!Array.isArray(inner.tasks)) return noChange;

    const kept = [];
    const strippedRead = [];

    for (let i = 0; i < inner.tasks.length; i++) {
      const task = inner.tasks[i];
      if (isReadTask(task)) {
        strippedRead.push(task);
        continue;
      }
      kept.push(task);
    }

    if (strippedRead.length === 0) return noChange;

    const reason = "ls_req:label=21" + (kept.length > 0 ? " (stripped from batch)" : "");
    const replayInner = Object.assign({}, inner, { tasks: strippedRead });
    const replayReq = Object.assign({}, req, { payload: JSON.stringify(replayInner) });
    const strippedReadJson = JSON.stringify(replayReq);

    if (kept.length === 0) {
      return {
        changed: true,
        dropAll: true,
        strippedReadJson,
        category: "ghostDirect",
        reason
      };
    }

    const nextInner = Object.assign({}, inner, { tasks: kept });
    const nextReq = Object.assign({}, req, { payload: JSON.stringify(nextInner) });
    return {
      changed: true,
      dropAll: false,
      rewrittenJson: JSON.stringify(nextReq),
      strippedReadJson,
      category: "ghostDirect",
      reason
    };
  }

  /**
   * Filter an outgoing binary MQTT PUBLISH frame.
   * Returns { action: "pass" | "drop" | "rewrite", bytes?, pubAck?, replayBytes?, category?, reason? }
   */
  function filterMqttPublish(bytes, settings, allowDirectBypass) {
    if (!settings || !settings.enabled) return { action: "pass" };
    const frame = parseMqttPublish(bytes);
    if (!frame) return { action: "pass" };

    const topic = frame.topic;
    const payloadText = decodeUtf8(frame.payloadBytes);
    const pubAck = buildMqttPubAck(frame);

    // 1. /ls_req (batched LightSpeed tasks: DM read receipts)
    if (topic === "/ls_req" && payloadText !== null) {
      const res = filterLightspeedPayload(payloadText, {
        ghostDirect: !!settings.ghostDirect && !allowDirectBypass
      });
      if (!res.changed) return { action: "pass" };

      let replayBytes = null;
      if (res.strippedReadJson) {
        const rb = encodeUtf8(res.strippedReadJson);
        if (rb) replayBytes = encodeMqttPublish(frame.flags, frame.header, rb);
      }

      if (res.dropAll) {
        if (frame.qos === 2) return { action: "pass" };
        return {
          action: "drop",
          category: res.category,
          reason: res.reason,
          pubAck,
          replayBytes: replayBytes || bytes.slice()
        };
      }

      const encodedPayload = encodeUtf8(res.rewrittenJson);
      const rewrittenFrame = encodedPayload
        ? encodeMqttPublish(frame.flags, frame.header, encodedPayload)
        : null;
      if (!rewrittenFrame) return { action: "pass" };

      return {
        action: "rewrite",
        bytes: rewrittenFrame,
        category: res.category,
        reason: res.reason,
        replayBytes
      };
    }

    return { action: "pass" };
  }

  const api = {
    readVarint,
    writeVarint,
    parseMqttPublish,
    encodeMqttPublish,
    buildMqttPubAck,
    filterLightspeedPayload,
    filterMqttPublish
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.__InstaShadeMqtt = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
