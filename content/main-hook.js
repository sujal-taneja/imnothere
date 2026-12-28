/**
 * imnothere — MAIN-world network & WebSocket interceptor.
 * Runs at document_start before Instagram's own scripts initialize.
 */
(function () {
  "use strict";

  if (window.__InstaShadeInstalled) return;
  window.__InstaShadeInstalled = true;

  const rules = globalThis.__InstaShadeRules;
  const mqtt = globalThis.__InstaShadeMqtt;
  const mediaIndexMod = globalThis.__InstaShadeMediaIndex;
  if (!rules) return;

  const mediaIndex = mediaIndexMod ? mediaIndexMod.createMediaIndex(700) : null;
  const scannedScripts = new WeakSet();

  function scanSsrScripts() {
    if ((!settings.downloads && !settings.profilePicZoom) || !mediaIndex || typeof document === "undefined") return;
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (let i = 0; i < scripts.length; i++) {
        if (scannedScripts.has(scripts[i])) continue;
        const txt = scripts[i].textContent;
        if (txt) scannedScripts.add(scripts[i]);
        if (txt && txt.length > 60) mediaIndex.ingestJsonText(txt);
      }
    } catch (_) {}
  }

  function isMediaResponseUrl(url) {
    if ((!settings.downloads && !settings.profilePicZoom) || typeof url !== "string") return false;
    return (
      url.indexOf("/graphql/query") !== -1 ||
      url.indexOf("/api/graphql") !== -1 ||
      url.indexOf("/api/v1/feed/") !== -1 ||
      url.indexOf("/api/v1/reels/") !== -1 ||
      url.indexOf("/api/v1/clips/") !== -1 ||
      url.indexOf("/api/v1/media/") !== -1 ||
      url.indexOf("/api/v1/users/") !== -1
    );
  }

  function sniffFetchPromise(promise, url) {
    if (!mediaIndex || !isMediaResponseUrl(url)) return promise;
    try {
      promise
        .then(function (resp) {
          if (!resp || !resp.ok || typeof resp.clone !== "function") return;
          resp
            .clone()
            .text()
            .then(function (txt) {
              mediaIndex.ingestJsonText(txt);
            })
            .catch(function () {});
        })
        .catch(function () {});
    } catch (_) {}
    return promise;
  }

  const STORAGE_CACHE_KEY = "__instashade_settings_v1";
  const CHANNEL_TO_MAIN = "instashade:to-main";
  const CHANNEL_TO_BRIDGE = "instashade:to-bridge";
  const MAX_LOG = 30;

  let settings = Object.assign({}, rules.DEFAULT_SETTINGS);
  try {
    const cached = window.localStorage.getItem(STORAGE_CACHE_KEY);
    if (cached) {
      settings = Object.assign({}, rules.DEFAULT_SETTINGS, JSON.parse(cached));
    }
  } catch (_) {}

  const stats = {
    total: 0,
    byCategory: {
      ghostStory: 0,
      ghostDirect: 0,
      ghostLive: 0,
      hideAds: 0
    },
    log: []
  };

  let pendingDirectWs = [];
  let pendingDirectHttp = [];
  let pendingStoryHttp = [];
  const MAX_PENDING_DIRECT = 20;
  const MAX_PENDING_STORY = 25;

  function currentPagePath() {
    try {
      return window.location.pathname.replace(/\/+$/, "");
    } catch (_) {
      return "";
    }
  }

  function queueDirectWs(ws, data) {
    pendingDirectWs.push({ ws, data, path: currentPagePath(), ts: Date.now() });
    if (pendingDirectWs.length > MAX_PENDING_DIRECT) pendingDirectWs.shift();
  }

  function queueDirectHttp(req) {
    pendingDirectHttp.push(Object.assign({}, req, { path: currentPagePath(), ts: Date.now() }));
    if (pendingDirectHttp.length > MAX_PENDING_DIRECT) pendingDirectHttp.shift();
  }

  function queueStoryHttp(req) {
    pendingStoryHttp.push(Object.assign({}, req, { path: currentPagePath(), ts: Date.now() }));
    if (pendingStoryHttp.length > MAX_PENDING_STORY) pendingStoryHttp.shift();
  }

  function hasPendingDirect() {
    return pendingDirectWs.length > 0 || pendingDirectHttp.length > 0;
  }

  function hasPendingStory() {
    return pendingStoryHttp.length > 0;
  }

  function buildReplayHeaders(headersObj, bodyStr) {
    const out = Object.assign({}, headersObj || {});
    delete out["content-length"];
    delete out["host"];
    if (bodyStr && !out["content-type"]) {
      const trimmed = bodyStr.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        out["content-type"] = "application/json";
      } else {
        out["content-type"] = "application/x-www-form-urlencoded";
      }
    }
    return out;
  }

  function emitSyntheticPubAck(ws, pubAckBytes) {
    if (!ws || !pubAckBytes || typeof MessageEvent !== "function") return;
    let payload = pubAckBytes.buffer.slice(
      pubAckBytes.byteOffset,
      pubAckBytes.byteOffset + pubAckBytes.byteLength
    );
    try {
      if (ws.binaryType === "blob" && typeof Blob === "function") {
        payload = new Blob([pubAckBytes]);
      }
    } catch (_) {}
    let origin = "";
    try {
      origin = new URL(ws.url).origin;
    } catch (_) {}
    setTimeout(function () {
      try {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.dispatchEvent(new MessageEvent("message", { data: payload, origin }));
      } catch (_) {}
    }, 0);
  }

  function toUint8Array(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    return null;
  }

  function formatOutgoingBinaryLike(original, rewrittenU8) {
    if (original instanceof ArrayBuffer) {
      return rewrittenU8.buffer.slice(
        rewrittenU8.byteOffset,
        rewrittenU8.byteOffset + rewrittenU8.byteLength
      );
    }
    return rewrittenU8;
  }

  function debugTrace(transport, detail) {
    if (window.__instashadeDebug) {
      try {
        console.debug("[imnothere]", transport, detail);
      } catch (_) {}
    }
  }

  const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const nativeSendBeacon =
    typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function"
      ? navigator.sendBeacon.bind(navigator)
      : null;
  const nativeWsSend =
    typeof WebSocket !== "undefined" && WebSocket.prototype
      ? WebSocket.prototype.send
      : null;

  const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;

  function notifyBridge(type, payload) {
    try {
      window.postMessage(
        { __channel: CHANNEL_TO_BRIDGE, type, payload },
        window.location.origin
      );
    } catch (_) {}
  }

  function recordBlock(category, transport, reason) {
    stats.total += 1;
    stats.byCategory[category] = (stats.byCategory[category] || 0) + 1;
    const entry = {
      ts: Date.now(),
      category,
      transport,
      reason: String(reason || category).slice(0, 90)
    };
    stats.log.unshift(entry);
    if (stats.log.length > MAX_LOG) stats.log.length = MAX_LOG;
    notifyBridge("BLOCK_EVENT", {
      entry,
      total: stats.total,
      byCategory: Object.assign({}, stats.byCategory),
      hasPendingDirect: hasPendingDirect(),
      hasPendingStory: hasPendingStory()
    });
  }

  function decodeBinary(data) {
    if (!data) return "";
    if (typeof data === "string") return data;
    try {
      if (data instanceof ArrayBuffer) {
        return textDecoder ? textDecoder.decode(new Uint8Array(data)) : "";
      }
      if (ArrayBuffer.isView(data)) {
        const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        return textDecoder ? textDecoder.decode(view) : "";
      }
    } catch (_) {}
    return "";
  }

  function serializeBody(body) {
    if (!body) return "";
    if (typeof body === "string") return body;
    if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
      return body.toString();
    }
    if (typeof FormData !== "undefined" && body instanceof FormData) {
      const parts = [];
      try {
        body.forEach(function (val, key) {
          if (typeof val === "string") {
            parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(val));
          }
        });
      } catch (_) {}
      return parts.join("&");
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return decodeBinary(body);
    }
    return "";
  }

  function extractHeadersObj(headers) {
    const out = {};
    if (!headers) return out;
    try {
      if (typeof Headers !== "undefined" && headers instanceof Headers) {
        headers.forEach(function (v, k) {
          out[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(headers)) {
        for (let i = 0; i < headers.length; i++) {
          if (headers[i] && headers[i].length >= 2) {
            out[String(headers[i][0]).toLowerCase()] = String(headers[i][1]);
          }
        }
      } else if (typeof headers === "object") {
        const keys = Object.keys(headers);
        for (let i = 0; i < keys.length; i++) {
          out[keys[i].toLowerCase()] = String(headers[keys[i]]);
        }
      }
    } catch (_) {}
    return out;
  }

  function makeFakeOkResponse() {
    return new Response(JSON.stringify({ status: "ok", data: {} }), {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json" }
    });
  }

  // Hook window.fetch
  if (nativeFetch) {
    window.fetch = function instashadeFetch(input, init) {
      let url = "";
      let headersObj = {};
      let bodyStr = "";
      let isRequestObj = typeof Request !== "undefined" && input instanceof Request;

      if (typeof input === "string") {
        url = input;
      } else if (input && typeof input.url === "string") {
        url = input.url;
        headersObj = extractHeadersObj(input.headers);
      } else if (input && typeof input.toString === "function") {
        url = input.toString();
      }

      if (init && init.headers) {
        headersObj = Object.assign(headersObj, extractHeadersObj(init.headers));
      }

      if (init && init.body !== undefined && init.body !== null) {
        bodyStr = serializeBody(init.body);
      }

      const checkAndMaybeBlock = function (resolvedBody) {
        const friendly = rules.extractFriendlyName(resolvedBody, headersObj);
        if (friendly) debugTrace("fetch", friendly);
        const hit = rules.classifyHttp(settings, url, resolvedBody, friendly);
        if (hit) {
          if (hit.category === "ghostDirect" || hit.category === "ghostStory") {
            const method = (init && init.method) || (isRequestObj && input.method) || "POST";
            const saved = {
              url,
              init: {
                method,
                headers: buildReplayHeaders(headersObj, resolvedBody),
                body: resolvedBody || undefined,
                credentials: (init && init.credentials) || "include"
              }
            };
            if (hit.category === "ghostDirect") queueDirectHttp(saved);
            else queueStoryHttp(saved);
          }
          recordBlock(hit.category, "fetch", hit.reason);
          return true;
        }
        return false;
      };

      // Synchronous check first (covers URL-only matches & init.body)
      if (checkAndMaybeBlock(bodyStr)) {
        return Promise.resolve(makeFakeOkResponse());
      }

      // If caller passed a Request object with an unread POST body, inspect a clone first
      if (
        isRequestObj &&
        (!init || init.body === undefined) &&
        input.method &&
        input.method.toUpperCase() !== "GET" &&
        input.method.toUpperCase() !== "HEAD" &&
        settings.enabled
      ) {
        try {
          const cloned = input.clone();
          return cloned
            .text()
            .then(function (txt) {
              if (checkAndMaybeBlock(txt)) {
                return makeFakeOkResponse();
              }
              return sniffFetchPromise(nativeFetch(input, init), url);
            }, function () {
              return sniffFetchPromise(nativeFetch(input, init), url);
            });
        } catch (_) {}
      }

      return sniffFetchPromise(nativeFetch(input, init), url);
    };
  }

  // Hook XMLHttpRequest
  if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      this.__igShade = {
        method: String(method || "GET").toUpperCase(),
        url: String(url || ""),
        headers: {}
      };
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      if (this.__igShade && name) {
        this.__igShade.headers[String(name).toLowerCase()] = String(value);
      }
      return origSetHeader.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      const meta = this.__igShade;
      if (meta && settings.enabled) {
        const bodyStr = serializeBody(body);
        const friendly = rules.extractFriendlyName(bodyStr, meta.headers);
        if (friendly) debugTrace("xhr", friendly);
        const hit = rules.classifyHttp(settings, meta.url, bodyStr, friendly);

        if (hit) {
          if (hit.category === "ghostDirect" || hit.category === "ghostStory") {
            const saved = {
              url: meta.url,
              init: {
                method: meta.method || "POST",
                headers: buildReplayHeaders(meta.headers, bodyStr),
                body: bodyStr || undefined,
                credentials: "include"
              }
            };
            if (hit.category === "ghostDirect") queueDirectHttp(saved);
            else queueStoryHttp(saved);
          }
          recordBlock(hit.category, "xhr", hit.reason);

          const xhr = this;
          const fakeJson = '{"status":"ok","data":{}}';
          Promise.resolve().then(function () {
            try {
              Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
              Object.defineProperty(xhr, "status", { value: 200, configurable: true });
              Object.defineProperty(xhr, "statusText", { value: "OK", configurable: true });
              Object.defineProperty(xhr, "responseText", { value: fakeJson, configurable: true });
              Object.defineProperty(xhr, "response", {
                value: xhr.responseType === "json" ? { status: "ok", data: {} } : fakeJson,
                configurable: true
              });
            } catch (_) {}
            try {
              xhr.dispatchEvent(new Event("readystatechange"));
              xhr.dispatchEvent(new ProgressEvent("load"));
              xhr.dispatchEvent(new ProgressEvent("loadend"));
            } catch (_) {}
          });
          return;
        }
      }
      if (meta && mediaIndex && isMediaResponseUrl(meta.url)) {
        try {
          this.addEventListener(
            "load",
            function () {
              try {
                if (this.responseType === "" || this.responseType === "text") {
                  if (typeof this.responseText === "string") {
                    mediaIndex.ingestJsonText(this.responseText);
                  }
                } else if (this.responseType === "json" && this.response) {
                  mediaIndex.ingestObject(this.response);
                }
              } catch (_) {}
            },
            { once: true }
          );
        } catch (_) {}
      }
      return origSend.apply(this, arguments);
    };
  }

  // Hook navigator.sendBeacon
  if (nativeSendBeacon) {
    navigator.sendBeacon = function instashadeSendBeacon(url, data) {
      if (settings.enabled) {
        const bodyStr = serializeBody(data);
        const friendly = rules.extractFriendlyName(bodyStr);
        const hit = rules.classifyHttp(settings, url, bodyStr, friendly);
        if (hit) {
          recordBlock(hit.category, "beacon", hit.reason);
          return true;
        }
      }
      return nativeSendBeacon(url, data);
    };
  }

  // Hook WebSocket.prototype.send (LightSpeed MQTT + Blob + String)
  function processWsSend(ws, data, originalForFormat) {
    if (!settings.enabled) {
      return nativeWsSend.call(ws, data);
    }

    // Binary MQTT frames
    const u8 = toUint8Array(data);
    if (u8 && mqtt) {
      if (window.__instashadeDebug) {
        const parsed = mqtt.parseMqttPublish(u8);
        if (parsed) debugTrace("ws:mqtt", parsed.topic + " qos=" + parsed.qos);
      }
      const res = mqtt.filterMqttPublish(u8, settings, false);
      if (res.action === "drop") {
        if (res.category === "ghostDirect" && res.replayBytes) {
          queueDirectWs(ws, formatOutgoingBinaryLike(originalForFormat, res.replayBytes));
        }
        recordBlock(res.category, "ws", res.reason);
        if (res.pubAck) emitSyntheticPubAck(ws, res.pubAck);
        return;
      }
      if (res.action === "rewrite" && res.bytes) {
        if (res.category === "ghostDirect" && res.replayBytes) {
          queueDirectWs(ws, formatOutgoingBinaryLike(originalForFormat, res.replayBytes));
        }
        recordBlock(res.category, "ws", res.reason);
        return nativeWsSend.call(ws, formatOutgoingBinaryLike(originalForFormat, res.bytes));
      }
    }

    // Unknown frames pass through. Arbitrary chat text is never an operation.
    if (typeof data === "string" && mqtt && settings.ghostDirect) {
      const ls = mqtt.filterLightspeedPayload(data, { ghostDirect: true });
      if (ls.changed) {
        if (ls.strippedReadJson) queueDirectWs(ws, ls.strippedReadJson);
        recordBlock(ls.category, "ws", ls.reason);
        if (ls.dropAll) return;
        return nativeWsSend.call(ws, ls.rewrittenJson);
      }
    }

    return nativeWsSend.call(ws, data);
  }

  if (nativeWsSend) {
    WebSocket.prototype.send = function instashadeWsSend(data) {
      const ws = this;
      if (settings.enabled && typeof Blob === "function" && data instanceof Blob && typeof data.arrayBuffer === "function") {
        data
          .arrayBuffer()
          .then(function (buf) {
            if (ws.readyState === WebSocket.OPEN) {
              processWsSend(ws, buf, buf);
            }
          }, function () {
            if (ws.readyState === WebSocket.OPEN) {
              nativeWsSend.call(ws, data);
            }
          });
        return;
      }
      return processWsSend(ws, data, data);
    };
  }

  // Hook navigator.clipboard.writeText for Clean Share Links
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = function instashadeWriteText(text) {
      if (settings.cleanLinks && typeof text === "string" && typeof rules.cleanInstagramUrl === "function") {
        const cleaned = rules.cleanInstagramUrl(text);
        return origWriteText(cleaned);
      }
      return origWriteText(text);
    };
  }

  // Stop Story Auto-Advance on video ended (MAIN world capture)
  window.addEventListener(
    "ended",
    function (ev) {
      if (!settings.noStoryAutoAdvance) return;
      if (currentPagePath().indexOf("/stories") !== 0) return;
      const target = ev && ev.target;
      if (!target || target.tagName !== "VIDEO") return;
      ev.stopImmediatePropagation();
      ev.preventDefault();
      try {
        target.currentTime = 0;
        target.play().catch(function () {});
      } catch (_) {}
    },
    true
  );

  // Manual "Mark Current Chat Read" & "Mark Current Story Seen"
  function markCurrentChatRead() {
    const pathNow = currentPagePath();
    let replayed = 0;

    if (!settings.enabled || !settings.ghostDirect || !/^\/direct\/t\/[\w-]+$/.test(pathNow)) {
      return notifyBridge("MARK_READ_DONE", { replayed: 0 });
    }
    const wsToSend = pendingDirectWs.filter(e => e.path === pathNow);
    pendingDirectWs = pendingDirectWs.filter(e => e.path !== pathNow);

    for (let i = 0; i < wsToSend.length; i++) {
      const entry = wsToSend[i];
      const sock = entry.ws?.readyState === WebSocket.OPEN ? entry.ws : null;
      try {
        if (sock && nativeWsSend) {
          nativeWsSend.call(sock, entry.data);
          replayed += 1;
        }
      } catch (_) {}
    }

    const httpToSend = pendingDirectHttp.filter(e => e.path === pathNow);
    pendingDirectHttp = pendingDirectHttp.filter(e => e.path !== pathNow);

    for (let i = 0; i < httpToSend.length; i++) {
      const req = httpToSend[i];
      try {
        if (nativeFetch && req && req.url) {
          nativeFetch(req.url, req.init).catch(function () {});
          replayed += 1;
        }
      } catch (_) {}
    }

    notifyBridge("MARK_READ_DONE", { replayed });
  }

  function markCurrentStorySeen() {
    const pathNow = currentPagePath();
    let replayed = 0;

    if (!settings.enabled || !settings.ghostStory || !/^\/stories\/[^/]+\/\d+$/.test(pathNow)) {
      return notifyBridge("MARK_STORY_SEEN_DONE", { replayed: 0 });
    }
    const toSend = pendingStoryHttp.filter(e => e.path === pathNow);
    pendingStoryHttp = pendingStoryHttp.filter(e => e.path !== pathNow);

    for (let i = 0; i < toSend.length; i++) {
      const req = toSend[i];
      try {
        if (nativeFetch && req && req.url) {
          nativeFetch(req.url, req.init).catch(function () {});
          replayed += 1;
        }
      } catch (_) {}
    }

    notifyBridge("MARK_STORY_SEEN_DONE", { replayed });
  }

  // Bridge message listener
  window.addEventListener("message", function (ev) {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.__channel !== CHANNEL_TO_MAIN) return;

    if (msg.type === "SYNC_SETTINGS" && msg.payload) {
      settings = Object.assign({}, rules.DEFAULT_SETTINGS, msg.payload);
      if (!settings.enabled || !settings.ghostDirect) {
        pendingDirectWs = [];
        pendingDirectHttp = [];
      }
      if (!settings.enabled || !settings.ghostStory) pendingStoryHttp = [];
      try {
        window.localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(settings));
      } catch (_) {}
      notifyBridge("STATE_SNAPSHOT", {
        total: stats.total,
        byCategory: Object.assign({}, stats.byCategory),
        log: stats.log.slice(),
        hasPendingDirect: hasPendingDirect(),
        hasPendingStory: hasPendingStory()
      });
    } else if (msg.type === "GET_STATE") {
      notifyBridge("STATE_SNAPSHOT", {
        total: stats.total,
        byCategory: Object.assign({}, stats.byCategory),
        log: stats.log.slice(),
        hasPendingDirect: hasPendingDirect(),
        hasPendingStory: hasPendingStory()
      });
    } else if (msg.type === "MARK_READ") {
      markCurrentChatRead();
    } else if (msg.type === "MARK_STORY_SEEN") {
      markCurrentStorySeen();
    } else if (msg.type === "RESOLVE_MEDIA") {
      const reqId = msg.payload && msg.payload.reqId;
      let result = mediaIndex ? mediaIndex.resolve(msg.payload) : null;
      if (!result && mediaIndex) {
        // Re-scan SSR scripts in case Instagram injected new data-sjs on route change
        scanSsrScripts();
        result = mediaIndex.resolve(msg.payload);
      }
      notifyBridge("RESOLVE_MEDIA_RESULT", { reqId, result });
    } else if (msg.type === "RESOLVE_AVATAR") {
      const reqId = msg.payload && msg.payload.reqId;
      const username = msg.payload && msg.payload.username;
      let url = mediaIndex ? mediaIndex.resolveAvatar(username) : "";
      if (!url && mediaIndex) {
        scanSsrScripts();
        url = mediaIndex.resolveAvatar(username);
      }
      notifyBridge("RESOLVE_AVATAR_RESULT", { reqId, url });
    } else if (msg.type === "CLEAR_LOG") {
      stats.total = 0;
      stats.byCategory = {
        ghostStory: 0,
        ghostDirect: 0,
        ghostLive: 0,
        hideAds: 0
      };
      stats.log = [];
      notifyBridge("STATE_SNAPSHOT", {
        total: 0,
        byCategory: Object.assign({}, stats.byCategory),
        log: [],
        hasPendingDirect: hasPendingDirect(),
        hasPendingStory: hasPendingStory()
      });
    }
  });
})();
