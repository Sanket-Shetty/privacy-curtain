# Privacy Curtain

A Chrome extension that hides sensitive details on web pages while your screen is being shared or recorded. When the curtain is down, email addresses, phone numbers, card numbers, keys and secret form fields are blurred in place on every tab. When it lifts, every page is exactly as it was.

Everything runs on your computer. Nothing is sent anywhere and no AI is involved.

## Install

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Press **Load unpacked** and choose this folder (the one with `manifest.json` in it).
4. Pin Privacy Curtain to the toolbar (puzzle icon, then the pin).

There is no setup. The settings page opens once after installing, to show how it works. Tabs that were already open are covered too, though a share that was already running in one of them is only noticed after that tab is reloaded.

## How the curtain drops

**By itself, for meetings in Chrome.** When you share your screen from Google Meet, Teams, Zoom or any other site in a Chrome tab, the curtain drops on every tab the moment the share starts and lifts when it stops.

**With one press, for desktop apps.** Chrome cannot see the Zoom desktop app, Loom, OBS or QuickTime. Before sharing from those, click the toolbar icon and press **Drop the curtain**, or press `Alt+Shift+P` (`Option+Shift+P` on a Mac) from any tab. A curtain dropped by hand stays down until you lift it, or until Chrome restarts.

The toolbar icon shows **ON** on every tab that is covered.

## What gets hidden

| Kind | What it covers |
| --- | --- |
| Email addresses | Any address in the page's text |
| Phone numbers | Local and international formats, 10 digits and up |
| Card and bank account numbers | Card numbers with a valid check digit, IBANs, and numbers labelled as an account or routing number |
| API keys and tokens | Keys from common services (Stripe, GitHub, AWS, Google, Slack, OpenAI, Anthropic and others), sign-in tokens, long random strings, and values labelled as a password, secret or token |
| Password and other secret form fields | Password, card and one-time-code boxes, and any text box with something sensitive typed in it |
| Money amounts | Off to begin with. Turn it on to hide balances and totals |

You can also add:

- **Your own words**, such as a client or project name. They are hidden wherever they appear.
- **An area of a page.** Open the popup, press **Hide an area on this page**, then click the part to hide. It is blurred on that site from then on, whenever the curtain is down.
- **Sites that are always hidden**, such as an inbox or a bank. They stay covered whenever they are open, shared or not.

## Looking at a hidden item

Hold `Alt` (`Option` on a Mac) and click a hidden item to show just that one. Do the same again to hide it. Hovering and plain clicks never reveal anything, so nothing is shown by accident mid-share.

## Limits

- It covers web pages in Chrome only: not other apps, the desktop, notifications, or Chrome's own pages such as Settings and the Web Store.
- It cannot read text drawn as a picture. That includes images, PDFs opened in Chrome, and the writing area of Google Docs and Sheets. Pick the area to blur it instead.
- Tab titles and the address bar are not covered.
- A detail split across differently styled pieces of text (half of an email address in bold, say) is not recognised.
- It recognises details by their shape, so it can miss an unusual format and can hide something harmless that looks like a phone number. Add missed details to your own words.
- Pages opened from your disk (`file://`) are covered only if you turn on **Allow access to file URLs** for the extension in `chrome://extensions`.

## Trying it

`tests/curtain-sample.html` is a made-up customer record with every kind of detail on it, and a **Start a share** button. Serve the `tests` folder from a local web server, open the page, and start a share to watch the curtain drop:

```bash
python3 -m http.server 8000 --directory tests
```

Then open `http://localhost:8000/curtain-sample.html`.

The tests for the detection rules need Node and nothing else (checked on Node 22). Run them from this folder:

```bash
node --test
```

## Files

```
manifest.json      extension definition
background.js      keeps the shared "is the curtain down?" state, the shortcut and the badge
share-watch.js     runs in each page and notices a screen share starting or stopping
content.js         hides and uncovers things on each page; the area picker; peeking
content.css        how hidden text, fields and areas look
popup.html/.js     the popup behind the toolbar icon
options.html/.js   the settings page
ui.css             styles for both
icons/             the toolbar and store icons
lib/detect.js      the rules for what counts as sensitive
lib/state.js       settings, and the rules for when the curtain is down
tests/             tests for the two lib files, and the sample page
docs/design.md     what it is for and why it is built this way
```
