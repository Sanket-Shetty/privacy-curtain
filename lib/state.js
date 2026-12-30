// Privacy Curtain: settings, and the rules for when the curtain is down.
// A plain script (no imports) shared by the background worker, pages, the popup and Node tests.
// It adds one global: PrivacyCurtainState.

(() => {
  'use strict';

  const DEFAULT_KINDS = Object.freeze({
    email: true,
    phone: true,
    card: true,
    key: true,
    field: true,
    money: false,
  });

  /** "https://www.Mail.example.com/inbox" -> "mail.example.com". Empty string when it is not a site. */
  function cleanSite(input) {
    const site = String(input || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/[/?#].*$/, '')
      .replace(/^.*@/, '')
      .replace(/:\d+$/, '')
      .replace(/^\*\./, '')
      .replace(/^www\./, '');
    return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(site) ? site : '';
  }

  /** Fill in anything missing from saved settings, and drop anything malformed. */
  function withDefaults(saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    const areas = {};
    if (s.areas && typeof s.areas === 'object') {
      for (const [host, list] of Object.entries(s.areas)) {
        const kept = (Array.isArray(list) ? list : []).filter((a) => a && typeof a.selector === 'string' && a.selector);
        if (kept.length) areas[host] = kept;
      }
    }
    return {
      auto: s.auto !== false,
      look: s.look === 'bar' ? 'bar' : 'blur',
      kinds: { ...DEFAULT_KINDS, ...(s.kinds && typeof s.kinds === 'object' ? s.kinds : {}) },
      words: [...new Set((Array.isArray(s.words) ? s.words : []).map((w) => String(w).trim()).filter((w) => w.length >= 2))],
      sites: [...new Set((Array.isArray(s.sites) ? s.sites : []).map(cleanSite).filter(Boolean))],
      areas,
    };
  }

  /**
   * The live state. `sharing` maps "tabId:frameId" to the site a share is running from.
   * `override` is the switch: true = dropped by hand, false = lifted by hand during a share, null = untouched.
   */
  function cleanState(saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    return {
      sharing: s.sharing && typeof s.sharing === 'object' ? { ...s.sharing } : {},
      override: s.override === true || s.override === false ? s.override : null,
    };
  }

  function isSharing(state, settings) {
    return settings.auto !== false && Object.keys(state.sharing).length > 0;
  }

  /** Down everywhere? (A site on the always-hidden list is covered separately, tab by tab.) */
  function isDown(state, settings) {
    return state.override ?? isSharing(state, settings);
  }

  /** The switch was pressed. */
  function toggled(state, settings) {
    const next = !isDown(state, settings);
    return { ...state, override: next === isSharing(state, settings) ? null : next };
  }

  function shareKey(tabId, frameId) {
    return `${tabId}:${frameId || 0}`;
  }

  function shareStarted(state, key, site) {
    return { ...state, sharing: { ...state.sharing, [key]: site || '' } };
  }

  /** Shares ended. A curtain lifted by hand during the share goes back to automatic once none is left. */
  function shareStopped(state, keys) {
    const sharing = { ...state.sharing };
    for (const key of keys) delete sharing[key];
    const none = Object.keys(sharing).length === 0;
    return { sharing, override: none && state.override === false ? null : state.override };
  }

  function keysForTab(state, tabId) {
    return Object.keys(state.sharing).filter((key) => key.startsWith(`${tabId}:`));
  }

  function siteMatches(host, sites) {
    const clean = cleanSite(host);
    return !!clean && (sites || []).some((site) => clean === site || clean.endsWith(`.${site}`));
  }

  /** Why the curtain is where it is: 'manual', 'sharing', 'site', 'lifted' (by hand, mid-share) or 'up'. */
  function reasonFor(state, settings, siteHit) {
    if (state.override === true) return 'manual';
    if (isDown(state, settings)) return 'sharing';
    if (siteHit) return 'site';
    if (state.override === false && isSharing(state, settings)) return 'lifted';
    return 'up';
  }

  /** The sites shares are running from, for showing to the user. */
  function sharingSites(state) {
    return [...new Set(Object.values(state.sharing).filter(Boolean))];
  }

  globalThis.PrivacyCurtainState = {
    DEFAULT_KINDS,
    cleanSite,
    withDefaults,
    cleanState,
    isSharing,
    isDown,
    toggled,
    shareKey,
    shareStarted,
    shareStopped,
    keysForTab,
    siteMatches,
    reasonFor,
    sharingSites,
  };
})();
