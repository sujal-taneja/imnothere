/**
 * imnothere — isolated-world content bridge.
 * Syncs settings from extension storage to MAIN world, applies theme attribute
 * at document_start to avoid flash, tracks live block events, and serves popup RPCs.
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";
  const CHANNEL_TO_MAIN = "instashade:to-main";
  const CHANNEL_TO_BRIDGE = "instashade:to-bridge";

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

  let currentSettings = Object.assign({}, DEFAULT_SETTINGS);
  let state = {
    total: 0,
    byCategory: {
      ghostStory: 0,
      ghostDirect: 0,
      ghostLive: 0,
      hideAds: 0
    },
    log: [],
    hasPendingDirect: false,
    hasPendingStory: false
  };

  // Read cached settings synchronously at document_start
  try {
    const cached = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (cached) {
      currentSettings = Object.assign({}, DEFAULT_SETTINGS, JSON.parse(cached));
    }
  } catch (_) {}

  function postToMain(type, payload) {
    try {
      window.postMessage(
        { __channel: CHANNEL_TO_MAIN, type, payload },
        window.location.origin
      );
    } catch (_) {}
  }

  function applyAndSyncSettings(next) {
    currentSettings = Object.assign({}, DEFAULT_SETTINGS, next || {});
    try {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(currentSettings));
    } catch (_) {}
    postToMain("SYNC_SETTINGS", currentSettings);
    renderCornerBadge();
  }

  // Read authoritative settings from extension storage
  function loadFromStorage() {
    try {
      const res = ext.storage.local.get(STORAGE_KEY);
      if (res && typeof res.then === "function") {
        res.then(function (data) {
          applyAndSyncSettings(data && data[STORAGE_KEY]);
        });
      } else {
        ext.storage.local.get(STORAGE_KEY, function (data) {
          applyAndSyncSettings(data && data[STORAGE_KEY]);
        });
      }
    } catch (_) {}
  }

  loadFromStorage();

  // Live updates when the user toggles settings in the popup
  try {
    ext.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && changes[STORAGE_KEY]) {
        applyAndSyncSettings(changes[STORAGE_KEY].newValue);
      }
    });
  } catch (_) {}

  let pendingMarkReadResponder = null;
  let pendingMarkStoryResponder = null;

  function broadcastPanelState(extra) {
    try {
      window.dispatchEvent(
        new CustomEvent("instashade:panel-state", {
          detail: Object.assign({ state }, extra || {})
        })
      );
    } catch (_) {}
  }

  // Receive block notifications & snapshots from MAIN world
  window.addEventListener("message", function (ev) {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.__channel !== CHANNEL_TO_BRIDGE) return;

    if (msg.type === "BLOCK_EVENT" && msg.payload) {
      state.total = msg.payload.total || state.total + 1;
      state.byCategory = msg.payload.byCategory || state.byCategory;
      state.hasPendingDirect = !!msg.payload.hasPendingDirect;
      state.hasPendingStory = !!msg.payload.hasPendingStory;
      if (msg.payload.entry) {
        state.log.unshift(msg.payload.entry);
        if (state.log.length > 30) state.log.length = 30;
      }
      renderCornerBadge();
      broadcastPanelState();
    } else if (msg.type === "STATE_SNAPSHOT" && msg.payload) {
      state = Object.assign({}, state, msg.payload);
      renderCornerBadge();
      broadcastPanelState();
    } else if (msg.type === "MARK_READ_DONE") {
      state.hasPendingDirect = false;
      renderCornerBadge();
      broadcastPanelState({ markReadDone: msg.payload || {} });
      if (pendingMarkReadResponder) {
        const fn = pendingMarkReadResponder;
        pendingMarkReadResponder = null;
        fn(Object.assign({ ok: true }, msg.payload || {}));
      }
    } else if (msg.type === "MARK_STORY_SEEN_DONE") {
      state.hasPendingStory = false;
      renderCornerBadge();
      broadcastPanelState({ markStoryDone: msg.payload || {} });
      if (pendingMarkStoryResponder) {
        const fn = pendingMarkStoryResponder;
        pendingMarkStoryResponder = null;
        fn(Object.assign({ ok: true }, msg.payload || {}));
      }
    }
  });

  // Corner counter
  let badgeHost = null;
  let badgeOpenBtn = null;
  let badgeCountEl = null;
  let badgeSepEl = null;
  let badgeMarkBtn = null;

  function ensureCornerBadge() {
    if (badgeHost || !document.body) return;
    badgeHost = document.createElement("div");
    badgeHost.id = "instashade-corner-host";
    badgeHost.style.cssText =
      "position:fixed;bottom:16px;right:18px;z-index:2147483640;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;";
    const shadow = badgeHost.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>
        .pill {
          display: flex; align-items: center; border-radius: 9px;
          background: var(--inh-canvas); color: var(--inh-text);
          border: 1px solid var(--inh-border-strong);
          box-shadow: 0 2px var(--inh-ledge);
          font: 700 12px/1.25 var(--inh-font-mono);
        }
        button {
          display: flex; align-items: center; gap: 5px;
          background: none; border: 0; padding: 5px 9px; border-radius: 8px;
          color: inherit; font: inherit; cursor: pointer;
        }
        button:hover { color: var(--inh-accent-ink); }
        button:focus-visible { outline: 2px solid var(--inh-accent-ink); }
        .sep { display: none; width: 1px; height: 13px; background: var(--inh-border-strong); }
        .mark { font: 600 13px/1.3 var(--inh-font-sans); }
        .paused .inh-slash { opacity: 0; }
      </style>
      <div class="pill">
        <button type="button" class="status-btn" id="openPanel" title="Open imnothere panel (I)">
          <span id="txt">0</span>
        </button>
        <span class="sep" id="sep"></span>
        <button type="button" class="mark" id="mark" style="display:none">Mark read</button>
      </div>
    `;
    badgeCountEl = shadow.getElementById("txt");
    badgeSepEl = shadow.getElementById("sep");
    badgeMarkBtn = shadow.getElementById("mark");
    badgeOpenBtn = shadow.getElementById("openPanel");
    badgeOpenBtn.prepend(globalThis.__imnothereMark(20));
    badgeOpenBtn.addEventListener("click", function () {
      window.dispatchEvent(new CustomEvent("instashade:toggle-panel"));
    });
    badgeMarkBtn.addEventListener("click", function () {
      const onStories = /^\/stories\/[^/]+\/\d+\/?$/.test(window.location.pathname);
      postToMain(onStories ? "MARK_STORY_SEEN" : "MARK_READ");
    });
    document.body.appendChild(badgeHost);
  }

  function renderCornerBadge() {
    document.documentElement.toggleAttribute("data-instashade-corner-on", !!currentSettings.showCornerBadge);
    if (!currentSettings.showCornerBadge) {
      if (badgeHost && badgeHost.parentNode) {
        badgeHost.parentNode.removeChild(badgeHost);
      }
      badgeHost = badgeOpenBtn = badgeCountEl = badgeMarkBtn = badgeSepEl = null;
      return;
    }
    if (!document.body) return;
    ensureCornerBadge();
    if (!badgeHost) return;
    badgeOpenBtn.classList.toggle("paused", !currentSettings.enabled);
    if (badgeCountEl) {
      badgeCountEl.textContent = currentSettings.enabled ? String(state.total || 0) : "off";
    }
    if (badgeMarkBtn) {
      const onDirect = /^\/direct\/t\/[\w-]+\/?$/.test(window.location.pathname);
      const onStories = /^\/stories\/[^/]+\/\d+\/?$/.test(window.location.pathname);
      let showAction = false;
      if (currentSettings.enabled && onDirect && state.hasPendingDirect) {
        badgeMarkBtn.textContent = "Mark read";
        showAction = true;
      } else if (currentSettings.enabled && onStories && state.hasPendingStory) {
        badgeMarkBtn.textContent = "Mark seen";
        showAction = true;
      }
      badgeMarkBtn.style.display = showAction ? "inline-block" : "none";
      if (badgeSepEl) badgeSepEl.style.display = showAction ? "inline-block" : "none";
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderCornerBadge, { once: true });
  } else {
    renderCornerBadge();
  }

  // Keep corner badge action button in sync with Instagram SPA route changes
  let lastBadgePath = window.location.pathname;
  setInterval(function () {
    if (!currentSettings.showCornerBadge) return;
    if (window.location.pathname !== lastBadgePath) {
      lastBadgePath = window.location.pathname;
      renderCornerBadge();
    }
  }, 500);

  // Handle popup requests
  try {
    ext.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
      if (!msg || !msg.type) return;
      if (msg.type === "GET_STATUS") {
        sendResponse({ settings: currentSettings, state });
        return false;
      }
      if (msg.type === "MARK_READ") {
        let settled = false;
        const finish = function (res) {
          if (settled) return;
          settled = true;
          pendingMarkReadResponder = null;
          sendResponse(res);
        };
        pendingMarkReadResponder = finish;
        postToMain("MARK_READ");
        setTimeout(function () {
          finish(null);
        }, 500);
        return true;
      }
      if (msg.type === "MARK_STORY_SEEN") {
        let settled = false;
        const finish = function (res) {
          if (settled) return;
          settled = true;
          pendingMarkStoryResponder = null;
          sendResponse(res);
        };
        pendingMarkStoryResponder = finish;
        postToMain("MARK_STORY_SEEN");
        setTimeout(function () {
          finish(null);
        }, 500);
        return true;
      }
      if (msg.type === "CLEAR_LOG") {
        postToMain("CLEAR_LOG");
        state.total = 0;
        state.log = [];
        state.byCategory = {
          ghostStory: 0,
          ghostDirect: 0,
          ghostLive: 0,
          hideAds: 0
        };
        renderCornerBadge();
        sendResponse({ ok: true });
        return false;
      }
      if (msg.type === "OPEN_CHEAT_SHEET") {
        window.dispatchEvent(new CustomEvent("instashade:toggle-cheatsheet", { detail: { open: true } }));
        sendResponse({ ok: true });
        return false;
      }
    });
  } catch (_) {}

  // Allow in-page quick panel (I shortcut) to read live state & trigger actions
  window.addEventListener("instashade:panel-action", function (ev) {
    const detail = ev && ev.detail;
    if (!detail || !detail.type) return;
    if (detail.type === "GET_STATE") {
      window.dispatchEvent(new CustomEvent("instashade:panel-state", { detail: { state } }));
    } else if (detail.type === "MARK_READ") {
      postToMain("MARK_READ");
    } else if (detail.type === "MARK_STORY_SEEN") {
      postToMain("MARK_STORY_SEEN");
    } else if (detail.type === "CLEAR_LOG") {
      postToMain("CLEAR_LOG");
      state.total = 0;
      state.log = [];
      state.byCategory = { ghostStory: 0, ghostDirect: 0, ghostLive: 0, hideAds: 0 };
      renderCornerBadge();
      window.dispatchEvent(new CustomEvent("instashade:panel-state", { detail: { state } }));
    }
  });
})();
