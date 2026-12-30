// Privacy Curtain: the background worker.
// It keeps the one shared answer to "is the curtain down?" in chrome.storage.local, under
// `state`. Every page listens for changes to that key, so writing it is the whole broadcast.

importScripts('lib/state.js');

const S = globalThis.PrivacyCurtainState;
const BADGE_COLOR = '#2c7d86';
const PAGE_FILES = ['lib/detect.js', 'lib/state.js', 'content.js'];

// Changes are applied one after another so two events arriving together cannot overwrite each other.
let chain = Promise.resolve();
function updateState(change) {
  chain = chain
    .then(async () => {
      const stored = await chrome.storage.local.get(['state', 'settings']);
      const before = S.cleanState(stored.state);
      const after = change(before, S.withDefaults(stored.settings));
      if (after && JSON.stringify(after) !== JSON.stringify(before)) await chrome.storage.local.set({ state: after });
    })
    .catch((error) => console.warn('Privacy Curtain: could not update state', error));
  return chain;
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function showBadge(tabId, covered) {
  chrome.action.setBadgeText({ tabId, text: covered ? 'ON' : '' }).catch(() => {});
  chrome.action
    .setTitle({ tabId, title: covered ? 'Privacy Curtain is down on this tab' : 'Privacy Curtain' })
    .catch(() => {});
}

/** Ask the frames we believe are sharing whether they still are, and forget the ones that are not. */
async function verifyShares(tabId) {
  const stored = await chrome.storage.local.get('state');
  const state = S.cleanState(stored.state);
  const keys = tabId === undefined ? Object.keys(state.sharing) : S.keysForTab(state, tabId);
  const dead = [];
  for (const key of keys) {
    const [tab, frame] = key.split(':').map(Number);
    const reply = await chrome.tabs.sendMessage(tab, { type: 'pc-share-check' }, { frameId: frame }).catch(() => null);
    if (!reply || !reply.live) dead.push(key);
  }
  if (dead.length) await updateState((current) => S.shareStopped(current, dead));
}

/** Pages that were already open when the extension was installed or updated get the scripts now. */
async function coverOpenTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !/^(https?|file):/.test(tab.url || '')) continue;
    const target = { tabId: tab.id, allFrames: true };
    chrome.scripting.insertCSS({ target, files: ['content.css'] }).catch(() => {});
    chrome.scripting.executeScript({ target, files: ['share-watch.js'], world: 'MAIN' }).catch(() => {});
    chrome.scripting.executeScript({ target, files: PAGE_FILES }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || typeof message.type !== 'string') return undefined;

  if (message.type === 'pc-share' && sender.tab) {
    const key = S.shareKey(sender.tab.id, sender.frameId);
    const site = hostOf(sender.tab.url || sender.url);
    updateState((state) => (message.live ? S.shareStarted(state, key, site) : S.shareStopped(state, [key])));
  } else if (message.type === 'pc-covered' && sender.tab) {
    showBadge(sender.tab.id, !!message.covered);
  } else if (message.type === 'pc-toggle') {
    updateState((state, settings) => S.toggled(state, settings)).then(() => respond({ ok: true }));
    return true;
  } else if (message.type === 'pc-verify') {
    verifyShares().then(() => respond({ ok: true }));
    return true;
  }
  return undefined;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-curtain') updateState((state, settings) => S.toggled(state, settings));
});

chrome.tabs.onRemoved.addListener((tabId) => {
  updateState((state) => {
    const keys = S.keysForTab(state, tabId);
    return keys.length ? S.shareStopped(state, keys) : state;
  });
});

// A sharing tab that loads a new page has stopped sharing.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'complete') verifyShares(tabId).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  chrome.storage.local.set({ state: S.cleanState() });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#ffffff' });
  const stored = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: S.withDefaults(stored.settings), state: S.cleanState() });
  await coverOpenTabs();
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});
