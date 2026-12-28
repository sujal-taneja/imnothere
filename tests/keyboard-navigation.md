# imnothere keyboard and layout checks

## Verified with Firefox and local test pages

- [x] Press I to open the panel and ? to see the [shortcut sheet](ui/mounted-dark-keys.png). Check that typing both characters in an input leaves the input alone.
- [x] In the [panel](ui/panel-dark.png), change tabs with Left and Right. Use Down to reach a switch and Enter or Space to change it.
- [x] Toggle the corner counter, reload the test page and use the counter to open and close the panel.
- [x] Open settings over a simulated side chat. Press Escape once to close settings and again to close the chat. Check that an unrelated Close button stays untouched.
- [x] Type a draft in a simulated chat. The first Escape moves focus out of the editor and leaves its text intact.
- [x] Verify [Focus mode](ui/focus-dark.png) against blue page link styles in both themes. Move between Open DMs, Home and Pause Focus Mode with Tab or the arrow keys.
- [x] Compare the seek bar margins at video widths of 180, 500.5 and 650 CSS pixels. The left and right gaps should match.
- [x] With simulated browser tabs, check the [off-site popup](ui/offline-light.png), switching to an existing tab, opening a fresh tab and the disconnected state.
- [x] Run `node --test tests/*.test.js` from the extension folder.

## Live Instagram checks

- [ ] Verify Escape with the side chat and comments layouts on a signed-in account. The extension looks for visible controls with English labels. An unrecognized panel keeps Instagram’s normal behavior.
- [ ] Check that the seek bar stays centered on a reel with captions at your usual zoom.
- [ ] Check that the manual mark-read button only appears on full conversation pages and stays hidden on feed pages with a floating chat.
