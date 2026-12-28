/**
 * imnothere — pure classification rules for Ghost Mode.
 * Loaded both in the browser MAIN world (attached to globalThis.__InstaShadeRules)
 * and in Node.js for unit testing (module.exports).
 */
(function (root) {
  "use strict";

  const DEFAULT_SETTINGS = Object.freeze({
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
  });

  const STORY_URL_PATTERNS = [
    "/stories/reel/seen",
    "/media/seen",
    "/stories/seen",
    "reel_seen"
  ];

  const STORY_BODY_PATTERNS = [
    "polarismarkstoryseen",
    "polarisstoriesv3seenmutation",
    "storiesv3seenmutation",
    "storiesupdateseenstatemutation",
    "storyseenmutation",
    "reelseenmutation",
    "viewseenmutation",
    "stories__reel__seen",
    "view_seen_at",
    "viewseenat"
  ];

  const DIRECT_HTTP_URL_PATTERNS = [
    "mark_seen",
    "mark_read",
    "mark_as_read"
  ];

  const DIRECT_HTTP_BODY_PATTERNS = [
    "mark_seen",
    "mark_item_seen",
    "direct_mark_seen",
    "mark_thread_seen",
    "markthreadread",
    "markthreadasread",
    "mark_as_read",
    "mark_read",
    "ig_mark_thread_read",
    "last_read_watermark",
    "watermark_timestamp",
    "read_watermark",
    "read_receipt",
    "send_read_receipt",
    "update_read_receipt",
    "polarisdirectmarkthreadseen",
    "polarisdirectmarkthreadread",
    "igdmarkthreadread",
    "igdmarkthreadasread",
    "igdthreadreadstatemutation",
    "lsupdatereadreceipt"
  ];

  const AD_URL_PATTERNS = [
    "/api/v1/ads/",
    "/ad_impression",
    "/ads/pixel"
  ];

  function hasAny(haystack, needles) {
    for (let i = 0; i < needles.length; i++) {
      if (haystack.indexOf(needles[i]) !== -1) {
        return needles[i];
      }
    }
    return null;
  }

  /**
   * Extract a GraphQL fb_api_req_friendly_name from form-urlencoded or JSON bodies.
   */
  function extractFriendlyName(bodyStr, headers) {
    if (headers && typeof headers === "object") {
      const h = headers["x-fb-friendly-name"] || headers["X-FB-Friendly-Name"];
      if (h) return String(h);
    }
    if (!bodyStr) return "";
    const formMatch = bodyStr.match(/(?:^|&)fb_api_req_friendly_name=([^&]+)/i);
    if (formMatch) {
      try {
        return decodeURIComponent(formMatch[1].replace(/\+/g, " "));
      } catch (_) {
        return formMatch[1];
      }
    }
    const jsonMatch = bodyStr.match(/"fb_api_req_friendly_name"\s*:\s*"([^"]+)"/i);
    return jsonMatch ? jsonMatch[1] : "";
  }

  /**
   * Classify an outgoing HTTP request (fetch, XHR, sendBeacon).
   * Returns { category, reason } or null if allowed.
   */
  function classifyHttp(settings, url, bodyStr, friendlyName) {
    if (!settings || !settings.enabled) return null;

    const [u, query = ""] = String(url || "").toLowerCase().split("?", 2);
    const b = String(bodyStr || "").toLowerCase();
    const f = String(friendlyName || "").toLowerCase();
    // Free-form message text can contain the name of a receipt operation.
    // Only examine operation names and structured field names.
    const fields = [...b.matchAll(/"([a-z_]+)"\s*:|(?:^|&)([a-z_]+)=/g)].map(m => m[1] || m[2]);
    const bf = [f, extractFriendlyName(query), ...fields].join(" ");

    if (settings.ghostStory) {
      const uMatch = hasAny(u, STORY_URL_PATTERNS);
      if (uMatch) return { category: "ghostStory", reason: uMatch };

      const bMatch = hasAny(bf, STORY_BODY_PATTERNS);
      if (bMatch) return { category: "ghostStory", reason: friendlyName || bMatch };

      if (bf.indexOf("reelmediaid") !== -1 && bf.indexOf("seen") !== -1) {
        return { category: "ghostStory", reason: friendlyName || "reelMediaId+seen" };
      }
    }

    if (settings.ghostLive) {
      if (
        u.indexOf("/live/") !== -1 &&
        (u.indexOf("/heartbeat") !== -1 ||
          u.indexOf("/enter") !== -1 ||
          u.indexOf("/join") !== -1)
      ) {
        return { category: "ghostLive", reason: "live_presence" };
      }
    }

    if (settings.ghostDirect) {
      if (u.indexOf("/direct_v2/") !== -1 && u.indexOf("/seen") !== -1) {
        return { category: "ghostDirect", reason: "/direct_v2/.../seen" };
      }
      const uMatch = hasAny(u, DIRECT_HTTP_URL_PATTERNS);
      if (uMatch) return { category: "ghostDirect", reason: uMatch };

      const bMatch = hasAny(bf, DIRECT_HTTP_BODY_PATTERNS);
      if (bMatch) return { category: "ghostDirect", reason: friendlyName || bMatch };

      if (
        bf.indexOf("seen_state") !== -1 &&
        (bf.indexOf("thread") !== -1 ||
          bf.indexOf("direct") !== -1 ||
          bf.indexOf("igd") !== -1)
      ) {
        return { category: "ghostDirect", reason: friendlyName || "seen_state" };
      }
    }

    if (settings.hideAds) {
      const adMatch = hasAny(u, AD_URL_PATTERNS);
      if (adMatch) return { category: "hideAds", reason: adMatch };
    }

    return null;
  }

  const TRACKING_PARAMS = new Set([
    "igsh",
    "igshid",
    "ig_rid",
    "ig_mid",
    "fbclid",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
    "s"
  ]);

  const MEDIA_ROUTE_RE = /^\/(?:reel|reels|p|tv|stories)(?:\/|$)/i;
  const MEDIA_ALLOWED_PARAMS = new Set(["img_index"]);

  /**
   * Strip Instagram tracking query parameters from copied/shared URLs.
   * Instagram rotates tracking param names (igsh, igshid, jplx, ...), so on
   * media routes (/reel/, /p/, /stories/, /tv/) we keep only img_index.
   */
  function cleanInstagramUrl(text) {
    if (typeof text !== "string" || text.indexOf("instagram.com") === -1) return text;
    return text.replace(/https?:\/\/(?:www\.|m\.)?instagram\.com\/[^\s"'<>]+/gi, function (raw) {
      try {
        const u = new URL(raw);
        if (!u.search) return raw;
        const isMediaRoute = MEDIA_ROUTE_RE.test(u.pathname);
        let changed = false;
        const toDelete = [];
        u.searchParams.forEach(function (_v, k) {
          const lk = k.toLowerCase();
          if (isMediaRoute) {
            if (!MEDIA_ALLOWED_PARAMS.has(lk)) toDelete.push(k);
          } else if (TRACKING_PARAMS.has(lk) || lk.startsWith("utm_")) {
            toDelete.push(k);
          }
        });
        for (let i = 0; i < toDelete.length; i++) {
          u.searchParams.delete(toDelete[i]);
          changed = true;
        }
        return changed ? u.toString() : raw;
      } catch (_) {
        return raw;
      }
    });
  }

  const api = {
    DEFAULT_SETTINGS,
    extractFriendlyName,
    classifyHttp,
    cleanInstagramUrl
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.__InstaShadeRules = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
