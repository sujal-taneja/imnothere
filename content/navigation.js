// Only act on a visible, identifiable dismiss control. Never remove Instagram
// nodes or navigate back to simulate closing a chat.
(function () {
  "use strict";

  const editor = 'textarea, input, [contenteditable="true"], [role="textbox"]';
  const surface = 'aside, [role="dialog"], [role="complementary"], [role="region"]';
  const namedClose = /^(close|minimi[sz]e|collapse) (chat|conversation|messages?|direct messages?|comments?)( (window|panel|tab|thread))?$/i;
  const genericClose = /^(close|minimi[sz]e|collapse)$/i;

  function visible(el) {
    if (!el || !el.getClientRects().length || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
      rect.top < innerHeight && rect.left < innerWidth && getComputedStyle(el).visibility === "visible";
  }

  function label(el) {
    return (el.getAttribute("aria-label") || el.getAttribute("title") ||
      el.querySelector("svg title, title")?.textContent || "").trim();
  }

  // A plain “Close” is also used on posts, ads and attachment previews.
  // Accept it only in a matching side panel, near the panel header.
  function sidePanel(button, explicit) {
    for (let node = button.parentElement; node && node !== document.body; node = node.parentElement) {
      const region = node.matches(surface);
      const rect = node.getBoundingClientRect();
      if (rect.height < 100 || rect.width < 150) continue;
      if (!region && getComputedStyle(node).position !== "fixed" && !explicit) continue;
      const named = /\b(chat|messages|conversation|comments)\b/i.test(label(node));
      const composer = node.querySelector(editor);
      const chat = composer && /message|comment|reply/i.test([
        label(composer), composer.getAttribute("placeholder"), composer.getAttribute("aria-placeholder")
      ].join(" "));
      const header = button.getBoundingClientRect().top - rect.top < 96;
      if (explicit && (region || composer)) return node;
      const compact = rect.width <= 560 && !node.querySelector("article");
      if (header && (named || (compact && (chat || node.querySelector('a[href^="/direct/t/"]'))))) return node;
      if (region) break;
    }
    return explicit ? button.parentElement : null;
  }

  function dismissSidePanel(event) {
    const active = document.activeElement;
    if (event.isComposing || event.repeat || active?.closest('[aria-expanded="true"], [role="combobox"]')) return false;
    if ([...document.querySelectorAll('[role="menu"], [role="listbox"], [role="alertdialog"]')].some(visible)) return false;
    const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"]')].filter(visible);
    const root = dialogs.filter(el => el.matches('dialog, [aria-modal="true"]')).pop()
      || dialogs.find(el => el.contains(active)) || dialogs.pop() || document;
    const editing = active?.closest(editor);
    const candidates = [];
    const seen = new Set();
    for (const icon of root.querySelectorAll('button, [role="button"], svg[aria-label], svg[title], svg:has(title)')) {
      const name = label(icon);
      const explicit = namedClose.test(name);
      if (!explicit && !genericClose.test(name)) continue;
      const button = icon.closest('button, [role="button"]') || icon.parentElement;
      if (!button || typeof button.click !== "function") continue;
      if (seen.has(button) || !visible(button) || button.matches(':disabled, [aria-disabled="true"]')) continue;
      seen.add(button);
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (!hit || !button.contains(hit)) continue;
      const panel = sidePanel(button, explicit);
      if (!panel || (editing && !panel.contains(editing))) continue;
      const focused = panel.contains(active);
      candidates.push({ button, score: Number(focused) * 4 + Number(explicit) * 2 + Number(/^close/i.test(name)) });
    }
    const choice = candidates.reverse().sort((a, b) => b.score - a.score)[0];
    if (!choice) return false;
    // A first Escape in a populated composer leaves the draft untouched.
    if (editing && (editing.value || editing.textContent || "").trim()) {
      choice.button.focus({ preventScroll: true });
      if (editing.contains(document.activeElement)) active.blur();
    } else {
      choice.button.click();
    }
    return true;
  }

  function overlay() {
    for (const name of ["instashade-lightbox", "instashade-focus-shield"]) {
      const el = document.getElementsByClassName(name)[0];
      if (el && el.getClientRects().length) return el;
    }
    return null;
  }

  function handle(event, shortcutsEnabled) {
    const layer = overlay();
    if (!layer) return event.key === "Escape" && shortcutsEnabled && dismissSidePanel(event);
    if (event.key === "Escape") {
      const close = layer.querySelector("[data-inh-close]");
      if (!event.repeat) close?.click();
      return true;
    }
    const forward = ["ArrowRight", "ArrowDown", "Tab"].includes(event.key);
    if (!forward && !["ArrowLeft", "ArrowUp"].includes(event.key)) return false;
    const items = [...layer.querySelectorAll('a[href], button:enabled, [tabindex="0"]')].filter(visible);
    if (!items.length) return false;
    const index = items.indexOf(document.activeElement);
    const step = forward && !event.shiftKey ? 1 : -1;
    items[index < 0 ? 0 : (index + step + items.length) % items.length].focus();
    return true;
  }

  function ownsKeys() {
    return !!(document.getElementById("instashade-quick-panel-host") ||
      document.getElementsByClassName("instashade-cs-backdrop").length || overlay());
  }

  globalThis.__imnothereNavigation = { handle, ownsKeys };
})();
