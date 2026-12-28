<h2 align="center">
  <img src="icons/icon-128.png" width="80" alt="" /><br />
  imnothere
</h2>

<p align="center">
  <i>this isn't happening.</i><br />
  ghost mode, keyboard shortcuts and a quieter instagram web.
</p>

<p align="center">
  <img src="tests/ui/panel-dark.png" width="310" alt="imnothere settings for stories, direct messages, live video and the corner counter" />
</p>

open the reel a friend sent you. skip the next fifty.

press <kbd>I</kbd> on instagram, go to **extras** and turn on **focus mode**. individual reel links still work. the reels feed and explore take you to a screen with a shortcut back to your dms.

## install

download the source zip from **code → download zip** and extract it, or clone the repo. use the folder containing `manifest.json`. there's no build step.

### chrome & brave

1. open `chrome://extensions` in chrome or `brave://extensions` in brave.
2. turn on **developer mode**, click **load unpacked** and select the folder.
3. refresh your instagram tabs and press <kbd>I</kbd> to open settings.

keep the folder where it is. the extension stays installed across restarts. after updating the files, click **reload** on the extensions page and refresh instagram.

### firefox

1. open `about:debugging#/runtime/this-firefox` and click **load temporary add-on**.
2. select `manifest.json`, then refresh your instagram tabs.

firefox removes temporary add-ons on restart. the 0.1.0 beta is unsigned.

to keep imnothere installed across restarts in standard firefox, you'll need a [mozilla-signed `.xpi`](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/). once you have one, open `about:addons` → **extensions** → ⚙ → **install add-on from file** and select the signed file.

## keys

| key | what it does |
| --- | --- |
| `I` / `?` | open settings / [show shortcuts](tests/ui/mounted-dark-keys.png) |
| `Space` / `M` | play or pause / mute |
| `←` `→` / `↑` `↓` | seek five seconds or change stories / switch reels |
| `[` `]` / `−` `+` | speed / volume |
| `V` / `D` | toggle the seek bar / download visible media |
| `L` `C` `B` `S` `R` | like, comment, save, share, repost |
| `Esc` | dismiss the top panel or a supported side chat |

shortcuts pause while you type. **R can repost immediately.** switch off keyboard shortcuts in **controls** if you'd rather use instagram's buttons.

## what ghost mode does

it tries to block story views, dm read receipts and live join signals in this tab. the log counts requests it recognized. it can't tell you what instagram actually recorded. other devices can still send receipts.

the switch at the top controls ghost mode. downloads, link cleanup, story controls, profile photo zoom and feed filters have their own switches. some actions look for english labels and can break when instagram changes the page.

the manual **mark this chat read** action is available on full conversation pages. floating chats aren't supported for this action yet. [how imnothere handles your data](PRIVACY.md).

## code

- `src/` matches requests and indexes media already loaded by instagram.
- `content/` handles the page, keyboard and chat layouts.
- `shared/` draws the same settings panel in the toolbar popup and on instagram.
- `background/` hands downloads to the browser.

run `node --test tests/*.test.js` with a recent node version. see the [keyboard and layout checks](tests/keyboard-navigation.md) for manual testing. please leave private messages, account names and network logs out of bug reports.

the bundled fonts are [bricolage grotesque](fonts/bricolagegrotesque-OFL.txt), [silkscreen](fonts/silkscreen-OFL.txt) and [space mono](fonts/spacemono-OFL.txt).

unofficial. unaffiliated with instagram or meta. use only with media you have permission to save. instagram's [terms](https://help.instagram.com/581066165581870) apply and account restrictions are possible.
