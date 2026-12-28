// Both the toolbar popup and the in-page shadow root mount this view.
// Only static extension-owned markup goes into the template.
(function () {
  "use strict";

  const groups = {
    ghost: [
      ["ghostStory", "Stories", "Stay off the viewer list"],
      ["ghostDirect", "Direct messages", "Read without sending “Seen”"],
      ["ghostLive", "Live video", "Hide when you join a live stream"],
      ["showCornerBadge", "Corner counter", "Show the blocked count on Instagram"]
    ],
    controls: [
      ["mediaControls", "Keyboard shortcuts", "Play, like, save and skip from the keyboard"],
      ["showSeekBar", "Seek bar on hover", "Or press <kbd>V</kbd> on a video"],
      ["downloads", "Downloads", "Press <kbd>D</kbd> to save a photo or video"],
      ["noStoryAutoAdvance", "Hold stories", "Stay on each story until you press <kbd>→</kbd>"]
    ],
    extras: [
      ["hideAds", "Hide ads", "Filter out sponsored and suggested posts"],
      ["focusMode", "Focus mode", "Hide Reels and Explore"],
      ["profilePicZoom", "Profile photo zoom", "<kbd>Alt</kbd> + click a profile photo"],
      ["cleanLinks", "Clean links", "Remove tracking from copied links"]
    ]
  };

  const categories = { ghostStory: "Story", ghostDirect: "DM", ghostLive: "Live", hideAds: "Ad" };
  const tabs = [...Object.keys(groups), "log"];
  const switchFor = key => `
    <span class="switch">
      <input type="checkbox" role="switch" id="opt-${key}" data-key="${key}"
        ${key === "enabled" ? 'aria-label="Ghost mode"' : ""}>
      <span class="slider"></span>
    </span>`;

  function mount(root, actions) {
    const panel = document.createElement("div");
    panel.hidden = true;
    panel.className = "inh-panel";
    panel.innerHTML = `
      <header>
        <span class="brand-mark"></span>
        <div class="brand-copy">
          <h1>imnothere</h1>
          <div class="subtitle" role="status"></div>
        </div>
        <label class="master" title="Ghost mode">${switchFor("enabled")}</label>
      </header>
      <button class="context" hidden></button>
      <nav role="tablist" aria-label="imnothere sections">
        ${tabs.map(tab => `<button id="tab-${tab}" role="tab" aria-controls="view-${tab}" data-tab="${tab}">${tab}${tab === "log" ? '<span class="count" hidden></span>' : ""}</button>`).join("")}
      </nav>
      <main>
        ${Object.entries(groups).map(([tab, rows]) => `
          <section role="tabpanel" aria-labelledby="tab-${tab}" id="view-${tab}">
            ${rows.map(([key, title, hint]) => `
              <label class="row">
                <span class="copy"><span class="title">${title}</span><span class="hint">${hint}</span></span>
                ${switchFor(key)}
              </label>`).join("")}
          </section>`).join("")}
        <section role="tabpanel" id="view-log" aria-labelledby="tab-log">
          <div class="log-top"><span class="summary"></span><button class="clear">clear</button></div>
          <div class="breakdown"></div>
          <div class="log-list" tabindex="0" aria-label="Blocked activity"></div>
        </section>
      </main>
      <footer>
        <button class="shortcuts"><kbd>?</kbd> shortcuts</button>
        ${actions.close ? '<button class="close"><kbd>I</kbd> close panel</button>' : '<span><kbd>I</kbd> open on page</span>'}
      </footer>
      <footer class="offline" hidden>
        <span></span>
        <button class="open-instagram">Open Instagram ↗</button>
      </footer>`;
    root.appendChild(panel);
    const get = selector => panel.querySelector(selector);
    get(".brand-mark").append(globalThis.__imnothereMark(48));
    const inputs = panel.querySelectorAll("input");
    const buttons = [...panel.querySelectorAll('[role="tab"]')];
    const context = get(".context");
    const list = get(".log-list");
    const count = get(".count");
    let currentAction;
    let timer;

    function select(tab) {
      if (!tabs.includes(tab)) tab = "ghost";
      for (const button of buttons) {
        const selected = button.dataset.tab === tab;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
        get("#view-" + button.dataset.tab).hidden = !selected;
      }
      actions.select(tab);
    }

    for (const button of buttons) {
      button.onclick = () => select(button.dataset.tab);
    }
    function destroy() {
      clearTimeout(timer);
    }
    for (const input of inputs) {
      input.onchange = () => actions.save({ [input.dataset.key]: input.checked });
    }
    // The tab strip uses horizontal arrows. Vertical arrows move through
    // visible actions, skipping inactive sections and disabled switches.
    panel.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = event.target;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" ||
          (buttons.includes(target) && ["Home", "End"].includes(event.key))) {
        const i = buttons.findIndex(button => button.tabIndex === 0);
        const positions = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 };
        event.preventDefault();
        const next = buttons[(positions[event.key] + tabs.length) % tabs.length];
        next.click();
        next.focus();
        return;
      }
      if (event.key === "Enter" && target.matches("input")) {
        event.preventDefault();
        if (!event.repeat) target.click();
        return;
      }
      const vertical = event.key === "ArrowDown" || event.key === "ArrowUp";
      const cycle = event.key === "Tab" && actions.close;
      if ((!vertical && !cycle) || (vertical && target === list)) return;
      const controls = [...panel.querySelectorAll("input:enabled, button:enabled, [tabindex='0']")]
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const index = controls.indexOf(target);
      if (index < 0) return;
      const step = event.key === "ArrowUp" || (cycle && event.shiftKey) ? -1 : 1;
      event.preventDefault();
      controls[(index + step + controls.length) % controls.length].focus();
    });
    get(".open-instagram").onclick = actions.openInstagram || null;
    get(".clear").onclick = actions.clear;
    get(".shortcuts").onclick = actions.shortcuts;
    if (actions.close) get(".close").onclick = actions.close;
    context.onclick = () => actions.mark(currentAction);
    select(actions.initialTab);

    function feedback(action, result) {
      if (action !== currentAction) return;
      clearTimeout(timer);
      context.textContent = !result ? "Couldn’t reach this tab" : result.replayed > 0
        ? "Receipt requested"
        : "No matching receipt in this tab";
      timer = setTimeout(() => { context.textContent = context.dataset.label; }, 2400);
    }

    function render(settings, state, path) {
      panel.hidden = false;
      for (const input of inputs) {
        const key = input.dataset.key;
        input.checked = !!settings[key];
        input.disabled = !settings.enabled && key.startsWith("ghost");
      }
      panel.classList.toggle("paused", !settings.enabled);
      get(".subtitle").textContent = !state
        ? (path ? "Instagram disconnected" : "Not on Instagram")
        : (settings.enabled ? "ghost mode on" : "ghost mode paused");
      get("footer").hidden = !state;
      get(".offline").hidden = !!state;
      get(".offline span").textContent = path ? "Refresh Instagram to reconnect." : "Edit settings anytime";
      get(".open-instagram").hidden = !!path;
      const story = settings.ghostStory && /^\/stories\/[^/]+\/\d+\/?$/.test(path);
      const chat = settings.ghostDirect && /^\/direct\/t\/[\w-]+\/?$/.test(path);
      const action = state && settings.enabled && (story || chat)
        ? (story ? "MARK_STORY_SEEN" : "MARK_READ") : null;
      if (currentAction !== action) {
        currentAction = action;
        clearTimeout(timer);
        context.hidden = !action;
        context.dataset.label = story ? "Mark this story seen" : "Mark this chat read";
        context.textContent = context.dataset.label;
      }
      get(".shortcuts").disabled = !state;
      const total = state?.total || 0;
      count.hidden = !total;
      count.textContent = total > 99 ? "99+" : String(total);
      get(".summary").textContent = total + " blocked in this tab";
      get(".log-top").hidden = !state;
      get(".clear").disabled = !total;
      get(".breakdown").textContent = Object.entries(categories)
        .filter(([key]) => state?.byCategory?.[key] > 0)
        .map(([key, label]) => label + " × " + state.byCategory[key]).join("   ");
      const entries = state?.log || [];
      const rows = entries.slice(0, 20).map(entry => {
        const row = document.createElement("div");
        row.className = "log-item";
        const tag = document.createElement("strong");
        tag.textContent = categories[entry.category] || entry.category;
        const reason = document.createElement("span");
        reason.textContent = entry.transport + " · " + entry.reason;
        reason.title = reason.textContent;
        const time = document.createElement("time");
        time.textContent = new Date(entry.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        row.append(tag, reason, time);
        return row;
      });
      if (!rows.length) {
        const empty = document.createElement("p");
        empty.textContent = state ? "No blocks in this tab yet." : path
          ? "Refresh Instagram to connect this tab." : "Open Instagram to see activity here.";
        rows.push(empty);
      }
      list.tabIndex = entries.length ? 0 : -1;
      list.replaceChildren(...rows);
    }

    return { render, feedback, destroy, focus: () => get('[aria-selected="true"]').focus() };
  }

  globalThis.__imnotherePanel = mount;
})();
