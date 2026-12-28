"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../src/rules.js");
const mqtt = require("../src/mqtt.js");

const S = rules.DEFAULT_SETTINGS;
const enc = new TextEncoder();
const dec = new TextDecoder();

function makeMqttPublish(topic, payloadStr, qos = 1, packetId = 0x1234) {
  const topicBytes = enc.encode(topic);
  const payloadBytes = enc.encode(payloadStr);
  const headerLen = 2 + topicBytes.length + (qos > 0 ? 2 : 0);
  const header = new Uint8Array(headerLen);
  header[0] = (topicBytes.length >> 8) & 0xff;
  header[1] = topicBytes.length & 0xff;
  header.set(topicBytes, 2);
  if (qos > 0) {
    header[2 + topicBytes.length] = (packetId >> 8) & 0xff;
    header[3 + topicBytes.length] = packetId & 0xff;
  }
  const flags = 0x30 | ((qos & 3) << 1);
  return mqtt.encodeMqttPublish(flags, header, payloadBytes);
}

test("blocks legacy REST and GraphQL story seen mutations", () => {
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/stories/reel/seen", "", "")?.category,
    "ghostStory"
  );
  const gqlBody =
    "fb_api_req_friendly_name=PolarisStoriesV3SeenMutation&variables=%7B%22reelId%22%3A%22123%22%7D";
  const friendly = rules.extractFriendlyName(gqlBody);
  assert.equal(friendly, "PolarisStoriesV3SeenMutation");
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/graphql/query", gqlBody, friendly)?.category,
    "ghostStory"
  );
  assert.equal(
    rules.classifyHttp(
      S,
      "https://www.instagram.com/graphql/query",
      '{"variables":{"viewSeenAt":1735400000,"reelMediaId":"999"}}',
      ""
    )?.category,
    "ghostStory"
  );
});

test("does NOT block fetching stories tray or feed", () => {
  const trayBody = "fb_api_req_friendly_name=PolarisStoriesV3TrayQuery&variables=%7B%7D";
  const friendly = rules.extractFriendlyName(trayBody);
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/graphql/query", trayBody, friendly),
    null
  );
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/feed/reels_tray/", "", ""),
    null
  );
});

test("blocks DM read receipts over HTTP including IGDThreadReadStateMutation and query params", () => {
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/direct_v2/threads/123/items/456/seen/", "", "")?.category,
    "ghostDirect"
  );
  assert.equal(
    rules.classifyHttp(
      S,
      "https://www.instagram.com/graphql/query",
      "fb_api_req_friendly_name=IGDThreadReadStateMutation",
      "IGDThreadReadStateMutation"
    )?.category,
    "ghostDirect"
  );
  assert.equal(
    rules.classifyHttp(
      S,
      "https://www.instagram.com/graphql/query?fb_api_req_friendly_name=IGDMarkThreadAsRead",
      "",
      ""
    )?.category,
    "ghostDirect"
  );
});

test("does NOT block sending DMs over HTTP or LightSpeed WebSocket", () => {
  assert.equal(
    rules.classifyHttp(
      S,
      "https://www.instagram.com/api/v1/direct_v2/threads/broadcast/text/",
      "text=hello+world",
      ""
    ),
    null
  );
  const sendFrame = makeMqttPublish(
    "/ls_req",
    JSON.stringify({ payload: JSON.stringify({ tasks: [{ label: "46", payload: '{"text":"hi"}' }] }) })
  );
  assert.equal(mqtt.filterMqttPublish(sendFrame, S, false).action, "pass");
});

test("MQTT filter drops standalone label 21 read receipt and builds QoS-1 PUBACK", () => {
  const readFrame = makeMqttPublish(
    "/ls_req",
    JSON.stringify({
      payload: JSON.stringify({
        tasks: [{ label: "21", payload: '{"thread_id":123,"last_read_watermark_ts":999}' }]
      })
    }),
    1,
    0x2a0f
  );
  const res = mqtt.filterMqttPublish(readFrame, S, false);
  assert.equal(res.action, "drop");
  assert.equal(res.category, "ghostDirect");
  assert.deepEqual(Array.from(res.pubAck), [0x40, 0x02, 0x2a, 0x0f]);
  assert.ok(res.replayBytes instanceof Uint8Array);
  // Bypass allows it through
  assert.equal(mqtt.filterMqttPublish(readFrame, S, true).action, "pass");
});

test("MQTT filter surgically strips label 21 from batched /ls_req without dropping send task", () => {
  const batchFrame = makeMqttPublish(
    "/ls_req",
    JSON.stringify({
      payload: JSON.stringify({
        tasks: [
          { label: "46", payload: '{"text":"still sends"}' },
          { label: "21", payload: '{"thread_id":123,"last_read_watermark_ts":999}' }
        ]
      })
    }),
    1,
    0x0042
  );
  const res = mqtt.filterMqttPublish(batchFrame, S, false);
  assert.equal(res.action, "rewrite");
  assert.equal(res.category, "ghostDirect");
  const parsedOut = mqtt.parseMqttPublish(res.bytes);
  assert.equal(parsedOut.topic, "/ls_req");
  const outer = JSON.parse(dec.decode(parsedOut.payloadBytes));
  const inner = JSON.parse(outer.payload);
  assert.equal(inner.tasks.length, 1);
  assert.equal(inner.tasks[0].label, "46");
  // Replay frame contains only the stripped label 21 task
  const parsedReplay = mqtt.parseMqttPublish(res.replayBytes);
  const replayInner = JSON.parse(JSON.parse(dec.decode(parsedReplay.payloadBytes)).payload);
  assert.equal(replayInner.tasks.length, 1);
  assert.equal(replayInner.tasks[0].label, "21");
});

test("presence traffic passes through untouched now that hidePresence is removed", () => {
  const fgFrame = makeMqttPublish(
    "/ls_foreground_state",
    JSON.stringify({ in_foreground: true, in_foreground_device: true, keep_alive_timeout: 60 }),
    1,
    0x0007
  );
  assert.equal(mqtt.filterMqttPublish(fgFrame, S, false).action, "pass");
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/presence/", "", ""),
    null
  );
});

test("typing traffic passes through untouched now that antiTyping is removed", () => {
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/direct_v2/threads/broadcast/typing/", "", ""),
    null
  );
  const typingFrame = makeMqttPublish(
    "/ls_req",
    JSON.stringify({ payload: JSON.stringify({ tasks: [{ label: "3", payload: '{"is_typing":true}' }] }) }),
    1,
    0x0099
  );
  assert.equal(mqtt.filterMqttPublish(typingFrame, S, false).action, "pass");
});

test("blocks live join/heartbeat when ghostLive is enabled", () => {
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/live/98765/heartbeat_and_get_viewer_count/", "", "")?.category,
    "ghostLive"
  );
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/live/98765/info/", "", ""),
    null
  );
});

test("master enabled=false bypasses all blocking", () => {
  const off = Object.assign({}, S, { enabled: false });
  assert.equal(
    rules.classifyHttp(off, "https://www.instagram.com/api/v1/stories/reel/seen", "", ""),
    null
  );
  const readFrame = makeMqttPublish(
    "/ls_req",
    JSON.stringify({ payload: JSON.stringify({ tasks: [{ label: "21" }] }) })
  );
  assert.equal(mqtt.filterMqttPublish(readFrame, off, false).action, "pass");
});

const mediaIndexMod = require("../src/media-index.js");

test("media index extracts highest-res video_versions and resolves by pk, code, and poster asset key", () => {
  const idx = mediaIndexMod.createMediaIndex(50);
  const payload =
    'for (;;);' +
    JSON.stringify({
      data: {
        reels_media: [
          {
            reel_type: "user_reel",
            user: { username: "alice.dev" },
            items: [
              {
                id: "354999111222_999",
                code: "C9xAbCdEf",
                image_versions2: {
                  candidates: [
                    { width: 640, height: 1136, url: "https://scontent.cdninstagram.com/v/t51/poster_low_12345678.jpg?stp=dst" },
                    { width: 1080, height: 1920, url: "https://scontent.cdninstagram.com/v/t51/poster_hd_87654321.jpg?stp=dst" }
                  ]
                },
                video_versions: [
                  { width: 480, height: 854, url: "https://scontent.cdninstagram.com/v/t50/vid_sd.mp4" },
                  { width: 1080, height: 1920, url: "https://scontent.cdninstagram.com/v/t50/vid_hd.mp4" }
                ]
              }
            ]
          }
        ]
      }
    });

  idx.ingestJsonText(payload);

  // Match by story pk (stripped of _userid suffix)
  const byPk = idx.resolve({ pk: "354999111222", isStory: true, preferVideo: true });
  assert.equal(byPk.url, "https://scontent.cdninstagram.com/v/t50/vid_hd.mp4");
  assert.equal(byPk.isVideo, true);
  assert.match(byPk.filename, /^imnothere_alice\.dev_story_C9xAbCdEf\.mp4$/);

  // Match by shortcode
  const byCode = idx.resolve({ code: "C9xAbCdEf", preferVideo: true });
  assert.equal(byCode.url, "https://scontent.cdninstagram.com/v/t50/vid_hd.mp4");

  // Match blob: video via its poster thumbnail URL
  const byPoster = idx.resolve({
    assetKeys: ["https://scontent.cdninstagram.com/v/t51/poster_low_12345678.jpg?other=1"],
    preferVideo: true
  });
  assert.equal(byPoster.url, "https://scontent.cdninstagram.com/v/t50/vid_hd.mp4");

  // Force image returns highest-res image candidate
  const asImg = idx.resolve({ code: "C9xAbCdEf", forceImage: true });
  assert.equal(asImg.url, "https://scontent.cdninstagram.com/v/t51/poster_hd_87654321.jpg?stp=dst");
  assert.equal(asImg.isVideo, false);
});

test("blocks ad telemetry endpoints when hideAds is enabled", () => {
  assert.equal(
    rules.classifyHttp(S, "https://www.instagram.com/api/v1/ads/impression/", "", "")?.category,
    "hideAds"
  );
  const adsOff = Object.assign({}, S, { hideAds: false });
  assert.equal(
    rules.classifyHttp(adsOff, "https://www.instagram.com/api/v1/ads/impression/", "", ""),
    null
  );
});

test("cleanInstagramUrl strips igsh, jplx, igshid, utm, and fbclid while keeping img_index", () => {
  assert.equal(
    rules.cleanInstagramUrl("https://www.instagram.com/reel/DgkvrJ0p6ch/?igsh=MzRlODBiNWFlZA==&utm_source=ig_web_copy_link"),
    "https://www.instagram.com/reel/DgkvrJ0p6ch/"
  );
  assert.equal(
    rules.cleanInstagramUrl("https://www.instagram.com/reel/DgkjbxwuOfE/?jplx=NTc4MTIwNjQ2YQ%3D%3D"),
    "https://www.instagram.com/reel/DgkjbxwuOfE/"
  );
  assert.equal(
    rules.cleanInstagramUrl("https://www.instagram.com/p/ABC123/?img_index=2&igsh=xyz123&fbclid=aaa"),
    "https://www.instagram.com/p/ABC123/?img_index=2"
  );
  assert.equal(
    rules.cleanInstagramUrl("https://example.com/?igsh=keep"),
    "https://example.com/?igsh=keep"
  );
});

test("media index captures HD profile pic URL by username", () => {
  const idx = mediaIndexMod.createMediaIndex(50);
  idx.ingestJsonText(
    JSON.stringify({
      data: {
        user: {
          username: "SuJaL.Dev",
          hd_profile_pic_url_info: { url: "https://scontent.cdninstagram.com/hd_avatar_1080.jpg" }
        }
      }
    })
  );
  assert.equal(idx.resolveAvatar("sujal.dev"), "https://scontent.cdninstagram.com/hd_avatar_1080.jpg");
});



