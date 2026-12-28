/**
 * imnothere — Focus Mode & Ad/Suggested Hiding.
 * - hideAds (on by default): hides Sponsored / Suggested posts & "Also from Meta" / Threads links.
 * - focusMode (off by default): hides Reels & Explore nav + shows a Focus Shield on /reels/ & /explore/
 *   (still allows opening an individual /reel/<code> link shared in DMs).
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";

  const AD_HEADER_LABELS = new Set([
    "sponsored",
    "paid partnership",
    "suggested for you",
    "suggested posts",
    "suggested reels"
  ]);

  let settings = {
    hideAds: true,
    focusMode: false
  };
  let fullSettings = null;
  let shieldEl = null;
  let returnFocus = null;

  function applyRootAttrs() {
    const root = document.documentElement;
    if (!root) return;
    root.toggleAttribute("data-instashade-hide-ads", !!settings.hideAds);
    root.toggleAttribute("data-instashade-focus", !!settings.focusMode);
  }

  function syncSettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    fullSettings = Object.assign({}, cfg);
    settings.hideAds = cfg.hideAds !== false;
    settings.focusMode = cfg.focusMode === true;
    applyRootAttrs();
    scanAds();
    updateFocusShield();
  }

  try {
    const cached = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (cached) syncSettings(JSON.parse(cached));
  } catch (_) {}
  applyRootAttrs();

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

  // Ad & Suggested Post DOM Classifier
  function isSponsoredOrSuggestedArticle(article) {
    const ar = article.getBoundingClientRect();
    const headerCutoff = ar.top + 160;
    const nodes = article.querySelectorAll("span, a, div");
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (!txt || txt.length > 28) continue;
      if (!AD_HEADER_LABELS.has(txt)) continue;
      // Only match badges in the top header area of the card (never captions/comments)
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top <= headerCutoff) {
        return true;
      }
    }
    return false;
  }

  function scanAds() {
    if (!settings.hideAds || !document.body) return;

    // 1. Feed articles (Sponsored / Suggested for you)
    const articles = document.querySelectorAll("article");
    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art.hasAttribute("data-instashade-ad")) continue;
      if (isSponsoredOrSuggestedArticle(art)) {
        art.setAttribute("data-instashade-ad", "1");
      }
    }

    // 2. "Suggested for you" feed divider / cards outside <article>
    const headings = document.querySelectorAll("span, h2, h3, h4");
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (h.children && h.children.length > 0) continue;
      const txt = (h.textContent || "").trim().toLowerCase();
      if (txt === "suggested for you" || txt === "also from meta") {
        // Hide the right-hand suggested sidebar or Meta promo block
        const card = h.closest("section, aside") || (h.parentElement && h.parentElement.parentElement);
        if (card && !card.contains(document.querySelector("article")) && card.tagName !== "MAIN") {
          card.setAttribute("data-instashade-ad", "1");
        }
      }
    }
  }

  // Focus Shield for /reels/ & /explore/
  function isBlockedFocusRoute() {
    const path = window.location.pathname;
    if (path === "/explore" || path.indexOf("/explore/") === 0) return true;
    // Block the endless /reels/ scroll feed, but allow opening a specific /reel/<code> shared in DMs
    if (path === "/reels" || path.indexOf("/reels/") === 0) return true;
    return false;
  }

  function disableFocusModeFromShield() {
    const next = Object.assign({}, fullSettings || {}, { focusMode: false });
    try {
      const p = ext.storage.local.set({ [STORAGE_KEY]: next });
      if (p && typeof p.then === "function") p.catch(function () {});
    } catch (_) {}
    syncSettings(next);
  }

  function ensureShield() {
    if (shieldEl || !document.body) return;
    shieldEl = document.createElement("div");
    shieldEl.className = "instashade-focus-shield";
    shieldEl.setAttribute("role", "dialog");
    shieldEl.setAttribute("aria-modal", "true");
    shieldEl.setAttribute("aria-label", "Focus mode");
    shieldEl.innerHTML =
      '<div class="instashade-focus-card">' +
      '  <div class="instashade-focus-eyebrow">imnothere · Focus mode</div>' +
      '  <h2>Reels &amp; Explore are hidden</h2>' +
      '  <p>Your DMs, Stories, and shared links still open normally.</p>' +
      '  <a class="instashade-focus-primary" href="/direct/inbox/">Open DMs</a>' +
      '  <div class="instashade-focus-links">' +
      '    <a class="instashade-focus-link" href="/">Home</a>' +
      '    <span aria-hidden="true">·</span>' +
      '    <button type="button" class="instashade-focus-link" id="instashadeFocusOff">Pause Focus Mode</button>' +
      '  </div>' +
      '</div>';
    const offBtn = shieldEl.querySelector("#instashadeFocusOff");
    if (offBtn) offBtn.addEventListener("click", disableFocusModeFromShield);
    document.body.appendChild(shieldEl);
  }

  function updateFocusShield() {
    const shouldBlock = settings.focusMode && isBlockedFocusRoute();
    if (!shouldBlock) {
      if (shieldEl && shieldEl.style.display !== "none") {
        const wasFocused = shieldEl.contains(document.activeElement);
        shieldEl.style.display = "none";
        if (wasFocused) returnFocus?.focus({ preventScroll: true });
        returnFocus = null;
      }
      return;
    }
    ensureShield();
    if (shieldEl && shieldEl.style.display !== "flex") {
      shieldEl.style.display = "flex";
      if (!document.querySelector("#instashade-quick-panel-host, .instashade-cs-backdrop")) {
        returnFocus = document.activeElement;
        shieldEl.querySelector("a").focus({ preventScroll: true });
      }
    }
    // Pause any auto-playing reel behind the shield
    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      try {
        if (!videos[i].paused) videos[i].pause();
      } catch (_) {}
    }
  }

  function boot() {
    scanAds();
    updateFocusShield();
    let timer = null;
    const schedule = function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        scanAds();
        updateFocusShield();
      }, 300);
    };
    const obs = new MutationObserver(schedule);
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(updateFocusShield, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
