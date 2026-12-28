/**
 * imnothere — One-click Downloads for Stories, Reels, and Feed Photos/Videos.
 * Resolves full-res CDN URLs (including combined MP4 for blob: MSE videos) via main-hook.js
 * and downloads via background/downloader.js.
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;
  const STORAGE_KEY = "instashade_settings";
  const LOCAL_CACHE_KEY = "__instashade_settings_v1";
  const CHANNEL_TO_MAIN = "instashade:to-main";
  const CHANNEL_TO_BRIDGE = "instashade:to-bridge";

  let downloadsEnabled = true;
  let reqSeq = 0;
  const pendingResolvers = new Map();

  function syncSettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    downloadsEnabled = cfg.downloads !== false;
    document.documentElement.toggleAttribute("data-instashade-dl-off", !downloadsEnabled);
    updateStoryButtonVisibility();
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

  // Receive RESOLVE_MEDIA_RESULT from MAIN world
  window.addEventListener("message", function (ev) {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.__channel !== CHANNEL_TO_BRIDGE || msg.type !== "RESOLVE_MEDIA_RESULT") return;
    const reqId = msg.payload && msg.payload.reqId;
    const resolver = pendingResolvers.get(reqId);
    if (resolver) {
      pendingResolvers.delete(reqId);
      resolver(msg.payload.result || null);
    }
  });

  function resolveMediaInMain(query) {
    return new Promise(function (resolve) {
      const reqId = "dl_" + ++reqSeq + "_" + Date.now();
      const timer = setTimeout(function () {
        if (pendingResolvers.has(reqId)) {
          pendingResolvers.delete(reqId);
          resolve(null);
        }
      }, 1200);
      pendingResolvers.set(reqId, function (result) {
        clearTimeout(timer);
        resolve(result);
      });
      try {
        window.postMessage(
          { __channel: CHANNEL_TO_MAIN, type: "RESOLVE_MEDIA", payload: Object.assign({ reqId }, query) },
          window.location.origin
        );
      } catch (_) {
        clearTimeout(timer);
        pendingResolvers.delete(reqId);
        resolve(null);
      }
    });
  }

  function sendBackgroundDownload(url, filename) {
    return new Promise(function (resolve) {
      try {
        const res = ext.runtime.sendMessage({ type: "DOWNLOAD_URL", url, filename });
        if (res && typeof res.then === "function") {
          res.then(resolve, function () { resolve({ ok: false }); });
        } else {
          ext.runtime.sendMessage({ type: "DOWNLOAD_URL", url, filename }, function (resp) {
            if (ext.runtime.lastError) return resolve({ ok: false, error: ext.runtime.lastError.message });
            resolve(resp || { ok: false });
          });
        }
      } catch (_) {
        resolve({ ok: false });
      }
    });
  }

  // Media metadata helpers
  function isStoriesPage() {
    return window.location.pathname.indexOf("/stories") === 0;
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return !!(typeof el.closest === "function" && el.closest('[contenteditable="true"], [role="textbox"]'));
  }

  function bestSrcFromImg(img) {
    if (!img) return "";
    if (img.srcset) {
      let bestUrl = "";
      let bestW = -1;
      const parts = img.srcset.split(",");
      for (let i = 0; i < parts.length; i++) {
        const segs = parts[i].trim().split(/\s+/);
        const u = segs[0] || "";
        const w = parseInt(segs[1], 10) || 0;
        if (u.startsWith("http") && (w > bestW || !bestUrl)) {
          bestW = w;
          bestUrl = u;
        }
      }
      if (bestUrl) return bestUrl;
    }
    const src = img.currentSrc || img.src || "";
    return src.startsWith("http") ? src : "";
  }

  function parseRouteInfo() {
    const path = window.location.pathname;
    const storyMatch = path.match(/^\/stories\/([^/]+)(?:\/([0-9]+))?/);
    if (storyMatch) {
      return {
        isStory: true,
        username: storyMatch[1] === "highlights" ? "" : storyMatch[1],
        pk: storyMatch[2] || "",
        code: ""
      };
    }
    const codeMatch = path.match(/^\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    if (codeMatch) {
      return { isStory: false, username: "", pk: "", code: codeMatch[1] };
    }
    return { isStory: false, username: "", pk: "", code: "" };
  }

  function extractContextFromScope(scopeEl, videoEl, imgEl) {
    const route = parseRouteInfo();
    let code = route.code;
    let username = route.username;
    const pk = route.pk;
    const assetKeys = [];

    if (videoEl && videoEl.poster) assetKeys.push(videoEl.poster);
    if (imgEl) {
      const s = bestSrcFromImg(imgEl);
      if (s) assetKeys.push(s);
    }

    if (scopeEl && scopeEl.querySelectorAll) {
      if (!code) {
        const links = scopeEl.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]');
        for (let i = 0; i < links.length; i++) {
          const m = (links[i].getAttribute("href") || "").match(/\/(?:reel|p)\/([A-Za-z0-9_-]+)/);
          if (m) {
            code = m[1];
            break;
          }
        }
      }
      if (!username) {
        const userLink = scopeEl.querySelector('header a[href^="/"], a[href^="/"][role="link"]');
        if (userLink) {
          const m = (userLink.getAttribute("href") || "").match(/^\/([A-Za-z0-9._]+)\/?$/);
          if (m && !/^(explore|reels|direct|stories|accounts|p|reel)$/.test(m[1])) {
            username = m[1];
          }
        }
      }
      // Collect nearby thumbnail/poster URLs so video_versions lookup succeeds via poster asset key
      const imgs = scopeEl.querySelectorAll("img");
      for (let i = 0; i < imgs.length && assetKeys.length < 8; i++) {
        const r = imgs[i].getBoundingClientRect();
        if (r.width >= 120 && r.height >= 120) {
          const u = bestSrcFromImg(imgs[i]);
          if (u && assetKeys.indexOf(u) === -1) assetKeys.push(u);
        }
      }
    }

    let fallbackUrl = "";
    if (videoEl) {
      const vs = videoEl.currentSrc || videoEl.src || "";
      if (vs.startsWith("http")) fallbackUrl = vs;
    }
    if (!fallbackUrl && imgEl) {
      fallbackUrl = bestSrcFromImg(imgEl);
    }

    return {
      isStory: route.isStory,
      pk,
      code,
      username,
      assetKeys,
      preferVideo: !!videoEl,
      forceImage: !videoEl && !!imgEl,
      fallbackUrl
    };
  }

  async function runDownload(query) {
    const resolved = await resolveMediaInMain(query);
    if (!resolved || !resolved.url) return false;
    const dl = await sendBackgroundDownload(resolved.url, resolved.filename);
    return !!(dl && dl.ok);
  }

  // Listen for download button clicks from floating video bar
  window.addEventListener("instashade:download-video", function (ev) {
    if (!downloadsEnabled) return;
    const video = ev && ev.detail && ev.detail.video;
    if (!video) return;
    const scope = video.closest('[role="dialog"], article, section, [role="presentation"]') || video.parentElement;
    const q = extractContextFromScope(scope, video, null);
    runDownload(q);
  });

  // Subtle hover Download button on Feed / Carousel photos
  const wiredImgs = new WeakSet();

  function maybeWirePhoto(img) {
    if (!img || wiredImgs.has(img) || isStoriesPage()) return;
    const src = bestSrcFromImg(img);
    if (!src || src.indexOf("cdninstagram.com") === -1 && src.indexOf("fbcdn.net") === -1) return;
    const r = img.getBoundingClientRect();
    if (r.width < 260 || r.height < 200) return;
    // Skip video posters (they already get the video bar) & profile avatars
    const host = img.parentElement;
    if (!host || host.querySelector("video") || host.querySelector(".instashade-dl-photo")) return;
    if (img.closest("header, nav, [role='banner']")) return;

    wiredImgs.add(img);
    if (window.getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "instashade-dl-photo";
    btn.append(globalThis.__imnothereActionIcon("download"));
    btn.title = "Download photo (D)";

    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      const scope = img.closest("article, [role='dialog'], section") || host;
      const q = extractContextFromScope(scope, null, img);
      runDownload(q);
    });

    host.appendChild(btn);
  }

  // Floating Download button while viewing Stories
  let storyBtn = null;

  function findActiveStoryMedia() {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    let bestVideo = null;
    let bestVidDist = Infinity;
    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const r = videos[i].getBoundingClientRect();
      if (r.width < 160 || r.height < 200) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < 260 && d < bestVidDist) {
        bestVidDist = d;
        bestVideo = videos[i];
      }
    }
    if (bestVideo) return { video: bestVideo, img: null };

    let bestImg = null;
    let bestImgDist = Infinity;
    const imgs = document.querySelectorAll("img");
    for (let i = 0; i < imgs.length; i++) {
      const r = imgs[i].getBoundingClientRect();
      if (r.width < 180 || r.height < 220) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < 260 && d < bestImgDist) {
        bestImgDist = d;
        bestImg = imgs[i];
      }
    }
    return { video: null, img: bestImg };
  }

  function ensureStoryButton() {
    if (storyBtn || !document.body) return;
    storyBtn = document.createElement("button");
    storyBtn.type = "button";
    storyBtn.className = "instashade-dl-story";
    const label = document.createElement("span");
    label.textContent = "Download";
    storyBtn.append(globalThis.__imnothereActionIcon("download", 14), label);
    storyBtn.title = "Download current story (D)";
    storyBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      downloadCurrentVisible();
    });
    document.body.appendChild(storyBtn);
  }

  function updateStoryButtonVisibility() {
    if (!downloadsEnabled || !isStoriesPage()) {
      if (storyBtn) storyBtn.style.display = "none";
      return;
    }
    ensureStoryButton();
    if (storyBtn) storyBtn.style.display = "inline-flex";
  }

  // Keyboard shortcut D (Download active Story / Reel / Feed post)
  function downloadCurrentVisible() {
    if (isStoriesPage()) {
      const media = findActiveStoryMedia();
      const scope = (media.video || media.img)?.closest("section, [role='presentation']") || document;
      const q = extractContextFromScope(scope, media.video, media.img);
      return runDownload(q);
    }

    // Prefer topmost visible dialog first (e.g. Reel opened from Feed)
    let searchRoot = document;
    const dialogs = document.querySelectorAll('[role="dialog"]');
    for (let i = dialogs.length - 1; i >= 0; i--) {
      const dr = dialogs[i].getBoundingClientRect();
      if (dr.width > 240 && dr.height > 200 && dr.bottom > 0 && dr.top < window.innerHeight) {
        searchRoot = dialogs[i];
        break;
      }
    }

    // Find centered visible video first, else centered visible photo
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;

    let bestVid = null;
    let bestVidDist = Infinity;
    const videos = searchRoot.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const r = videos[i].getBoundingClientRect();
      if (r.width < 160 || r.height < 160 || r.bottom < 0 || r.top > window.innerHeight) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) - (videos[i].paused ? 0 : 80);
      if (d < bestVidDist) {
        bestVidDist = d;
        bestVid = videos[i];
      }
    }
    if (bestVid) {
      const scope = bestVid.closest('[role="dialog"], article, section, [role="presentation"]') || bestVid.parentElement;
      return runDownload(extractContextFromScope(scope, bestVid, null));
    }

    let bestImg = null;
    let bestImgDist = Infinity;
    const imgs = document.querySelectorAll("article img, [role='dialog'] img");
    for (let i = 0; i < imgs.length; i++) {
      const r = imgs[i].getBoundingClientRect();
      if (r.width < 240 || r.height < 200 || r.bottom < 0 || r.top > window.innerHeight) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < bestImgDist) {
        bestImgDist = d;
        bestImg = imgs[i];
      }
    }
    if (bestImg) {
      const scope = bestImg.closest("article, [role='dialog'], section") || bestImg.parentElement;
      return runDownload(extractContextFromScope(scope, null, bestImg));
    }

    return Promise.resolve(false);
  }

  window.addEventListener(
    "keydown",
    function (e) {
      if (!downloadsEnabled) return;
      if (globalThis.__imnothereNavigation.ownsKeys()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
      if (e.key === "d" || e.key === "D") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) downloadCurrentVisible();
      }
    },
    true
  );

  // Scan & observe DOM
  function scan() {
    updateStoryButtonVisibility();
    if (!downloadsEnabled) return;
    if (!isStoriesPage()) {
      const imgs = document.querySelectorAll("article img, [role='dialog'] img");
      for (let i = 0; i < imgs.length; i++) maybeWirePhoto(imgs[i]);
    }
  }

  function boot() {
    scan();
    let timer = null;
    const scheduleScan = function () {
      if (timer) return;
      timer = setTimeout(function () {
        timer = null;
        scan();
      }, 250);
    };
    const obs = new MutationObserver(scheduleScan);
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(updateStoryButtonVisibility, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
