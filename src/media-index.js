/**
 * imnothere — Instagram media URL index.
 * Extracts full-resolution image & combined MP4 video URLs from Instagram's
 * GraphQL / REST responses and SSR data-sjs JSON blocks so blob: MSE videos
 * can be downloaded cleanly with audio.
 */
(function (root) {
  "use strict";

  function extractAssetKey(url) {
    if (typeof url !== "string" || !url) return "";
    const clean = url.split("?")[0];
    const lastSlash = clean.lastIndexOf("/");
    const file = lastSlash !== -1 ? clean.slice(lastSlash + 1) : clean;
    const dot = file.lastIndexOf(".");
    const stem = dot !== -1 ? file.slice(0, dot) : file;
    return stem.length >= 8 ? stem.toLowerCase() : "";
  }

  function pickBestCandidate(list) {
    if (!Array.isArray(list) || list.length === 0) return "";
    let bestUrl = "";
    let bestScore = -1;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item.url !== "string" || !item.url.startsWith("http")) continue;
      const w = Number(item.width) || 0;
      const h = Number(item.height) || 0;
      const score = w * h;
      if (score > bestScore || !bestUrl) {
        bestScore = score;
        bestUrl = item.url;
      }
    }
    return bestUrl;
  }

  function sanitizeName(str) {
    return String(str || "instagram")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "instagram";
  }

  function normalizePk(raw) {
    if (raw === undefined || raw === null) return "";
    const s = String(raw).trim();
    const under = s.indexOf("_");
    return under !== -1 ? s.slice(0, under) : s;
  }

  function createMediaIndex(maxEntries) {
    const limit = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 600;
    const byId = new Map();
    const byCode = new Map();
    const byAssetKey = new Map();
    const byUserAvatar = new Map();

    function trimMap(map) {
      while (map.size > limit) {
        const firstKey = map.keys().next().value;
        map.delete(firstKey);
      }
    }

    function remember(map, key, item) {
      if (!key) return;
      const existing = map.get(key);
      // A later image-only response may describe a video we already indexed.
      map.set(key, existing ? {
        ...existing, ...item,
        videoUrl: item.videoUrl || existing.videoUrl,
        imageUrl: item.imageUrl || existing.imageUrl
      } : item);
      trimMap(map);
    }

    function storeItem(item) {
      if (!item || (!item.videoUrl && !item.imageUrl)) return;
      remember(byId, item.pk, item);
      remember(byCode, item.code, item);
      if (item.assetKeys && item.assetKeys.length) {
        for (let i = 0; i < item.assetKeys.length; i++) {
          const k = item.assetKeys[i];
          if (!k) continue;
          const existing = byAssetKey.get(k);
          // Prefer entries that have a videoUrl over image-only entries for the same poster
          if (!existing || (!existing.videoUrl && item.videoUrl)) {
            byAssetKey.set(k, item);
          }
        }
        trimMap(byAssetKey);
      }
    }

    function walk(node, ctxUsername, isStoryCtx, depth, seen) {
      if (!node || typeof node !== "object" || depth > 22) return;
      if (seen.has(node)) return;
      seen.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          walk(node[i], ctxUsername, isStoryCtx, depth + 1, seen);
        }
        return;
      }

      const nextUser =
        (node.user && typeof node.user.username === "string" && node.user.username) ||
        (node.owner && typeof node.owner.username === "string" && node.owner.username) ||
        (typeof node.username === "string" && node.username) ||
        ctxUsername;

      const nextStory =
        isStoryCtx ||
        node.reel_type === "user_reel" ||
        node.reel_type === "highlight_reel" ||
        node.__typename === "XDTReelDict" ||
        Object.prototype.hasOwnProperty.call(node, "expiring_at") ||
        Object.prototype.hasOwnProperty.call(node, "story_cta");

      // Capture HD profile pictures (hd_profile_pic_url_info / hd_profile_pic_versions / profile_pic_url_hd)
      if (typeof node.username === "string" && node.username) {
        const hdUrl =
          (node.hd_profile_pic_url_info && typeof node.hd_profile_pic_url_info.url === "string" && node.hd_profile_pic_url_info.url) ||
          (Array.isArray(node.hd_profile_pic_versions) && pickBestCandidate(node.hd_profile_pic_versions)) ||
          (typeof node.profile_pic_url_hd === "string" && node.profile_pic_url_hd) ||
          "";
        if (hdUrl && hdUrl.startsWith("http")) {
          byUserAvatar.set(node.username.toLowerCase(), hdUrl);
          trimMap(byUserAvatar);
        }
      }

      // Check if this object looks like a media item
      const hasVideoVersions = Array.isArray(node.video_versions) && node.video_versions.length > 0;
      const hasImageVersions =
        node.image_versions2 && Array.isArray(node.image_versions2.candidates) && node.image_versions2.candidates.length > 0;
      const directVideo = typeof node.video_url === "string" && node.video_url.startsWith("http") ? node.video_url : "";
      const directImage = typeof node.display_url === "string" && node.display_url.startsWith("http") ? node.display_url : "";

      if (hasVideoVersions || hasImageVersions || directVideo || directImage) {
        const videoUrl = (hasVideoVersions ? pickBestCandidate(node.video_versions) : "") || directVideo;
        const imageUrl = (hasImageVersions ? pickBestCandidate(node.image_versions2.candidates) : "") || directImage;
        const pk = normalizePk(node.pk || node.id || node.media_id);
        const code = typeof node.code === "string" ? node.code : (typeof node.shortcode === "string" ? node.shortcode : "");

        const assetKeys = [];
        const addKey = function (u) {
          const k = extractAssetKey(u);
          if (k && assetKeys.indexOf(k) === -1) assetKeys.push(k);
        };
        if (hasImageVersions) {
          for (let i = 0; i < node.image_versions2.candidates.length; i++) {
            addKey(node.image_versions2.candidates[i] && node.image_versions2.candidates[i].url);
          }
        }
        addKey(directImage);
        addKey(videoUrl);

        if (videoUrl || imageUrl) {
          storeItem({
            pk,
            code,
            username: nextUser || "",
            videoUrl,
            imageUrl,
            assetKeys,
            isStory: !!nextStory
          });
        }
      }

      // Recurse into carousel_media & other nested fields
      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = node[k];
        if (v && typeof v === "object") {
          walk(v, nextUser, nextStory || k === "reels_media" || k === "reels", depth + 1, seen);
        }
      }
    }

    function ingestObject(obj) {
      if (!obj || typeof obj !== "object") return;
      walk(obj, "", false, 0, new WeakSet());
    }

    function ingestJsonText(text) {
      if (typeof text !== "string" || text.length < 20) return;
      // Fast pre-check so we skip unrelated JSON payloads cheaply
      if (
        text.indexOf("video_versions") === -1 &&
        text.indexOf("image_versions2") === -1 &&
        text.indexOf("video_url") === -1 &&
        text.indexOf("display_url") === -1 &&
        text.indexOf("hd_profile_pic") === -1 &&
        text.indexOf("profile_pic_url_hd") === -1
      ) {
        return;
      }
      // Instagram sometimes prefixes responses with "for (;;);"
      let cleaned = text.trim();
      if (cleaned.startsWith("for (;;);")) cleaned = cleaned.slice(9);
      // Handle newline-delimited GraphQL chunks too
      if (cleaned.indexOf("\n{") !== -1) {
        const lines = cleaned.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line.startsWith("{")) continue;
          try {
            ingestObject(JSON.parse(line));
          } catch (_) {}
        }
        return;
      }
      try {
        ingestObject(JSON.parse(cleaned));
      } catch (_) {}
    }

    function resolve(query) {
      const q = query || {};
      const preferVideo = !!q.preferVideo;
      let match = null;

      if (q.pk) {
        match = byId.get(normalizePk(q.pk)) || null;
      }
      if (!match && Array.isArray(q.assetKeys)) {
        for (let i = 0; i < q.assetKeys.length; i++) {
          const k = extractAssetKey(q.assetKeys[i]) || String(q.assetKeys[i] || "").toLowerCase();
          if (k && byAssetKey.has(k)) {
            match = byAssetKey.get(k);
            break;
          }
        }
      }
      // A carousel shares a shortcode. The displayed asset identifies the slide.
      if (!match && q.code && !q.isStory) match = byCode.get(String(q.code)) || null;
      if (match) {
        const useVideo = (preferVideo && match.videoUrl) || (!match.imageUrl && match.videoUrl) || (match.videoUrl && !q.forceImage);
        const url = useVideo ? match.videoUrl : match.imageUrl;
        if (url) {
          const ext = useVideo ? "mp4" : (url.indexOf(".webp") !== -1 ? "webp" : "jpg");
          const who = sanitizeName(match.username || q.username || "instagram");
          const tag = q.isStory ? "story" : (useVideo ? "reel" : "post");
          const suffix = sanitizeName(match.code || match.pk || Date.now());
          return {
            url,
            isVideo: !!useVideo,
            filename: "imnothere_" + who + "_" + tag + "_" + suffix + "." + ext
          };
        }
      }

      if (typeof q.fallbackUrl === "string" && q.fallbackUrl.startsWith("http")) {
        const isVid = !!q.preferVideo || /\.mp4(\?|$)/i.test(q.fallbackUrl);
        const ext = isVid ? "mp4" : (q.fallbackUrl.indexOf(".webp") !== -1 ? "webp" : "jpg");
        const who = sanitizeName(q.username || "instagram");
        const tag = q.isStory ? "story" : (isVid ? "video" : "photo");
        return {
          url: q.fallbackUrl,
          isVideo: isVid,
          filename: "imnothere_" + who + "_" + tag + "_" + Date.now() + "." + ext
        };
      }

      return null;
    }

    function resolveAvatar(username) {
      if (!username) return "";
      return byUserAvatar.get(String(username).toLowerCase()) || "";
    }

    return {
      ingestObject,
      ingestJsonText,
      resolve,
      resolveAvatar,
      size: function () {
        return { ids: byId.size, codes: byCode.size, assets: byAssetKey.size, avatars: byUserAvatar.size };
      }
    };
  }

  const api = {
    createMediaIndex,
    extractAssetKey,
    pickBestCandidate,
    sanitizeName,
    normalizePk
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.__InstaShadeMediaIndex = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
