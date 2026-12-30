# Privacy Curtain: design

Approved by the user on 2026-12-30 ("Build it as designed").

## Intent

A Chrome extension that covers sensitive details on web pages while the screen is being shared or recorded, so nobody has to remember to tidy up before a call or a demo. It is meant for other people to install, so it works with no setup.

## Goals

- The curtain drops by itself on every tab when a share starts from a web page in Chrome (Google Meet, Teams, Zoom in the browser), and lifts when the share stops.
- One press (keyboard shortcut or toolbar icon) drops or lifts it for desktop apps, which Chrome cannot see.
- Hidden in place: email addresses, phone numbers, card and bank account numbers, API keys and tokens, password and other secret form fields. Money amounts are optional and off by default.
- The user can add words to always hide, pick an area of a page to hide on that site, and list sites that stay hidden even when not sharing.
- A deliberate action reveals a single hidden item. Hovering never reveals anything.

## Non-goals

- Covering anything outside Chrome web pages (other apps, the desktop, Chrome's own pages).
- Reading text that a page draws as a picture (images, canvas apps such as Google Docs).
- Any AI or network use. Everything runs on the device.

## Anti-goals

- A reveal that can happen by accident in front of an audience.
- Breaking the pages it runs on.

## Constraint

Chrome only tells an extension about a share that starts from a web page. The Zoom desktop app, Loom, OBS and QuickTime are invisible to it. This is why the switch exists.

## Approaches

1. **Automatic for browser meetings plus a one-press switch** (picked). Literal "automatic" where Chrome allows it, and a fast manual path for everything else.
2. **Switch and always-hidden sites as the main thing.** Simpler, but gives up the automatic drop the request asked for.
3. **Always on while a meeting tab is open.** Guesses from open tabs instead of the share itself, so it hides too much and still misses desktop apps.

## Builder's calls (not decided by the user)

- A project and repository of its own. Plain JavaScript, no build step, tests under `tests/`.
- Share detection wraps the page's screen-share request, in every frame.
- Text is hidden without changing the page's structure (CSS Custom Highlight API), so pages built with React and similar keep working. Fields and picked areas are blurred.
- Peeking is Alt-click (Option-click on a Mac), not a plain click. A plain click would reveal things by accident when clicking through a page mid-share, and would swallow that click.
- The switch state resets when Chrome restarts.
