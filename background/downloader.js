/**
 * imnothere — Cross-browser MV3 background downloader (Firefox event page + Chrome SW).
 * Streams Instagram CDN media directly to the browser's Downloads folder without CORS issues.
 */
(function () {
  "use strict";

  const ext = typeof browser !== "undefined" ? browser : chrome;

  function sanitizeFilename(name) {
    const base = String(name || "imnothere_media.mp4")
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/^\.+/, "")
      .trim();
    return base || "imnothere_media.mp4";
  }

  ext.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
    if (!msg || msg.type !== "DOWNLOAD_URL") return;

    const url = typeof msg.url === "string" ? msg.url.trim() : "";
    if (!/^https:\/\//i.test(url)) {
      sendResponse({ ok: false, error: "Invalid URL" });
      return false;
    }

    const filename = sanitizeFilename(msg.filename);

    try {
      const p = ext.downloads.download({
        url,
        filename,
        saveAs: false,
        conflictAction: "uniquify"
      });
      if (p && typeof p.then === "function") {
        p.then(
          function (id) { sendResponse({ ok: true, id, filename }); },
          function (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
        );
        return true;
      }
      ext.downloads.download(
        { url, filename, saveAs: false, conflictAction: "uniquify" },
        function (id) {
          if (ext.runtime.lastError) {
            sendResponse({ ok: false, error: ext.runtime.lastError.message });
          } else {
            sendResponse({ ok: true, id, filename });
          }
        }
      );
      return true;
    } catch (err) {
      sendResponse({ ok: false, error: String(err && err.message || err) });
      return false;
    }
  });
})();
