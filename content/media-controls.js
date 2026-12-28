/**
 * imnothere — Reels & Stories Controls (dialog-aware + floating overlay seek bar).
 * - Space: Pause / Play (Stories via IG pause button; Reels/Feed via active video)
 * - M: Mute / Unmute (Stories, Reels, Reels modals, Feed)
 * - L: Like / Unlike (Stories, Reels, Reels modals, Feed)
 * - B: Bookmark, S: Share, C: Comments, R: Repost
 * - Stories: ArrowLeft / ArrowRight for prev / next; click media to pause/play
 * - Reels: ArrowUp / ArrowDown for prev / next reel; ArrowLeft / ArrowRight to seek -5s / +5s
 * - +/-: Persistent volume across videos; [ / ]: Playback speed
 * - Floating hover seek bar + time + speed pill + download button on Reels & Feed videos
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";
  const VOL_KEY = "__instashade_volume_v1";
  const SPEEDS = [0.5, 1, 1.25, 1.5, 2];

  let barEl = null;
  let controlsEnabled = true;
  let showSeekBar = false;
  let barPinnedByKey = false;
  let downloadsEnabled = true;
  let savedVolume = loadVolume();
  let currentSpeed = 1;

  function loadVolume() {
    try {
      const v = parseFloat(window.localStorage.getItem(VOL_KEY));
      if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
    } catch (_) {}
    return 0.75;
  }

  function saveVolume(v) {
    savedVolume = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    try {
      window.localStorage.setItem(VOL_KEY, String(savedVolume));
    } catch (_) {}
  }

  function syncSettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    controlsEnabled = cfg.mediaControls !== false;
    showSeekBar = cfg.showSeekBar === true;
    downloadsEnabled = cfg.downloads !== false;
    document.documentElement.toggleAttribute("data-instashade-media-off", !controlsEnabled);
    if (!controlsEnabled || (!showSeekBar && !barPinnedByKey)) hideFloatingBar();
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

  // Route & typing guards
  function isStoriesPage() {
    return window.location.pathname.indexOf("/stories") === 0;
  }

  function isReelsPage() {
    const p = window.location.pathname;
    return p.indexOf("/reels") === 0 || p.indexOf("/reel/") === 0;
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    if (typeof el.closest === "function" && el.closest('[contenteditable="true"], [role="textbox"]')) {
      return true;
    }
    return false;
  }

  // Geometry & Dialog-aware element finders
  function centerDistance(rect) {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    return Math.hypot(rect.left + rect.width / 2 - cx, rect.top + rect.height / 2 - cy);
  }

  function isVisibleRect(r) {
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.top < window.innerHeight &&
      r.right > 0 &&
      r.left < window.innerWidth
    );
  }

  function getTopVisibleDialog() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (let i = dialogs.length - 1; i >= 0; i--) {
      const d = dialogs[i];
      const r = d.getBoundingClientRect();
      if (isVisibleRect(r) && r.width > 240 && r.height > 200) {
        return d;
      }
    }
    return null;
  }

  function getActiveVideo(preferredRoot) {
    const roots = [];
    if (preferredRoot) roots.push(preferredRoot);
    const dlg = getTopVisibleDialog();
    if (dlg && roots.indexOf(dlg) === -1) roots.push(dlg);
    roots.push(document);

    for (let ri = 0; ri < roots.length; ri++) {
      const videos = roots[ri].querySelectorAll("video");
      let best = null;
      let bestScore = Infinity;
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        const r = v.getBoundingClientRect();
        if (!isVisibleRect(r) || r.width < 120 || r.height < 120) continue;
        const score = centerDistance(r) - (v.paused ? 0 : 120);
        if (score < bestScore) {
          bestScore = score;
          best = v;
        }
      }
      if (best) return best;
    }
    return null;
  }

  function getAccessibleLabel(el) {
    if (!el) return "";
    const direct = el.getAttribute("aria-label") || el.getAttribute("title") || "";
    if (direct) return direct.trim();
    const titleNode = el.tagName && el.tagName.toLowerCase() === "svg" ? el.querySelector("title") : null;
    if (titleNode && titleNode.textContent) return titleNode.textContent.trim();
    return "";
  }

  function findCenterButton(labelRegex, scopeEl) {
    const root = scopeEl || getTopVisibleDialog() || document;
    const candidates = root.querySelectorAll("svg, button[aria-label], [role='button'][aria-label]");
    let bestBtn = null;
    let bestDist = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const label = getAccessibleLabel(el);
      if (!label || !labelRegex.test(label)) continue;
      const btn = el.closest("button, [role='button']") || el;
      const r = btn.getBoundingClientRect();
      if (!isVisibleRect(r)) continue;
      if (isStoriesPage() && Math.abs(r.left + r.width / 2 - window.innerWidth / 2) > 380) {
        continue;
      }
      const dist = centerDistance(r);
      if (dist < bestDist) {
        bestDist = dist;
        bestBtn = { btn, label };
      }
    }
    return bestBtn;
  }

  function findActivePostScope() {
    const dlg = getTopVisibleDialog();
    if (dlg) return dlg;
    const vid = getActiveVideo();
    if (vid) {
      const article = vid.closest("article");
      if (article) return article;
      // On /reels/ page without dialog, search whole document (actions sit beside the video)
      if (isReelsPage()) return document;
      const sec = vid.closest("section");
      if (sec) return sec;
    }
    const articles = document.querySelectorAll("article");
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < articles.length; i++) {
      const r = articles[i].getBoundingClientRect();
      if (!isVisibleRect(r)) continue;
      const d = centerDistance(r);
      if (d < bestDist) {
        bestDist = d;
        best = articles[i];
      }
    }
    return best || document;
  }

  // Actions (quiet, no toasts)
  function findMuteButton(video) {
    const scope = getTopVisibleDialog() || (isReelsPage() || isStoriesPage() ? document : findActivePostScope());
    const vr = video ? video.getBoundingClientRect() : null;
    const candidates = scope.querySelectorAll("svg, button[aria-label], [role='button'][aria-label]");
    let bestBtn = null;
    let bestScore = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const label = getAccessibleLabel(el);
      if (!label || !/toggle audio|audio is muted|audio is playing|mute|unmute|sound/i.test(label)) {
        continue;
      }
      const btn = el.closest("button, [role='button']") || el;
      const r = btn.getBoundingClientRect();
      if (!isVisibleRect(r)) continue;

      if (vr && !getTopVisibleDialog()) {
        // Allow wide letterbox horizontal padding (360px), tight vertical band (120px)
        if (
          r.right < vr.left - 360 ||
          r.left > vr.right + 360 ||
          r.bottom < vr.top - 120 ||
          r.top > vr.bottom + 120
        ) {
          continue;
        }
      }

      const score = vr
        ? Math.hypot(
            r.left + r.width / 2 - (vr.left + vr.width / 2),
            r.top + r.height / 2 - (vr.top + vr.height / 2)
          )
        : centerDistance(r);
      if (score < bestScore) {
        bestScore = score;
        bestBtn = btn;
      }
    }
    return bestBtn;
  }

  function toggleMute() {
    const v = getActiveVideo();
    const btn = findMuteButton(v);
    if (btn) {
      const before = v ? v.muted : null;
      btn.click();
      if (v) {
        v.volume = savedVolume;
        setTimeout(function () {
          if (v.muted === before) {
            v.muted = !before;
            if (!v.muted) v.volume = savedVolume;
          }
        }, 40);
      }
      return true;
    }
    if (v) {
      v.muted = !v.muted;
      if (!v.muted) v.volume = savedVolume;
      return true;
    }
    return false;
  }

  function togglePausePlay() {
    if (isStoriesPage()) {
      const match = findCenterButton(/^(pause|play)$/i, document);
      if (match) {
        match.btn.click();
        return true;
      }
    }
    const v = getActiveVideo();
    if (!v) return false;
    if (v.paused) {
      v.play().catch(function () {});
    } else {
      v.pause();
    }
    return true;
  }

  function toggleLike() {
    const scope = isStoriesPage() ? document : findActivePostScope();
    const match = findCenterButton(/^(like|unlike)$/i, scope);
    if (!match) return false;
    match.btn.click();
    return true;
  }

  function toggleSave() {
    if (isStoriesPage()) return false;
    const scope = findActivePostScope();
    const match = findCenterButton(/^(save|remove|bookmark|unsave)$/i, scope);
    if (!match) return false;
    match.btn.click();
    return true;
  }

  function toggleShare() {
    const scope = isStoriesPage() ? document : findActivePostScope();
    const match = findCenterButton(/^(share|share post|send|direct)$/i, scope);
    if (!match) return false;
    match.btn.click();
    return true;
  }

  function navigateStory(dir) {
    const regex = dir > 0 ? /^next$/i : /^previous$/i;
    const match = findCenterButton(regex, document);
    if (match) {
      match.btn.click();
      return true;
    }
    return false;
  }

  function navigateReel(dir) {
    const scope = getTopVisibleDialog() || document;
    const navBtn = findCenterButton(
      dir > 0 ? /navigate down|next reel|^next$/i : /navigate up|previous reel|^previous$/i,
      scope
    );
    if (navBtn) {
      navBtn.btn.click();
      return true;
    }
    const v = getActiveVideo();
    let scroller = v ? v.parentElement : null;
    while (scroller && scroller !== document.body) {
      const style = window.getComputedStyle(scroller);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        scroller.scrollHeight > scroller.clientHeight + 100
      ) {
        scroller.scrollBy({ top: dir * scroller.clientHeight, behavior: "smooth" });
        return true;
      }
      scroller = scroller.parentElement;
    }
    window.scrollBy({ top: dir * window.innerHeight * 0.9, behavior: "smooth" });
    return true;
  }

  function seekActiveVideo(deltaSec) {
    const v = getActiveVideo();
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return false;
    v.currentTime = Math.min(v.duration, Math.max(0, v.currentTime + deltaSec));
    updateFloatingBarProgress();
    return true;
  }

  function adjustVolume(delta) {
    const v = getActiveVideo();
    if (!v) return false;
    saveVolume(savedVolume + delta);
    v.volume = savedVolume;
    if (savedVolume > 0 && v.muted) {
      const btn = findMuteButton(v);
      if (btn) btn.click();
      else v.muted = false;
    }
    return true;
  }

  function toggleRepost() {
    if (isStoriesPage()) return false;
    const scope = findActivePostScope();
    const match = findCenterButton(/^(repost|undo repost|remove repost)$/i, scope);
    if (!match) return false;
    match.btn.click();
    return true;
  }

  function toggleComments() {
    if (isStoriesPage()) return false;
    const scope = findActivePostScope();
    const match = findCenterButton(/^(comment|comments|view all .* comments)$/i, scope);
    if (!match) return false;
    match.btn.click();
    return true;
  }

  function stepSpeed(delta) {
    const v = getActiveVideo();
    if (!v) return false;
    const idx = SPEEDS.indexOf(currentSpeed);
    const nextIdx = Math.min(SPEEDS.length - 1, Math.max(0, (idx === -1 ? 1 : idx) + delta));
    currentSpeed = SPEEDS[nextIdx];
    v.playbackRate = currentSpeed;
    if (barSpeedBtn) barSpeedBtn.textContent = currentSpeed + "x";
    return true;
  }

  // Keyboard shortcuts (capture phase)
  window.addEventListener(
    "keydown",
    function (e) {
      if (!controlsEnabled) return;
      if (globalThis.__imnothereNavigation.ownsKeys()) return;
      if (e.target.closest?.(".instashade-bar") && e.key !== "v" && e.key !== "V") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;

      const key = e.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;

      if (key === " " && e.target.closest?.("button, [role=button], [role=switch], a[href]")) return;
      if (e.repeat && [" ", "m", "l", "r", "s", "b", "c", "v"].includes(lower)) return;
      if (key === " ") {
        if (togglePausePlay()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "m") {
        if (toggleMute()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "l") {
        if (toggleLike()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "r") {
        if (toggleRepost()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "c") {
        if (toggleComments()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "b") {
        if (toggleSave()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "s") {
        if (toggleShare()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (lower === "v" && !isStoriesPage()) {
        const v = getActiveVideo();
        if (v) {
          barPinnedByKey = !barPinnedByKey;
          if (barPinnedByKey) {
            trackedVideo = v;
            bindVideoPrefs(v);
            positionFloatingBar(v);
          } else {
            hideFloatingBar();
          }
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "ArrowRight") {
        if (isStoriesPage()) {
          if (navigateStory(1)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        } else if (seekActiveVideo(5)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "ArrowLeft") {
        if (isStoriesPage()) {
          if (navigateStory(-1)) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        } else if (seekActiveVideo(-5)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "ArrowDown" && (isReelsPage() || !!getTopVisibleDialog())) {
        if (navigateReel(1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "ArrowUp" && (isReelsPage() || !!getTopVisibleDialog())) {
        if (navigateReel(-1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "+" || key === "=") {
        if (adjustVolume(0.1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "-" || key === "_") {
        if (adjustVolume(-0.1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "]" || key === ">") {
        if (stepSpeed(1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }

      if (key === "[" || key === "<") {
        if (stepSpeed(-1)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
    },
    true
  );

  // Stories: click-to-pause
  document.addEventListener(
    "click",
    function (e) {
      if (!controlsEnabled || !isStoriesPage()) return;
      if (e.button !== 0) return;
      const t = e.target;
      if (!t || typeof t.closest !== "function") return;
      if (t.closest("button, a, input, textarea, [role='button'], [contenteditable='true'], .instashade-bar")) {
        return;
      }
      const cx = window.innerWidth / 2;
      if (Math.abs(e.clientX - cx) > 260) return;
      if (e.clientY < 90 || e.clientY > window.innerHeight - 100) return;
      togglePausePlay();
    },
    false
  );

  // Seek bar
  let barTimeEl = null;
  let barTrackEl = null;
  let barFillEl = null;
  let barSpeedBtn = null;
  let barDlBtn = null;
  let trackedVideo = null;
  let dragging = false;
  let hoveringBar = false;
  let lastMouseX = -1;
  let lastMouseY = -1;

  function formatSec(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ":" + (s < 10 ? "0" + s : s);
  }

  function ensureFloatingBar() {
    if (barEl || !document.body) return;
    barEl = document.createElement("div");
    barEl.className = "instashade-bar instashade-bar-fixed";

    barTimeEl = document.createElement("span");
    barTimeEl.className = "instashade-time";
    barTimeEl.textContent = "0:00 / 0:00";

    barTrackEl = document.createElement("div");
    barTrackEl.className = "instashade-track";
    barTrackEl.tabIndex = 0;
    barTrackEl.setAttribute("role", "slider");
    barTrackEl.setAttribute("aria-label", "Video position");
    barTrackEl.setAttribute("aria-valuenow", "0");
    barTrackEl.addEventListener("keydown", event => {
      if (!trackedVideo || !Number.isFinite(trackedVideo.duration)) return;
      const time = trackedVideo.currentTime;
      const steps = {
        ArrowRight: time + 5, ArrowUp: time + 5,
        ArrowLeft: time - 5, ArrowDown: time - 5,
        Home: 0, End: trackedVideo.duration
      };
      if (!Object.hasOwn(steps, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      trackedVideo.currentTime = Math.min(trackedVideo.duration, Math.max(0, steps[event.key]));
      updateFloatingBarProgress();
    });
    barFillEl = document.createElement("div");
    barFillEl.className = "instashade-fill";
    barTrackEl.appendChild(barFillEl);

    barSpeedBtn = document.createElement("button");
    barSpeedBtn.type = "button";
    barSpeedBtn.className = "instashade-speed";
    barSpeedBtn.textContent = currentSpeed + "x";
    barSpeedBtn.title = "Playback speed ([ / ])";

    barDlBtn = document.createElement("button");
    barDlBtn.type = "button";
    barDlBtn.className = "instashade-dl-inline";
    barDlBtn.append(globalThis.__imnothereActionIcon("download"));
    barDlBtn.title = "Download video (D)";

    barEl.appendChild(barTimeEl);
    barEl.appendChild(barTrackEl);
    barEl.appendChild(barSpeedBtn);
    barEl.appendChild(barDlBtn);

    const stopEv = function (ev) { ev.stopPropagation(); };
    barEl.addEventListener("click", stopEv);
    barEl.addEventListener("mousedown", stopEv);
    barEl.addEventListener("pointerdown", stopEv);
    barEl.addEventListener("mouseenter", function () { hoveringBar = true; });
    barEl.addEventListener("mouseleave", function () { hoveringBar = false; });

    barSpeedBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = SPEEDS.indexOf(currentSpeed);
      currentSpeed = SPEEDS[(idx + 1) % SPEEDS.length];
      if (trackedVideo) trackedVideo.playbackRate = currentSpeed;
      barSpeedBtn.textContent = currentSpeed + "x";
    });

    barDlBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (trackedVideo) {
        window.dispatchEvent(new CustomEvent("instashade:download-video", { detail: { video: trackedVideo } }));
      }
    });

    const seekFromEvent = function (ev) {
      if (!trackedVideo || !Number.isFinite(trackedVideo.duration) || trackedVideo.duration <= 0) return;
      const tr = barTrackEl.getBoundingClientRect();
      if (tr.width <= 0) return;
      const pct = Math.min(1, Math.max(0, (ev.clientX - tr.left) / tr.width));
      trackedVideo.currentTime = pct * trackedVideo.duration;
      barFillEl.style.width = (pct * 100).toFixed(2) + "%";
      barTimeEl.textContent = formatSec(trackedVideo.currentTime) + " / " + formatSec(trackedVideo.duration);
    };

    barTrackEl.addEventListener("pointerdown", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      dragging = true;
      if (barTrackEl.setPointerCapture) {
        try { barTrackEl.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      seekFromEvent(ev);
    });
    barTrackEl.addEventListener("pointermove", function (ev) {
      if (!dragging) return;
      seekFromEvent(ev);
    });
    barTrackEl.addEventListener("pointerup", function () { dragging = false; });
    barTrackEl.addEventListener("pointercancel", function () { dragging = false; });

    document.body.appendChild(barEl);
  }

  function hideFloatingBar() {
    if (barEl) barEl.classList.remove("visible");
  }

  function updateFloatingBarProgress() {
    if (!barEl || !trackedVideo || dragging) return;
    if (!Number.isFinite(trackedVideo.duration) || trackedVideo.duration <= 0) return;
    const pct = Math.min(100, Math.max(0, (trackedVideo.currentTime / trackedVideo.duration) * 100));
    barFillEl.style.width = pct.toFixed(2) + "%";
    barTrackEl.setAttribute("aria-valuenow", String(Math.round(pct)));
    barTrackEl.setAttribute("aria-valuetext", formatSec(trackedVideo.currentTime) + " of " + formatSec(trackedVideo.duration));
    barTimeEl.textContent = formatSec(trackedVideo.currentTime) + " / " + formatSec(trackedVideo.duration);
  }

  function findHoveredVideo(x, y) {
    if (isStoriesPage()) return null;
    const dlg = getTopVisibleDialog();
    const root = dlg || document;
    const videos = root.querySelectorAll("video");
    let best = null;
    let bestArea = Infinity;
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      const r = v.getBoundingClientRect();
      if (!isVisibleRect(r) || r.width < 180 || r.height < 160) continue;
      // Generous horizontal hover area for letterboxed reels (like feed-opened modal)
      const padX = dlg || isReelsPage() ? 180 : 12;
      if (x >= r.left - padX && x <= r.right + padX && y >= r.top && y <= r.bottom) {
        const area = r.width * r.height;
        if (area < bestArea) {
          bestArea = area;
          best = v;
        }
      }
    }
    return best;
  }

  function positionFloatingBar(v) {
    ensureFloatingBar();
    if (!barEl || !v) return;
    const r = v.getBoundingClientRect();
    if (!isVisibleRect(r) || r.width < 180) {
      hideFloatingBar();
      return;
    }
    // Center the border box in the visible video, even when it is clipped.
    const left = Math.max(0, r.left);
    const right = Math.min(innerWidth, r.right);
    const bottom = Math.min(innerHeight, r.bottom);
    const width = Math.min(right - left - 24, 520);
    if (width < 144 || bottom - Math.max(0, r.top) < 56) {
      hideFloatingBar();
      return;
    }
    barEl.style.left = (left + right - width) / 2 + "px";
    barEl.style.bottom = innerHeight - bottom + 6 + "px";
    barEl.style.width = width + "px";
    if (barDlBtn) barDlBtn.style.display = downloadsEnabled ? "inline-flex" : "none";
    if (barSpeedBtn) barSpeedBtn.textContent = currentSpeed + "x";
    updateFloatingBarProgress();
    barEl.classList.add("visible");
  }

  const styledVideos = new WeakSet();
  function bindVideoPrefs(v) {
    if (!v || styledVideos.has(v)) return;
    styledVideos.add(v);
    const apply = function () {
      if (!controlsEnabled) return;
      try {
        v.volume = savedVolume;
        if (currentSpeed !== 1) v.playbackRate = currentSpeed;
      } catch (_) {}
    };
    v.addEventListener("loadedmetadata", apply);
    v.addEventListener("play", apply);
    v.addEventListener("timeupdate", function () {
      if (v === trackedVideo) updateFloatingBarProgress();
    });
    apply();
  }

  function refreshHoverState() {
    if (!controlsEnabled || isStoriesPage()) {
      barPinnedByKey = false;
      hideFloatingBar();
      return;
    }
    if (barPinnedByKey) {
      const active = (trackedVideo && trackedVideo.isConnected && isVisibleRect(trackedVideo.getBoundingClientRect()))
        ? trackedVideo
        : getActiveVideo();
      if (active) {
        trackedVideo = active;
        bindVideoPrefs(active);
        positionFloatingBar(active);
        return;
      }
      barPinnedByKey = false;
      hideFloatingBar();
      return;
    }
    if (!showSeekBar) {
      hideFloatingBar();
      return;
    }
    if (dragging || hoveringBar || barEl?.contains(document.activeElement)) {
      if (trackedVideo && trackedVideo.isConnected) {
        positionFloatingBar(trackedVideo);
        return;
      }
    }
    const v = findHoveredVideo(lastMouseX, lastMouseY);
    if (v) {
      trackedVideo = v;
      bindVideoPrefs(v);
      positionFloatingBar(v);
    } else {
      hideFloatingBar();
    }
  }

  window.addEventListener(
    "mousemove",
    function (e) {
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      refreshHoverState();
    },
    { passive: true }
  );

  window.addEventListener("resize", refreshHoverState, { passive: true });
  window.addEventListener("scroll", refreshHoverState, { passive: true, capture: true });

  function startObserver() {
    for (const video of document.querySelectorAll("video")) bindVideoPrefs(video);
    const obs = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.tagName === "VIDEO") bindVideoPrefs(node);
          else for (const video of node.querySelectorAll("video")) bindVideoPrefs(video);
        }
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObserver, { once: true });
  } else {
    startObserver();
  }
})();
