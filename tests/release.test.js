"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const rules = require("../src/rules.js");
const mqtt = require("../src/mqtt.js");
const { createMediaIndex } = require("../src/media-index.js");

function mockPage(fetch) {
  const page = {
    __InstaShadeRules: rules, fetch, Request, Response, Headers,
    location: { origin: "https://www.instagram.com", pathname: "/direct/t/one/" },
    addEventListener(name, handler) { if (name === "message") this.receive = handler; },
    postMessage(msg) { this.last = msg; }
  };
  page.window = page;
  vm.createContext(page);
  vm.runInContext(fs.readFileSync(require.resolve("../content/main-hook.js"), "utf8"), page);
  page.action = type => {
    page.type = type;
    vm.runInContext('receive({source: window, origin: location.origin, data: {__channel:"instashade:to-main", type}})', page);
  };
  return page;
}

test("a failed POST is not attempted twice", async () => {
  let calls = 0;
  const page = mockPage(async () => { calls++; throw new Error("offline"); });
  await assert.rejects(page.fetch(new Request("https://example.test/", { method: "POST", body: "test" })), /offline/);
  assert.equal(calls, 1);
});

for (const [action, route, url] of [
  ["MARK_READ", "/direct/t/", "/direct_v2/threads/one/seen/"],
  ["MARK_STORY_SEEN", "/stories/example/", "/stories/reel/seen/"]
]) {
  test(action + " ignores unrelated pages and never arms the next request", async () => {
    let calls = 0;
    const page = mockPage(async () => { calls++; return new Response(); });
    page.location.pathname = route + "123/";
    await page.fetch(url, { method: "POST" });
    page.location.pathname = route + "456/";
    page.action(action);
    assert.equal(page.last.payload.replayed, 0);
    await page.fetch(url, { method: "POST" });
    assert.equal(calls, 0);
  });
}

test("message text and search terms are not receipt operations", () => {
  const text = "read_receipt mark_read mark_seen";
  const url = "https://www.instagram.com/direct_v2/threads/broadcast/text/";
  assert.equal(rules.classifyHttp(rules.DEFAULT_SETTINGS, url, "text=" + text, ""), null);
  assert.equal(rules.classifyHttp(rules.DEFAULT_SETTINGS, url + "?q=mark_read", "", ""), null);
  const task = { label: "46", payload: JSON.stringify({ text }) };
  const body = JSON.stringify({ payload: JSON.stringify({ tasks: [task] }) });
  assert.equal(mqtt.filterLightspeedPayload(body, { ghostDirect: true }).changed, false);
});

test("non-media links retain functional query parameters", () => {
  const link = "https://www.instagram.com/accounts/login/?next=home&lang=en&code=example";
  assert.equal(rules.cleanInstagramUrl(link + "&utm_medium=copy"), link);
});

test("a carousel asset wins over the shared code and a later thumbnail preserves video", () => {
  const index = createMediaIndex(2);
  const first = "https://example.test/first-slide.jpg";
  const second = "https://example.test/second-slide.jpg";
  const video = "https://example.test/first-slide.mp4";
  index.ingestObject([{ pk: "1", code: "post", display_url: first, video_url: video },
    { pk: "2", display_url: second }]);
  index.ingestObject({ pk: "1", code: "post", display_url: first });
  assert.equal(index.resolve({ code: "post", assetKeys: [second] }).url, second);
  assert.equal(index.resolve({ pk: "1" }).url, video);
  for (let i = 10; i <= 20; i++) {
    index.ingestObject({ pk: String(i), code: "item" + i, display_url: first });
  }
  assert.ok(Object.values(index.size()).every(size => size <= 2));
});

test("a missing story never resolves to another slide by the same user", () => {
  const index = createMediaIndex(2);
  index.ingestObject({ reels_media: [{ user: { username: "example" },
    items: [{ pk: "1", display_url: "https://example.test/other-slide.jpg" }] }] });
  assert.equal(index.resolve({ username: "example", pk: "2", isStory: true }), null);
});
