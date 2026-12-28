/* imnothere — shortcut sheet (?) and in-page panel (I). */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";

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

  let panelHost = null;
  let panel = null;
  let activeTab = "ghost";
  let previousFocus = null;
  let sheetBackdrop = null;
  let sheetGrid = null;

  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let liveState = {
    total: 0,
    byCategory: { ghostStory: 0, ghostDirect: 0, ghostLive: 0, hideAds: 0 },
    log: []
  };

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return !!(typeof el.closest === "function" && el.closest('[contenteditable="true"], [role="textbox"]'));
  }

  function syncSettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    settings = Object.assign({}, DEFAULT_SETTINGS, cfg);
    if (sheetBackdrop) renderCheatSheetBody();
    if (panelHost) renderQuickPanel();
  }

  function savePatch(patch) {
    settings = Object.assign({}, settings, patch);
    try {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(settings));
    } catch (_) {}
    try {
      const p = ext.storage.local.set({ [STORAGE_KEY]: settings });
      if (p && typeof p.then === "function") p.catch(function () {});
    } catch (_) {}
    if (panelHost) renderQuickPanel();
    if (sheetBackdrop) renderCheatSheetBody();
  }

  try {
    const cached = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (cached) syncSettings(JSON.parse(cached));
  } catch (_) {}

  try {
    const res = ext.storage.local.get(STORAGE_KEY);
    if (res && typeof res.then === "function") {
      res.then(function (d) { if (d && d[STORAGE_KEY]) syncSettings(d[STORAGE_KEY]); });
    } else {
      ext.storage.local.get(STORAGE_KEY, function (d) {
        if (d && d[STORAGE_KEY]) syncSettings(d[STORAGE_KEY]);
      });
    }
    ext.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && changes[STORAGE_KEY]) {
        syncSettings(changes[STORAGE_KEY].newValue);
      }
    });
  } catch (_) {}

  window.addEventListener("instashade:panel-state", function (ev) {
    const d = ev && ev.detail;
    if (!d) return;
    if (d.state) {
      liveState = d.state;
      renderQuickPanel();
    }
    if (d.markReadDone) panel?.feedback("MARK_READ", d.markReadDone);
    if (d.markStoryDone) panel?.feedback("MARK_STORY_SEEN", d.markStoryDone);
  });

  function buildShortcutGroups() {
    const mediaOn = settings.mediaControls !== false;
    const dlOn = settings.downloads !== false;
    const zoomOn = settings.profilePicZoom !== false;
    return [
      {
        title: "Playback",
        items: [
          { keys: ["Space"], label: "Pause / play", on: mediaOn },
          { keys: ["M"], label: "Mute / unmute", on: mediaOn },
          { keys: ["←", "→"], label: "Change story / seek 5s", on: mediaOn },
          { keys: ["↑", "↓"], label: "Previous / next reel", on: mediaOn },
          { keys: ["+", "-"], label: "Volume up / down", on: mediaOn },
          { keys: ["[", "]"], label: "Playback speed", on: mediaOn },
          { keys: ["V"], label: "Show / hide seek bar", on: mediaOn }
        ]
      },
      {
        title: "Actions",
        items: [
          { keys: ["L"], label: "Like / unlike", on: mediaOn },
          { keys: ["C"], label: "Open comments", on: mediaOn },
          { keys: ["R"], label: "Repost / undo repost", on: mediaOn },
          { keys: ["B"], label: "Bookmark / save", on: mediaOn },
          { keys: ["S"], label: "Share", on: mediaOn },
          { keys: ["D"], label: "Download", on: dlOn },
          { keys: ["Alt", "Click"], label: "Zoom profile photo", on: zoomOn },
          { keys: ["I"], label: "Toggle panel", on: true }
        ]
      }
    ];
  }

  function renderCheatSheetBody() {
    if (!sheetGrid) return;
    sheetGrid.innerHTML = "";
    const nav = sheetBackdrop.querySelector(".instashade-cs-nav");
    if (nav && nav.lastElementChild) {
      const key = document.createElement("kbd");
      key.textContent = "Esc";
      nav.lastElementChild.replaceChildren(key, settings.mediaControls ? " Close panel or side chat" : " Close panel");
    }
    const groups = buildShortcutGroups();
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const col = document.createElement("div");
      col.className = "instashade-cs-col";

      const hdr = document.createElement("div");
      hdr.className = "instashade-cs-group-title";
      hdr.textContent = grp.title;
      col.appendChild(hdr);

      for (let i = 0; i < grp.items.length; i++) {
        const item = grp.items[i];
        const row = document.createElement("div");
        row.className = "instashade-cs-row" + (item.on ? "" : " is-off");

        const desc = document.createElement("span");
        desc.className = "instashade-cs-label";
        desc.textContent = item.label;
        if (!item.on) {
          const pill = document.createElement("span");
          pill.className = "instashade-cs-off";
          pill.textContent = "Off";
          desc.appendChild(pill);
        }

        const keys = document.createElement("span");
        keys.className = "instashade-cs-keys";
        for (let k = 0; k < item.keys.length; k++) {
          if (k > 0) {
            const sep = document.createElement("span");
            sep.className = "instashade-cs-sep";
            sep.textContent = item.keys[0] === "Alt" ? "+" : "/";
            keys.appendChild(sep);
          }
          const kbd = document.createElement("kbd");
          kbd.textContent = item.keys[k];
          keys.appendChild(kbd);
        }

        row.appendChild(desc);
        row.appendChild(keys);
        col.appendChild(row);
      }
      sheetGrid.appendChild(col);
    }
  }

  function closeCheatSheet() {
    if (!sheetBackdrop) return;
    sheetBackdrop.remove();
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
    sheetBackdrop = null;
    sheetGrid = null;
  }

  function openCheatSheet() {
    if (!document.body) return;
    closeQuickPanel();
    closeCheatSheet();

    previousFocus = document.activeElement;
    sheetBackdrop = document.createElement("div");
    sheetBackdrop.className = "instashade-cs-backdrop";

    const card = document.createElement("div");
    card.className = "instashade-cs-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "imnothere keyboard shortcuts");

    const top = document.createElement("div");
    top.className = "instashade-cs-header";

    const h2 = document.createElement("h2");
    h2.append(globalThis.__imnothereMark(32), "Keyboard shortcuts");

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "instashade-cs-close";
    closeBtn.textContent = "×";
    closeBtn.title = "Close (Esc)";
    closeBtn.setAttribute("aria-label", "Close shortcuts");
    closeBtn.addEventListener("click", closeCheatSheet);

    top.appendChild(h2);
    top.appendChild(closeBtn);

    sheetGrid = document.createElement("div");
    sheetGrid.className = "instashade-cs-grid";

    const foot = document.createElement("div");
    foot.className = "instashade-cs-footer";
    foot.innerHTML =
      "<span>Shortcuts pause while you type.</span>" +
      '<span><kbd>?</kbd> or <kbd>Esc</kbd> to close</span>';

    card.appendChild(top);
    card.appendChild(sheetGrid);
    const nav = document.createElement("div");
    nav.className = "instashade-cs-nav";
    nav.innerHTML =
      "<span><kbd>↑</kbd> <kbd>↓</kbd> Move</span>" +
      "<span><kbd>←</kbd> <kbd>→</kbd> Tabs</span>" +
      "<span><kbd>Enter</kbd> Select</span>" +
      "<span></span>";
    card.appendChild(nav);
    card.appendChild(foot);
    sheetBackdrop.appendChild(card);

    sheetBackdrop.addEventListener("click", function (ev) {
      if (ev.target === sheetBackdrop) closeCheatSheet();
    });
    card.addEventListener("click", function (ev) { ev.stopPropagation(); });

    renderCheatSheetBody();
    document.body.appendChild(sheetBackdrop);
    closeBtn.focus({ preventScroll: true });
  }

  function toggleCheatSheet(forceOpen) {
    if (forceOpen === true) {
      openCheatSheet();
      return;
    }
    if (sheetBackdrop) closeCheatSheet();
    else openCheatSheet();
  }

  window.addEventListener("instashade:toggle-cheatsheet", function (ev) {
    toggleCheatSheet(ev && ev.detail && ev.detail.open === true ? true : undefined);
  });

  window.addEventListener("instashade:toggle-panel", function () {
    toggleQuickPanel();
  });

  function panelAction(type) {
    window.dispatchEvent(new CustomEvent("instashade:panel-action", { detail: { type } }));
  }

  function renderQuickPanel() {
    panel?.render(settings, liveState, location.pathname);
  }

  function closeQuickPanel() {
    if (!panelHost) return;
    panel?.destroy();
    panelHost.remove();
    panelHost = null;
    panel = null;
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
  }

  function openQuickPanel() {
    if (!document.body) return;
    closeCheatSheet();
    closeQuickPanel();
    previousFocus = document.activeElement;
    panelHost = document.createElement("div");
    panelHost.id = "instashade-quick-panel-host";
    panelHost.style.visibility = "hidden";
    panelHost.setAttribute("role", "dialog");
    panelHost.setAttribute("aria-label", "imnothere settings");
    const shadow = panelHost.attachShadow({ mode: "closed" });
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = ext.runtime.getURL("shared/panel.css");
    style.onload = () => {
      if (panelHost === shadow.host) panel.focus();
    };
    shadow.appendChild(style);
    shadow.addEventListener("keydown", event => event.stopPropagation());
    panel = globalThis.__imnotherePanel(shadow, {
      initialTab: activeTab,
      select(tab) { activeTab = tab; },
      save: savePatch,
      close: closeQuickPanel,
      shortcuts: openCheatSheet,
      clear: () => panelAction("CLEAR_LOG"),
      mark: panelAction
    });
    document.body.appendChild(panelHost);
    renderQuickPanel();
    panelAction("GET_STATE");
  }

  function toggleQuickPanel() {
    if (panelHost) closeQuickPanel();
    else openQuickPanel();
  }

  document.addEventListener("mousedown", function (ev) {
    if (panelHost && ev.target !== panelHost && ev.target.id !== "instashade-corner-host") {
      closeQuickPanel();
    }
  });

  // Global key listener (? for Cheat Sheet, I for Quick Panel, Esc to close)
  window.addEventListener(
    "keydown",
    function (ev) {
      if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (!sheetBackdrop && !panelHost && globalThis.__imnothereNavigation.handle(ev, settings.mediaControls)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      if (ev.key === "Escape") {
        if (ev.repeat) return;
        if (sheetBackdrop) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          closeCheatSheet();
          return;
        }
        if (panelHost) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          closeQuickPanel();
          return;
        }
        return;
      }

      if (sheetBackdrop && ev.key === "Tab") {
        ev.preventDefault();
        sheetBackdrop.querySelector("button").focus();
        return;
      }
      if (ev.repeat) return;
      if (isTypingTarget(ev.target) || isTypingTarget(document.activeElement)) return;

      if (ev.key === "?") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        toggleCheatSheet();
        return;
      }

      if (ev.key === "i" || ev.key === "I") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        toggleQuickPanel();
      }
    },
    true
  );
})();
