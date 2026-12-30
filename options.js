// Privacy Curtain: the settings page.

const S = globalThis.PrivacyCurtainState;
const $ = (id) => document.getElementById(id);

const KINDS = [
  ['email', 'Email addresses', ''],
  ['phone', 'Phone numbers', ''],
  ['card', 'Card and bank account numbers', 'Card numbers, IBANs, and numbers labelled as an account or routing number.'],
  ['key', 'API keys and tokens', 'Keys from common services, sign-in tokens, and values labelled as a password, secret or token.'],
  ['field', 'Password and other secret form fields', 'Password, card and one-time-code boxes, and any box with something sensitive typed in it.'],
  ['money', 'Money amounts', 'Off to begin with, because prices are everywhere. Turn it on to hide balances and totals.'],
];

let settings = S.withDefaults();

async function save(change) {
  const stored = await chrome.storage.local.get('settings');
  const next = S.withDefaults(stored.settings);
  change(next);
  settings = S.withDefaults(next);
  await chrome.storage.local.set({ settings });
}

function removeButton(what, onClick) {
  const button = document.createElement('button');
  button.className = 'link';
  button.type = 'button';
  button.textContent = 'Remove';
  button.setAttribute('aria-label', `Remove ${what}`);
  button.addEventListener('click', onClick);
  return button;
}

function row(text, detail, button) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.textContent = text;
  if (detail) {
    const small = document.createElement('small');
    small.textContent = ` ${detail}`;
    span.append(small);
  }
  li.append(span, button);
  return li;
}

function renderKinds() {
  const box = $('kinds');
  box.textContent = '';
  for (const [kind, label, detail] of KINDS) {
    const line = document.createElement('label');
    line.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!settings.kinds[kind];
    input.addEventListener('change', () => save((s) => (s.kinds[kind] = input.checked)));
    const text = document.createElement('span');
    text.textContent = label;
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      text.append(small);
    }
    line.append(input, text);
    box.append(line);
  }
}

function renderWords() {
  const list = $('words');
  list.textContent = '';
  for (const word of settings.words) {
    list.append(row(word, '', removeButton(word, () => save((s) => (s.words = s.words.filter((w) => w !== word))))));
  }
  list.hidden = settings.words.length === 0;
  $('wordsEmpty').hidden = settings.words.length > 0;
}

function renderSites() {
  const list = $('sites');
  list.textContent = '';
  for (const site of settings.sites) {
    list.append(row(site, '', removeButton(site, () => save((s) => (s.sites = s.sites.filter((x) => x !== site))))));
  }
  list.hidden = settings.sites.length === 0;
  $('sitesEmpty').hidden = settings.sites.length > 0;
}

function renderAreas() {
  const list = $('areas');
  list.textContent = '';
  const hosts = Object.keys(settings.areas).sort();
  for (const host of hosts) {
    settings.areas[host].forEach((area, index) => {
      const when = area.added ? `picked ${new Date(area.added).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
      const name = `${host || 'A local page'}, area ${index + 1}`;
      list.append(
        row(name, when, removeButton(name, () =>
          save((s) => {
            s.areas[host] = (s.areas[host] || []).filter((a) => a.selector !== area.selector);
          }),
        )),
      );
    });
  }
  list.hidden = hosts.length === 0;
  $('areasEmpty').hidden = hosts.length > 0;
}

function render() {
  $('auto').checked = settings.auto;
  for (const radio of document.querySelectorAll('input[name="look"]')) radio.checked = radio.value === settings.look;
  renderKinds();
  renderWords();
  renderSites();
  renderAreas();
}

function showError(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}

$('wordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const word = $('wordInput').value.trim();
  if (word.length < 2) {
    showError('wordError', 'Type at least two characters. A single letter would hide half the page.');
    return;
  }
  if (settings.words.some((w) => w.toLowerCase() === word.toLowerCase())) {
    showError('wordError', `"${word}" is already on the list.`);
    return;
  }
  showError('wordError', '');
  $('wordInput').value = '';
  await save((s) => s.words.push(word));
});

$('siteForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const site = S.cleanSite($('siteInput').value);
  if (!site) {
    showError('siteError', 'Type a site address such as mail.google.com.');
    return;
  }
  if (settings.sites.includes(site)) {
    showError('siteError', `${site} is already on the list.`);
    return;
  }
  showError('siteError', '');
  $('siteInput').value = '';
  await save((s) => s.sites.push(site));
});

$('auto').addEventListener('change', (event) => save((s) => (s.auto = event.target.checked)));

for (const radio of document.querySelectorAll('input[name="look"]')) {
  radio.addEventListener('change', () => radio.checked && save((s) => (s.look = radio.value)));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  settings = S.withDefaults(changes.settings.newValue);
  render();
});

async function load() {
  const stored = await chrome.storage.local.get('settings');
  settings = S.withDefaults(stored.settings);
  render();

  const commands = await chrome.commands.getAll();
  const shortcut = commands.find((c) => c.name === 'toggle-curtain')?.shortcut;
  const line = $('shortcutLine');
  if (shortcut) {
    line.textContent = `Chrome cannot see the Zoom app, Loom, OBS or QuickTime. Before sharing from those, click the toolbar icon or press ${shortcut.includes('+') ? shortcut.split('+').join(' + ') : [...shortcut].join(' ')}. `;
  } else {
    line.textContent = 'Chrome cannot see the Zoom app, Loom, OBS or QuickTime. Before sharing from those, click the toolbar icon. ';
  }
  const link = document.createElement('button');
  link.className = 'link';
  link.type = 'button';
  link.textContent = shortcut ? 'Change the shortcut' : 'Set a keyboard shortcut';
  link.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  line.append(link);
}

load();
