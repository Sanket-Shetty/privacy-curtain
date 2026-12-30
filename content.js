// Privacy Curtain: hides sensitive things on the page while the curtain is down.
// Runs in every page and every frame, after lib/detect.js and lib/state.js.
//
// Text is hidden by registering ranges with the CSS Custom Highlight API (see content.css),
// so the page's own elements are never wrapped or moved. Fields and picked areas get a
// data-pc-hide attribute, which content.css blurs. Lifting the curtain undoes all of it.

(() => {
  'use strict';

  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.runtime) return;

  // A newer copy of this script (after an update or a reload) takes over from the old one.
  try {
    globalThis.__privacyCurtainTeardown?.();
  } catch {
    // The old copy is already gone.
  }

  const Detect = globalThis.PrivacyCurtainDetect;
  const S = globalThis.PrivacyCurtainState;
  if (!Detect || !S) return;

  const CAN_HIGHLIGHT = typeof Highlight === 'function' && typeof CSS !== 'undefined' && !!CSS.highlights;
  const HIGHLIGHT_NAMES = { blur: 'privacy-curtain-blur', bar: 'privacy-curtain-bar' };
  // The rules of content.css again, for shadow roots, which a page-level stylesheet cannot reach.
  const SHADOW_CSS = `
    ::highlight(privacy-curtain-blur) { color: transparent; -webkit-text-fill-color: transparent; -webkit-text-stroke-color: transparent; text-shadow: 0 0 0.42em rgb(118, 126, 134), 0 0 0.42em rgb(118, 126, 134); }
    ::highlight(privacy-curtain-bar) { color: transparent; -webkit-text-fill-color: transparent; -webkit-text-stroke-color: transparent; background-color: #24343b; }
    [data-pc-hide]:not([data-pc-peek]) { filter: blur(9px) !important; }
    [data-pc-text]::selection { color: transparent !important; -webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; }`;
  const SKIP = new Set(['script', 'style', 'noscript', 'textarea', 'head', 'title', 'template']);
  const UI_MARK = 'data-privacy-curtain-ui';
  const MAX_AREAS_PER_SITE = 30;

  const isTop = window.top === window;
  const ownHost = location.hostname;
  const topHost = isTop ? ownHost : hostOfOrigin(location.ancestorOrigins?.[location.ancestorOrigins.length - 1]) || ownHost;

  let alive = true;
  let settings = S.withDefaults();
  let state = S.cleanState();
  let down = false;
  let signature = '';
  let reported = null;
  let shareLive = false;

  let highlight = null;
  const entries = new Map(); // text node -> [{ range, peeked }]
  const marked = new Set(); // elements carrying data-pc-hide
  const textHolders = new Set(); // elements carrying data-pc-text (they contain hidden text)
  const observers = new Map(); // document or shadow root -> MutationObserver
  const shadowStyles = [];
  const queue = new Set();
  let workTimer = 0;
  let sweepTimer = 0;
  let areasDirty = false;
  let pick = null;

  const listeners = [];
  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }

  function hostOfOrigin(origin) {
    try {
      return new URL(origin).hostname;
    } catch {
      return '';
    }
  }

  /** Message the background worker. If the extension was removed or reloaded, clean up and stop. */
  function send(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      teardown();
    }
  }

  function detectOptions() {
    return { kinds: settings.kinds, words: settings.words };
  }

  function ownAreas() {
    return settings.areas[ownHost] || [];
  }

  // ---------- deciding ----------

  function refresh() {
    if (!alive) return;
    const want = S.isDown(state, settings) || S.siteMatches(topHost, settings.sites);
    const nextSignature = JSON.stringify([settings.kinds, settings.words, settings.look, ownAreas()]);
    if (want && (!down || nextSignature !== signature)) {
      if (down) lift();
      signature = nextSignature;
      drop();
    } else if (!want && down) {
      lift();
    }
    if (isTop && reported !== down && (down || reported !== null)) {
      reported = down;
      send({ type: 'pc-covered', covered: down });
    }
  }

  function drop() {
    down = true;
    if (CAN_HIGHLIGHT) {
      highlight = new Highlight();
      highlight.priority = 1000000;
      CSS.highlights.set(HIGHLIGHT_NAMES[settings.look], highlight);
    }
    watch(document);
    queue.add(document);
    areasDirty = true;
    work(40);
    sweepTimer = setInterval(sweep, 5000);
  }

  function lift() {
    down = false;
    clearInterval(sweepTimer);
    clearTimeout(workTimer);
    workTimer = 0;
    queue.clear();
    for (const observer of observers.values()) observer.disconnect();
    observers.clear();
    if (CAN_HIGHLIGHT) for (const name of Object.values(HIGHLIGHT_NAMES)) CSS.highlights.delete(name);
    highlight = null;
    entries.clear();
    for (const el of marked) {
      el.removeAttribute('data-pc-hide');
      el.removeAttribute('data-pc-peek');
    }
    marked.clear();
    for (const el of textHolders) el.removeAttribute('data-pc-text');
    textHolders.clear();
    for (const style of shadowStyles.splice(0)) style.remove();
  }

  // ---------- scanning ----------

  function watch(root) {
    if (observers.has(root)) return;
    const observer = new MutationObserver(onMutations);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    observers.set(root, observer);
  }

  // Mutation callbacks run before the next paint, so new content is hidden before it is seen.
  function onMutations(records) {
    for (const record of records) {
      if (record.type === 'characterData') queue.add(record.target);
      else for (const node of record.addedNodes) queue.add(node);
    }
    areasDirty = true;
    work(10);
  }

  function work(budgetMs) {
    if (!down) return;
    const deadline = performance.now() + budgetMs;
    for (const node of queue) {
      queue.delete(node);
      scanSubtree(node);
      if (performance.now() > deadline) break;
    }
    if (queue.size) {
      if (!workTimer) {
        workTimer = setTimeout(() => {
          workTimer = 0;
          work(16);
        }, 0);
      }
    } else if (areasDirty) {
      areasDirty = false;
      applyAreas();
    }
  }

  function shadowRootOf(el) {
    try {
      return chrome.dom?.openOrClosedShadowRoot ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot;
    } catch {
      return el.shadowRoot;
    }
  }

  function adoptShadowRoot(root) {
    const style = document.createElement('style');
    style.setAttribute(UI_MARK, '');
    style.textContent = SHADOW_CSS;
    root.append(style);
    shadowStyles.push(style);
    watch(root);
    scanSubtree(root);
  }

  function visitElement(el) {
    const root = shadowRootOf(el);
    if (root && !observers.has(root)) adoptShadowRoot(root);
    if (el.localName === 'input' || el.localName === 'textarea') checkField(el);
  }

  function skipped(el) {
    return SKIP.has(el.localName) || el.hasAttribute(UI_MARK);
  }

  function scanSubtree(node) {
    if (!node.isConnected) return;
    const type = node.nodeType;
    if (type === Node.TEXT_NODE) {
      scanText(node);
      return;
    }
    if (type === Node.ELEMENT_NODE) {
      if (skipped(node) || node.closest?.(`[${UI_MARK}]`)) return;
      visitElement(node);
    } else if (type !== Node.DOCUMENT_NODE && type !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && skipped(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let current;
    while ((current = walker.nextNode())) {
      if (current.nodeType === Node.TEXT_NODE) scanText(current);
      else visitElement(current);
    }
  }

  function forget(node) {
    const list = entries.get(node);
    if (!list) return;
    for (const entry of list) highlight?.delete(entry.range);
    entries.delete(node);
  }

  function scanText(node) {
    if (!highlight) return;
    forget(node);
    const parent = node.parentElement;
    if (parent && skipped(parent)) return;
    const text = node.data;
    if (text.length < 2) return;
    const found = Detect.findSensitive(text, detectOptions());
    if (!found.length) return;
    if (parent) {
      if (!textHolders.has(parent)) {
        parent.setAttribute('data-pc-text', '');
        textHolders.add(parent);
      }
      const clipped = clippedTextElement(parent);
      if (clipped) mark(clipped, 'styled');
    }
    const list = found.map(({ start, end }) => {
      const range = new Range();
      range.setStart(node, start);
      range.setEnd(node, end);
      highlight.add(range);
      return { range, peeked: false };
    });
    entries.set(node, list);
  }

  // Text painted with a picture or gradient (background-clip: text) stays readable under a
  // highlight, because the letters are drawn by the background. Blur that element instead.
  function clippedTextElement(el) {
    for (let node = el, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
      const style = getComputedStyle(node);
      if (style.webkitBackgroundClip === 'text' || style.backgroundClip === 'text') return node;
    }
    return null;
  }

  function mark(el, kind) {
    if (marked.has(el)) return;
    el.setAttribute('data-pc-hide', kind);
    marked.add(el);
  }

  function unmark(el) {
    el.removeAttribute('data-pc-hide');
    el.removeAttribute('data-pc-peek');
    marked.delete(el);
  }

  function checkField(el) {
    if (!settings.kinds.field) return;
    if (!Detect.isTextField(el.localName, el.type)) return;
    const value = el.value || '';
    const secret =
      Detect.fieldLooksSecret({
        tag: el.localName,
        type: el.type,
        autocomplete: el.getAttribute('autocomplete'),
        name: el.getAttribute('name'),
        id: el.id,
      }) ||
      (value.length <= 5000 && Detect.findSensitive(value, detectOptions()).length > 0);
    if (secret) mark(el, 'field');
    else if (el.getAttribute('data-pc-hide') === 'field') unmark(el);
  }

  function applyAreas() {
    for (const area of ownAreas()) {
      try {
        for (const el of document.querySelectorAll(area.selector)) mark(el, 'area');
      } catch {
        // A saved selector this page cannot parse: skip it.
      }
    }
  }

  function sweep() {
    if (!chrome.runtime?.id) {
      teardown();
      return;
    }
    for (const node of entries.keys()) if (!node.isConnected) forget(node);
    for (const el of marked) if (!el.isConnected) marked.delete(el);
    for (const el of textHolders) if (!el.isConnected) textHolders.delete(el);
    // Put the highlight back if the page cleared the registry.
    if (highlight && CSS.highlights.get(HIGHLIGHT_NAMES[settings.look]) !== highlight) {
      CSS.highlights.set(HIGHLIGHT_NAMES[settings.look], highlight);
    }
  }

  function hiddenCount() {
    let count = 0;
    for (const list of entries.values()) for (const entry of list) if (!entry.peeked) count += 1;
    for (const el of marked) if (!el.hasAttribute('data-pc-peek')) count += 1;
    return count;
  }

  // ---------- peeking ----------

  function swallow(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function entryAt(x, y) {
    for (const list of entries.values()) {
      for (const entry of list) {
        for (const rect of entry.range.getClientRects()) {
          if (x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return entry;
        }
      }
    }
    return null;
  }

  // Alt-click (Option-click) shows one hidden item; the same again hides it.
  function onClick(event) {
    if (!down || pick || !event.altKey || event.button !== 0) return;
    const el = event.composedPath().find((n) => n.nodeType === Node.ELEMENT_NODE && n.hasAttribute('data-pc-hide'));
    if (el) {
      el.toggleAttribute('data-pc-peek');
      swallow(event);
      return;
    }
    const entry = entryAt(event.clientX, event.clientY);
    if (!entry || !highlight) return;
    entry.peeked = !entry.peeked;
    if (entry.peeked) highlight.delete(entry.range);
    else highlight.add(entry.range);
    swallow(event);
  }

  function onInput(event) {
    if (!down) return;
    const el = event.composedPath()[0];
    if (el && (el.localName === 'input' || el.localName === 'textarea')) checkField(el);
  }

  // ---------- picking an area to hide ----------

  /** A CSS selector that finds this element again on a later visit. */
  function selectorFor(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === Node.ELEMENT_NODE && node !== document.documentElement && node !== document.body && parts.length < 6) {
      // IDs and classes with digits in them are usually generated and change between visits.
      if (node.id && /^[A-Za-z][A-Za-z_-]*$/.test(node.id) && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        return parts.join(' > ');
      }
      let part = node.localName;
      const classes = [...node.classList].filter((c) => /^[A-Za-z][A-Za-z_-]*$/.test(c) && c.length <= 30).slice(0, 2);
      part += classes.map((c) => `.${CSS.escape(c)}`).join('');
      const parent = node.parentElement;
      if (parent) {
        const sameTag = [...parent.children].filter((c) => c.localName === node.localName);
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function startPick() {
    if (pick || !isTop) return;
    const host = document.createElement('div');
    host.setAttribute(UI_MARK, '');
    host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        .box { position: fixed; display: none; box-sizing: border-box; border: 2px solid #2c7d86; border-radius: 4px;
               background: repeating-linear-gradient(90deg, rgba(44,125,134,.30) 0 7px, rgba(44,125,134,.16) 7px 14px); }
        .bar { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); max-width: min(520px, calc(100vw - 32px));
               padding: 11px 16px; border-radius: 6px; background: #12262b; color: #f4f8f7; border-top: 3px solid #2c7d86;
               font: 500 14px/1.4 "Avenir Next", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
               box-shadow: 0 10px 30px rgba(18,38,43,.35); }
        b { font-weight: 700; }
      </style>
      <div class="box"></div>
      <div class="bar" role="status"></div>`;
    const box = shadow.querySelector('.box');
    const bar = shadow.querySelector('.bar');
    bar.textContent = `Click what you want hidden on ${ownHost || 'this page'}. Press Esc to cancel.`;
    document.documentElement.append(host);

    const say = (text) => {
      bar.textContent = text;
    };
    const targetOf = (event) => (event.target instanceof Element && event.target !== host ? event.target : null);

    const onMove = (event) => {
      const el = targetOf(event);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      box.style.cssText = `display: block; left: ${rect.left}px; top: ${rect.top}px; width: ${rect.width}px; height: ${rect.height}px;`;
    };
    const onPick = (event) => {
      swallow(event);
      const el = targetOf(event);
      if (!el) return;
      if (el === document.documentElement || el === document.body) {
        say('That is the whole page. Click something smaller, or press Esc to cancel.');
        return;
      }
      const selector = selectorFor(el);
      if (!selector) return;
      saveArea(selector).then((result) => {
        if (result === 'full') say(`This site already has ${MAX_AREAS_PER_SITE} hidden areas. Remove some in Settings first.`);
        else say(`Saved. This area stays hidden on ${ownHost || 'this page'} whenever the curtain is down.`);
        box.style.display = 'none';
        stopPickSoon();
      });
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      swallow(event);
      stopPick();
    };

    const off = [];
    const on = (type, handler) => {
      window.addEventListener(type, handler, true);
      off.push(() => window.removeEventListener(type, handler, true));
    };
    on('mousemove', onMove);
    on('click', onPick);
    on('keydown', onKey);
    // Keep the page from reacting to the press itself (opening a menu, following a link).
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) on(type, swallow);

    let closing = 0;
    function stopPickSoon() {
      for (const remove of off.splice(0)) remove();
      closing = setTimeout(stopPick, 2600);
    }
    pick = {
      stop() {
        clearTimeout(closing);
        for (const remove of off.splice(0)) remove();
        host.remove();
      },
    };
  }

  function stopPick() {
    pick?.stop();
    pick = null;
  }

  async function saveArea(selector) {
    try {
      const stored = await chrome.storage.local.get('settings');
      const next = S.withDefaults(stored.settings);
      const list = next.areas[ownHost] || [];
      if (list.some((a) => a.selector === selector)) return 'saved';
      if (list.length >= MAX_AREAS_PER_SITE) return 'full';
      next.areas[ownHost] = [...list, { selector, added: Date.now() }];
      await chrome.storage.local.set({ settings: next });
      return 'saved';
    } catch {
      return 'saved';
    }
  }

  // ---------- wiring ----------

  function onMessage(message, sender, respond) {
    if (!alive || !message) return;
    if (message.type === 'pc-share-check') {
      respond({ live: shareLive });
    } else if (isTop && message.type === 'pc-status') {
      respond({
        host: ownHost,
        down,
        count: down ? hiddenCount() : 0,
        siteHit: S.siteMatches(topHost, settings.sites),
        areas: ownAreas().length,
      });
    } else if (isTop && message.type === 'pc-pick') {
      startPick();
      respond({ ok: true });
    }
  }

  function onStorage(changes, area) {
    if (area !== 'local' || (!changes.settings && !changes.state)) return;
    if (changes.settings) settings = S.withDefaults(changes.settings.newValue);
    if (changes.state) state = S.cleanState(changes.state.newValue);
    refresh();
  }

  function onShare(event) {
    const live = Number(event.detail) > 0;
    if (live === shareLive) return;
    shareLive = live;
    send({ type: 'pc-share', live });
  }

  function onPageHide() {
    if (!shareLive) return;
    shareLive = false;
    send({ type: 'pc-share', live: false });
  }

  function teardown() {
    if (!alive) return;
    alive = false;
    stopPick();
    lift();
    for (const remove of listeners.splice(0)) remove();
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorage);
    } catch {
      // The extension is gone; there is nothing to detach from.
    }
    if (globalThis.__privacyCurtainTeardown === teardown) globalThis.__privacyCurtainTeardown = undefined;
  }
  globalThis.__privacyCurtainTeardown = teardown;

  listen(window, 'click', onClick, true);
  listen(window, 'input', onInput, true);
  listen(window, 'pagehide', onPageHide);
  listen(document, 'privacy-curtain:share', onShare);
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged.addListener(onStorage);

  chrome.storage.local
    .get(['settings', 'state'])
    .then((stored) => {
      settings = S.withDefaults(stored.settings);
      state = S.cleanState(stored.state);
      refresh();
      // Ask share-watch.js whether a share is already running from this page.
      document.dispatchEvent(new CustomEvent('privacy-curtain:ask'));
    })
    .catch(() => {});
})();
