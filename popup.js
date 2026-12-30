// Privacy Curtain: the popup behind the toolbar icon.

const S = globalThis.PrivacyCurtainState;
const $ = (id) => document.getElementById(id);

const KIND_LABELS = [
  ['email', 'Email addresses'],
  ['phone', 'Phone numbers'],
  ['card', 'Card and bank numbers'],
  ['key', 'Keys and tokens'],
  ['field', 'Secret form fields'],
  ['money', 'Money amounts'],
];

let settings = S.withDefaults();
let state = S.cleanState();
let tab = null;
let page = null; // what the page's own script reports, or null when Chrome keeps us out

function askPage(message) {
  if (!tab?.id) return Promise.resolve(null);
  return chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => null);
}

async function saveSettings(change) {
  const stored = await chrome.storage.local.get('settings');
  const next = S.withDefaults(stored.settings);
  change(next);
  settings = S.withDefaults(next);
  await chrome.storage.local.set({ settings });
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function listSites(sites) {
  if (sites.length <= 1) return sites[0] || 'a page in Chrome';
  return `${sites.slice(0, -1).join(', ')} and ${sites[sites.length - 1]}`;
}

function renderStatus() {
  const siteHit = !!page?.siteHit;
  const reason = S.reasonFor(state, settings, siteHit);
  const downHere = S.isDown(state, settings) || siteHit;
  const from = listSites(S.sharingSites(state));

  $('stage').dataset.down = String(downHere);
  $('headline').textContent =
    reason === 'site' ? 'Down on this site' : downHere ? 'The curtain is down' : 'The curtain is up';

  const line = $('reason');
  line.className = '';
  if (reason === 'manual') {
    line.textContent = 'You dropped it. It stays down until you lift it.';
  } else if (reason === 'sharing') {
    line.textContent = `A share is running from ${from}. The curtain lifts when it stops.`;
    line.className = 'live';
  } else if (reason === 'site') {
    line.textContent = `${page.host} is on your always-hidden list. Other sites are not covered.`;
  } else if (reason === 'lifted') {
    line.textContent = `You lifted it while a share is running from ${from}.`;
    line.className = 'live';
  } else if (settings.auto) {
    line.textContent = 'It drops by itself when you share your screen from a meeting in Chrome. Before sharing from a desktop app, drop it yourself.';
  } else {
    line.textContent = 'Drop it before you share or record your screen.';
  }

  const everywhere = S.isDown(state, settings);
  const button = $('toggle');
  button.dataset.down = String(everywhere);
  button.textContent = everywhere ? 'Lift the curtain' : reason === 'site' ? 'Drop it on every site' : 'Drop the curtain';
}

function renderPage() {
  $('page').hidden = !page;
  $('noPage').hidden = !!page;
  if (!page) return;

  const host = page.host || 'this page';
  $('pageTitle').textContent = host;
  $('siteName').textContent = host;
  $('site').checked = S.siteMatches(page.host, settings.sites);
  $('site').disabled = !page.host;
  $('count').textContent = page.down
    ? page.count
      ? `${plural(page.count, 'thing is', 'things are')} hidden on this page.`
      : 'Nothing sensitive found on this page.'
    : '';
  $('count').hidden = !page.down;

  const areas = (settings.areas[page.host] || []).length;
  $('areas').hidden = areas === 0;
  $('areaCount').textContent = `${plural(areas, 'picked area', 'picked areas')} on this site.`;
}

function renderKinds() {
  const box = $('kinds');
  box.textContent = '';
  for (const [kind, label] of KIND_LABELS) {
    const row = document.createElement('label');
    row.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!settings.kinds[kind];
    input.addEventListener('change', () => saveSettings((s) => (s.kinds[kind] = input.checked)));
    const text = document.createElement('span');
    text.textContent = label;
    row.append(input, text);
    box.append(row);
  }
  $('auto').checked = settings.auto;
}

async function renderShortcut() {
  const commands = await chrome.commands.getAll();
  const shortcut = commands.find((c) => c.name === 'toggle-curtain')?.shortcut;
  const line = $('shortcut');
  line.textContent = '';
  if (shortcut) {
    line.append('Or press ');
    // Windows and Linux give "Alt+Shift+P"; a Mac gives the key symbols run together.
    const keys = shortcut.includes('+') ? shortcut.split('+') : [...shortcut];
    keys.forEach((key, i) => {
      if (i) line.append(' ');
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      line.append(kbd);
    });
    line.append(' from any tab.');
  } else {
    const link = document.createElement('button');
    link.className = 'link';
    link.type = 'button';
    link.textContent = 'Set a keyboard shortcut';
    link.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
    line.append(link, ' to do this from any tab.');
  }
}

function render() {
  renderStatus();
  renderPage();
  renderKinds();
}

async function load() {
  const stored = await chrome.storage.local.get(['settings', 'state']);
  settings = S.withDefaults(stored.settings);
  state = S.cleanState(stored.state);
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  page = await askPage({ type: 'pc-status' });
  render();
  renderShortcut();
  // Shares that ended without saying so (a crashed tab, say) are cleared here.
  chrome.runtime.sendMessage({ type: 'pc-verify' }).catch(() => {});
}

$('toggle').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'pc-toggle' }).catch(() => {}));

$('site').addEventListener('change', (event) => {
  const site = S.cleanSite(page?.host);
  if (!site) return;
  saveSettings((s) => {
    s.sites = event.target.checked ? [...s.sites, site] : s.sites.filter((x) => !S.siteMatches(site, [x]));
  });
});

$('pick').addEventListener('click', async () => {
  const reply = await askPage({ type: 'pc-pick' });
  if (reply) window.close();
});

$('clearAreas').addEventListener('click', () => saveSettings((s) => delete s.areas[page.host]));

$('auto').addEventListener('change', (event) => saveSettings((s) => (s.auto = event.target.checked)));

$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

let recount = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) settings = S.withDefaults(changes.settings.newValue);
  if (changes.state) state = S.cleanState(changes.state.newValue);
  render();
  // Give the page a moment to hide or uncover things, then ask it for the new count.
  clearTimeout(recount);
  recount = setTimeout(async () => {
    page = await askPage({ type: 'pc-status' });
    renderStatus();
    renderPage();
  }, 250);
});

load();
