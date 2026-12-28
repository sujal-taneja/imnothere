(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const TAB_STORE_KEY = "imnothere_popup_tab";

  const DEFAULT_SETTINGS = {
    enabled: true,
    ghostStory: true,
    ghostDirect: true,
    ghostLive: true,
    showCornerBadge: false,
    mediaControls: true,
    showSeekBar: false,
    downloads: true,
    hideAds: true,
    focusMode: false,
    noStoryAutoAdvance: false,
    profilePicZoom: true,
    cleanLinks: true
  };

  let settings = { ...DEFAULT_SETTINGS };
  let activeTabId = null;
  let path = "";
  let state = null;

  function storageGet() {
    return new Promise(function (resolve) {
      try {
        const res = ext.storage.local.get(STORAGE_KEY);
        if (res && typeof res.then === "function") {
          res.then(function (d) { resolve(d && d[STORAGE_KEY]); });
        } else {
          ext.storage.local.get(STORAGE_KEY, function (d) {
            resolve(d && d[STORAGE_KEY]);
          });
        }
      } catch (_) {
        resolve(null);
      }
    });
  }

  function storageSet(next) {
    return new Promise(function (resolve) {
      const payload = { [STORAGE_KEY]: next };
      try {
        const res = ext.storage.local.set(payload);
        if (res && typeof res.then === "function") {
          res.then(resolve, resolve);
        } else {
          ext.storage.local.set(payload, resolve);
        }
      } catch (_) {
        resolve();
      }
    });
  }

  function queryActiveTab() {
    return new Promise(function (resolve) {
      try {
        const res = ext.tabs.query({ active: true, currentWindow: true });
        if (res && typeof res.then === "function") {
          res.then(function (tabs) { resolve(tabs && tabs[0]); }, function () { resolve(null); });
        } else {
          ext.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            resolve(tabs && tabs[0]);
          });
        }
      } catch (_) {
        resolve(null);
      }
    });
  }

  function sendTabMessage(tabId, msg) {
    return new Promise(function (resolve) {
      try {
        const res = ext.tabs.sendMessage(tabId, msg);
        if (res && typeof res.then === "function") {
          res.then(resolve, function () { resolve(null); });
        } else {
          ext.tabs.sendMessage(tabId, msg, function (resp) {
            if (ext.runtime && ext.runtime.lastError) return resolve(null);
            resolve(resp);
          });
        }
      } catch (_) {
        resolve(null);
      }
    });
  }

  const panel = globalThis.__imnotherePanel(document.body, {
    initialTab: localStorage.getItem(TAB_STORE_KEY),
    select(tab) { localStorage.setItem(TAB_STORE_KEY, tab); },
    save(patch) {
      Object.assign(settings, patch);
      panel.render(settings, state, path);
      storageSet(settings);
    },
    async mark(type) {
      panel.feedback(type, await sendTabMessage(activeTabId, { type }));
    },
    async clear() {
      const result = await sendTabMessage(activeTabId, { type: "CLEAR_LOG" });
      if (result?.ok) {
        state = { total: 0, log: [] };
        panel.render(settings, state, path);
      }
    },
    async openInstagram() {
      const tabs = await ext.tabs.query({ currentWindow: true, url: "*://*.instagram.com/*" });
      if (tabs.length) await ext.tabs.update(tabs[0].id, { active: true });
      else await ext.tabs.create({ url: "https://www.instagram.com/" });
      window.close();
    },
    async shortcuts() {
      const result = await sendTabMessage(activeTabId, { type: "OPEN_CHEAT_SHEET" });
      if (result?.ok) window.close();
    }
  });

  async function init() {
    const [saved, tab] = await Promise.all([storageGet(), queryActiveTab()]);
    settings = { ...DEFAULT_SETTINGS, ...saved };
    if (tab?.id != null && /^https?:\/\/([^/]*\.)?instagram\.com\//i.test(tab.url)) {
      activeTabId = tab.id;
      path = new URL(tab.url).pathname;
      const response = await sendTabMessage(tab.id, { type: "GET_STATUS" });
      state = response?.state || null;
    }
    panel.render(settings, state, path);
    panel.focus();
  }

  init();
})();
