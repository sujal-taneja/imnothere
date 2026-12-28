/**
 * imnothere — Story controls, profile photos and copied links.
 * - Disable Story Auto-Advance (photo stories auto-paused; video stories loop in main-hook.js)
 * - Profile Pic HD Zoom lightbox + 1-click Download (hover zoom button on profiles + Alt+Click any avatar)
 * - Clean Share Links on manual copy events (strips ?igsh=, igshid, utm_*, fbclid)
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";
  const CHANNEL_TO_MAIN = "instashade:to-main";
  const CHANNEL_TO_BRIDGE = "instashade:to-bridge";

  let opts = {
    noStoryAutoAdvance: false,
    profilePicZoom: true,
    downloads: true,
    cleanLinks: true
  };

  let avatarReqSeq = 0;
  const avatarResolvers = new Map();

  function syncSettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    opts.noStoryAutoAdvance = cfg.noStoryAutoAdvance === true;
    opts.profilePicZoom = cfg.profilePicZoom !== false;
    opts.cleanLinks = cfg.cleanLinks !== false;
    opts.downloads = cfg.downloads !== false;
    const button = document.querySelector(".instashade-lightbox-btn.primary");
    if (button) button.hidden = !opts.downloads;
    document.documentElement.toggleAttribute("data-instashade-zoom-off", !opts.profilePicZoom);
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

  // Receive RESOLVE_AVATAR_RESULT from MAIN world
  window.addEventListener("message", function (ev) {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.__channel !== CHANNEL_TO_BRIDGE || msg.type !== "RESOLVE_AVATAR_RESULT") return;
    const reqId = msg.payload && msg.payload.reqId;
    const fn = avatarResolvers.get(reqId);
    if (fn) {
      avatarResolvers.delete(reqId);
      fn(msg.payload.url || "");
    }
  });

  function resolveHdAvatar(username) {
    if (!username) return Promise.resolve("");
    return new Promise(function (resolve) {
      const reqId = "av_" + ++avatarReqSeq + "_" + Date.now();
      const timer = setTimeout(function () {
        if (avatarResolvers.has(reqId)) {
          avatarResolvers.delete(reqId);
          resolve("");
        }
      }, 900);
      avatarResolvers.set(reqId, function (url) {
        clearTimeout(timer);
        resolve(url);
      });
      try {
        window.postMessage(
          { __channel: CHANNEL_TO_MAIN, type: "RESOLVE_AVATAR", payload: { reqId, username } },
          window.location.origin
        );
      } catch (_) {
        clearTimeout(timer);
        avatarResolvers.delete(reqId);
        resolve("");
      }
    });
  }

  // Clean Share Links on manual copy & execCommand("copy")
  const TRACKING_PARAMS = new Set([
    "igsh", "igshid", "ig_rid", "ig_mid", "fbclid", "s"
  ]);
  const MEDIA_ROUTE_RE = /^\/(?:reel|reels|p|tv|stories)(?:\/|$)/i;

  function cleanInstagramText(text) {
    if (typeof text !== "string" || text.indexOf("instagram.com") === -1) return text;
    return text.replace(/https?:\/\/(?:www\.|m\.)?instagram\.com\/[^\s"'<>]+/gi, function (raw) {
      try {
        const u = new URL(raw);
        if (!u.search) return raw;
        const isMediaRoute = MEDIA_ROUTE_RE.test(u.pathname);
        let changed = false;
        const del = [];
        u.searchParams.forEach(function (_v, k) {
          const lk = k.toLowerCase();
          if (isMediaRoute) {
            if (lk !== "img_index") del.push(k);
          } else if (TRACKING_PARAMS.has(lk) || lk.startsWith("utm_")) {
            del.push(k);
          }
        });
        for (let i = 0; i < del.length; i++) {
          u.searchParams.delete(del[i]);
          changed = true;
        }
        return changed ? u.toString() : raw;
      } catch (_) {
        return raw;
      }
    });
  }

  document.addEventListener("copy", function (ev) {
    if (!opts.cleanLinks || !ev.clipboardData) return;
    let raw = window.getSelection ? String(window.getSelection()) : "";
    if (!raw && document.activeElement && typeof document.activeElement.value === "string") {
      const ae = document.activeElement;
      const start = typeof ae.selectionStart === "number" ? ae.selectionStart : 0;
      const end = typeof ae.selectionEnd === "number" ? ae.selectionEnd : 0;
      raw = ae.value.slice(start, end);
    }
    if (!raw || raw.indexOf("instagram.com") === -1) return;
    const cleaned = cleanInstagramText(raw);
    if (cleaned !== raw) {
      ev.preventDefault();
      ev.clipboardData.setData("text/plain", cleaned);
    }
  }, true);

  // Disable Story Auto-Advance (photo slides)
  let lastStoryKey = "";
  let pauseTimer = null;

  function hasCenterStoryVideo() {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const r = videos[i].getBoundingClientRect();
      if (r.width >= 150 && r.height >= 200) {
        if (Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) < 280) {
          return true;
        }
      }
    }
    return false;
  }

  function clickCenterStoryPause() {
    const cx = window.innerWidth / 2;
    const candidates = document.querySelectorAll("svg[aria-label], button[aria-label], [role='button'][aria-label]");
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const label = (el.getAttribute("aria-label") || "").trim();
      if (!/^pause$/i.test(label)) continue;
      const btn = el.closest("button, [role='button']") || el;
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const dx = Math.abs(r.left + r.width / 2 - cx);
      if (dx > 360) continue;
      if (dx < bestDist) {
        bestDist = dx;
        best = btn;
      }
    }
    if (best) best.click();
  }

  function checkPhotoStoryPause() {
    if (!opts.noStoryAutoAdvance || window.location.pathname.indexOf("/stories") !== 0) {
      lastStoryKey = "";
      return;
    }
    const key = window.location.pathname;
    if (key === lastStoryKey) return;
    lastStoryKey = key;
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(function () {
      if (!opts.noStoryAutoAdvance || window.location.pathname !== key) return;
      // Only auto-pause photo stories; video stories loop cleanly in main-hook.js
      if (!hasCenterStoryVideo()) {
        clickCenterStoryPause();
      }
    }, 260);
  }

  // Profile Pic HD Zoom Lightbox
  let lightboxEl = null;
  let returnFocus = null;

  function closeLightbox() {
    if (lightboxEl && lightboxEl.parentNode) {
      lightboxEl.parentNode.removeChild(lightboxEl);
      returnFocus?.focus({ preventScroll: true });
      returnFocus = null;
    }
    lightboxEl = null;
  }

  function triggerAvatarDownload(url, username) {
    const extName = url.indexOf(".webp") !== -1 ? "webp" : "jpg";
    const safeUser = String(username || "profile").replace(/[^a-zA-Z0-9._-]+/g, "_");
    const filename = "imnothere_" + safeUser + "_avatar." + extName;
    try {
      const p = ext.runtime.sendMessage({ type: "DOWNLOAD_URL", url, filename });
      if (p && typeof p.then === "function") p.catch(function () {});
    } catch (_) {}
  }

  async function openAvatarLightbox(imgEl, usernameHint) {
    if (!imgEl) return;
    const fallbackUrl = imgEl.currentSrc || imgEl.src || "";
    if (!fallbackUrl.startsWith("http")) return;

    const username = usernameHint || inferUsernameFromPage(imgEl);
    const hdUrl = await resolveHdAvatar(username);
    const finalUrl = hdUrl || fallbackUrl;

    closeLightbox();
    lightboxEl = document.createElement("div");
    returnFocus = document.activeElement;
    lightboxEl.className = "instashade-lightbox";
    lightboxEl.setAttribute("role", "dialog");
    lightboxEl.setAttribute("aria-label", "Profile picture");
    lightboxEl.setAttribute("aria-modal", "true");

    const card = document.createElement("div");
    card.className = "instashade-lightbox-card";

    const img = document.createElement("img");
    img.src = finalUrl;
    img.alt = username ? "@" + username : "Profile picture";
    img.className = "instashade-lightbox-img";
    img.addEventListener("error", function () {
      if (img.src !== fallbackUrl) img.src = fallbackUrl;
    });

    const footer = document.createElement("div");
    footer.className = "instashade-lightbox-footer";

    const title = document.createElement("span");
    title.className = "instashade-lightbox-user";
    title.textContent = username ? "@" + username : "Profile picture";

    const actions = document.createElement("div");
    actions.className = "instashade-lightbox-actions";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "instashade-lightbox-btn primary";
    const label = document.createElement("span");
    label.textContent = "Download";
    dlBtn.append(globalThis.__imnothereActionIcon("download", 15), label);
    dlBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (opts.downloads) triggerAvatarDownload(img.src || finalUrl, username);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "instashade-lightbox-btn";
    closeBtn.textContent = "Close";
    closeBtn.dataset.inhClose = "";
    closeBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      closeLightbox();
    });

    dlBtn.hidden = !opts.downloads;
    actions.appendChild(dlBtn);
    actions.appendChild(closeBtn);
    footer.appendChild(title);
    footer.appendChild(actions);
    card.appendChild(img);
    card.appendChild(footer);
    lightboxEl.appendChild(card);

    lightboxEl.addEventListener("click", function (ev) {
      if (ev.target === lightboxEl) closeLightbox();
    });
    card.addEventListener("click", function (ev) { ev.stopPropagation(); });

    document.body.appendChild(lightboxEl);
    closeBtn.focus({ preventScroll: true });
  }

  function inferUsernameFromPage(imgEl) {
    // 1. Check alt text ("username's profile picture")
    const alt = (imgEl && imgEl.getAttribute("alt")) || "";
    const altMatch = alt.match(/^([A-Za-z0-9._]+)'s profile picture/i);
    if (altMatch) return altMatch[1];

    // 2. Check profile page path (/username/)
    const pathMatch = window.location.pathname.match(/^\/([A-Za-z0-9._]+)\/?$/);
    if (pathMatch && !/^(explore|reels|direct|stories|accounts|p|reel)$/.test(pathMatch[1])) {
      return pathMatch[1];
    }
    return "";
  }

  // Alt+Click any profile picture anywhere on Instagram to zoom
  document.addEventListener(
    "click",
    function (ev) {
      if (!opts.profilePicZoom || !ev.altKey) return;
      const t = ev.target;
      if (!t || t.tagName !== "IMG") return;
      const alt = (t.getAttribute("alt") || "").toLowerCase();
      if (alt.indexOf("profile picture") === -1 && !t.closest("header")) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      openAvatarLightbox(t, "");
    },
    true
  );

  // Subtle hover 🔍 button on profile page header avatars
  const wiredAvatars = new WeakSet();

  function scanProfileAvatars() {
    if (!opts.profilePicZoom) return;
    const pathMatch = window.location.pathname.match(/^\/([A-Za-z0-9._]+)\/?$/);
    if (!pathMatch || /^(explore|reels|direct|stories|accounts|p|reel)$/.test(pathMatch[1])) {
      return;
    }
    const username = pathMatch[1];
    const headerImgs = document.querySelectorAll("header img");
    for (let i = 0; i < headerImgs.length; i++) {
      const img = headerImgs[i];
      if (wiredAvatars.has(img)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 70 || r.height < 70 || r.width > 260) continue;
      const host = img.closest("span, div, button") || img.parentElement;
      if (!host || host.querySelector(".instashade-avatar-zoom")) continue;

      wiredAvatars.add(img);
      if (window.getComputedStyle(host).position === "static") {
        host.style.position = "relative";
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "instashade-avatar-zoom";
      btn.append(globalThis.__imnothereActionIcon("zoom"));
      btn.title = "View full-res profile picture (or Alt+Click any avatar)";
      btn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        openAvatarLightbox(img, username);
      });
      host.appendChild(btn);
    }
  }

  function boot() {
    scanProfileAvatars();
    checkPhotoStoryPause();
    let timer = null;
    const schedule = function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        scanProfileAvatars();
        checkPhotoStoryPause();
      }, 280);
    };
    const obs = new MutationObserver(schedule);
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(checkPhotoStoryPause, 350);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
