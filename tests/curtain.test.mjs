// Run from the project folder with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';

// Plain scripts that add a global each, so they can also run inside web pages.
import '../lib/detect.js';
import '../lib/state.js';

const { findSensitive, fieldLooksSecret, luhnValid, ibanValid } = globalThis.PrivacyCurtainDetect;
const S = globalThis.PrivacyCurtainState;

/** The hidden stretches of a text, as strings. */
const hidden = (text, options) => findSensitive(text, options).map((f) => text.slice(f.start, f.end));
const kindsOf = (text, options) => findSensitive(text, options).map((f) => f.kind);

test('email addresses are hidden, file names with @ are not', () => {
  assert.deepEqual(hidden('Write to maya.rao+jobs@northwind.co.in today'), ['maya.rao+jobs@northwind.co.in']);
  assert.deepEqual(hidden('icon logo@2x.png loaded'), []);
  assert.deepEqual(kindsOf('a@b.io'), ['email']);
});

test('phone numbers in common shapes are hidden', () => {
  for (const phone of ['+1 (415) 555-0134', '(415) 555-0134', '415-555-0134', '+91 98765 43210', '9876543210', '+442079460958', '020 7946 0958', '1 800 555 0199']) {
    assert.deepEqual(hidden(`Call ${phone} now`), [phone], phone);
  }
});

test('dates, times, IP addresses and short numbers are not phone numbers', () => {
  for (const text of ['Updated 2026-12-30 14:22:10', 'Due 30-12-2026', 'Server 192.168.100.200 is up', 'Order 48213', '2019-2024', 'Version 10.15.7', 'Meeting at 10:30:45']) {
    assert.deepEqual(hidden(text), [], text);
  }
});

test('card numbers need a valid check digit', () => {
  assert.equal(luhnValid('4242424242424242'), true);
  assert.equal(luhnValid('4242424242424241'), false);
  assert.equal(luhnValid('0000000000000000'), false);
  assert.deepEqual(hidden('Visa 4242 4242 4242 4242 exp 12/29'), ['4242 4242 4242 4242']);
  assert.deepEqual(kindsOf('5555-5555-5555-4444'), ['card']);
  assert.deepEqual(hidden('Tracking 1234 5678 9012 3456'), [], 'fails the check digit and is too long for a phone');
});

test('IBANs and labelled account numbers are hidden', () => {
  assert.equal(ibanValid('GB82 WEST 1234 5698 7654 32'), true);
  assert.equal(ibanValid('GB82 WEST 1234 5698 7654 33'), false);
  assert.deepEqual(hidden('Pay to GB82 WEST 1234 5698 7654 32 by Friday'), ['GB82 WEST 1234 5698 7654 32']);
  assert.deepEqual(hidden('Account number: 004512 889'), ['004512 889']);
  assert.deepEqual(hidden('Routing # 021000021'), ['021000021']);
});

test('keys and tokens are hidden by shape', () => {
  const keys = [
    'sk-proj-abcDEF1234567890abcDEF1234',
    'sk_live_51HabcDEFghiJKLmnoPQRstu',
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'AKIAIOSFODNN7EXAMPLE',
    'xoxb-123456789012-abcdefghijkl',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  ];
  for (const key of keys) {
    assert.deepEqual(hidden(`value ${key} end`), [key], key);
    assert.deepEqual(kindsOf(key), ['key'], key);
  }
});

test('labelled secrets hide the value and keep the label', () => {
  assert.deepEqual(hidden('API_KEY=abc123def456'), ['abc123def456']);
  assert.deepEqual(hidden('password: hunter2!'), ['hunter2!']);
  assert.deepEqual(hidden('Authorization: Bearer abcdefghijklmnop.qrstuv'), ['abcdefghijklmnop.qrstuv']);
  assert.deepEqual(hidden('Password: required'), [], 'a plain word after the label is not a secret');
  assert.deepEqual(hidden('Tokenization: explained'), []);
});

test('long mixed tokens are hidden, ordinary long words and hashes are not', () => {
  const token = 'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3';
  assert.deepEqual(hidden(`id ${token}`), [token]);
  assert.deepEqual(hidden('commit 3f2a9c1b7d4e6f8091a2b3c4d5e6f7a8b9c0d1e2'), []);
  assert.deepEqual(hidden('a perfectly ordinary sentence with nothing to hide in it at all'), []);
});

test('money is hidden only when switched on', () => {
  assert.deepEqual(hidden('Balance $12,480.50 today'), []);
  assert.deepEqual(hidden('Balance $12,480.50 today', { kinds: { money: true } }), ['$12,480.50']);
  assert.deepEqual(hidden('₹4.5 lakh and 300 EUR', { kinds: { money: true } }), ['₹4.5 lakh', '300 EUR']);
});

test('a switched-off kind is left alone', () => {
  assert.deepEqual(hidden('maya@northwind.com / 415-555-0134', { kinds: { email: false } }), ['415-555-0134']);
  assert.deepEqual(hidden('maya@northwind.com / 415-555-0134', { kinds: { email: false, phone: false } }), []);
});

test("the user's own words are hidden whatever their case, even in plain text", () => {
  assert.deepEqual(hidden('Renewal for Northwind Traders next week', { words: ['northwind traders'] }), ['Northwind Traders']);
  assert.deepEqual(kindsOf('Project Falcon', { words: ['Falcon'] }), ['word']);
  assert.deepEqual(hidden('price is a+b (c)', { words: ['a+b (c)'] }), ['a+b (c)'], 'punctuation in a word is literal');
  assert.deepEqual(hidden('nothing here', { words: ['', 'x'] }), [], 'empty and one-letter words are ignored');
});

test('finds never overlap and come back in order', () => {
  const text = 'token=maya@northwind.com then 4242 4242 4242 4242 and +91 98765 43210';
  const found = findSensitive(text);
  for (let i = 1; i < found.length; i += 1) assert.ok(found[i].start >= found[i - 1].end);
  assert.deepEqual(found.map((f) => f.kind), ['key', 'card', 'phone']);
});

test('secret fields are recognised by type, autocomplete and name', () => {
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'password' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', autocomplete: 'cc-number' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', autocomplete: 'one-time-code' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'card_number' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'tel', id: 'cvv' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'api-key' }), true);
  assert.equal(fieldLooksSecret({ tag: 'textarea', name: 'client_secret' }), true);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'user_pin' }), true);
});

test('ordinary fields are not treated as secret', () => {
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'first_name' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'search', name: 'q' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'passenger' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'shipping' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'text', name: 'account_name' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'hidden', name: 'csrf_token' }), false);
  assert.equal(fieldLooksSecret({ tag: 'input', type: 'checkbox', name: 'show_password' }), false);
});

test('settings fill in defaults and drop malformed entries', () => {
  const s = S.withDefaults({ kinds: { money: true }, words: [' Falcon ', 'x', 'Falcon'], sites: ['https://www.Mail.Example.com/inbox', 'not a site'], areas: { 'a.com': [{ selector: '#x' }, {}], 'b.com': [] } });
  assert.equal(s.auto, true);
  assert.equal(s.look, 'blur');
  assert.equal(s.kinds.money, true);
  assert.equal(s.kinds.email, true);
  assert.deepEqual(s.words, ['Falcon']);
  assert.deepEqual(s.sites, ['mail.example.com']);
  assert.deepEqual(s.areas, { 'a.com': [{ selector: '#x' }] });
  assert.equal(S.withDefaults(undefined).kinds.money, false);
});

test('site names are cleaned and matched with their subdomains', () => {
  assert.equal(S.cleanSite('https://www.example.com:8443/path?q=1'), 'example.com');
  assert.equal(S.cleanSite('*.example.com'), 'example.com');
  assert.equal(S.cleanSite('localhost:3000'), 'localhost');
  assert.equal(S.cleanSite('two words'), '');
  assert.equal(S.siteMatches('mail.example.com', ['example.com']), true);
  assert.equal(S.siteMatches('www.example.com', ['example.com']), true);
  assert.equal(S.siteMatches('notexample.com', ['example.com']), false);
  assert.equal(S.siteMatches('', ['example.com']), false);
});

test('the curtain drops when a share starts and lifts when the last one stops', () => {
  const settings = S.withDefaults();
  let state = S.cleanState();
  assert.equal(S.isDown(state, settings), false);
  assert.equal(S.reasonFor(state, settings, false), 'up');

  state = S.shareStarted(state, S.shareKey(7, 0), 'meet.google.com');
  state = S.shareStarted(state, S.shareKey(9, 2), 'teams.microsoft.com');
  assert.equal(S.isDown(state, settings), true);
  assert.equal(S.reasonFor(state, settings, false), 'sharing');
  assert.deepEqual(S.sharingSites(state), ['meet.google.com', 'teams.microsoft.com']);

  state = S.shareStopped(state, [S.shareKey(7, 0)]);
  assert.equal(S.isDown(state, settings), true, 'one share is still running');
  state = S.shareStopped(state, S.keysForTab(state, 9));
  assert.equal(S.isDown(state, settings), false);
});

test('the switch drops the curtain, and a share starting and stopping does not lift it', () => {
  const settings = S.withDefaults();
  let state = S.toggled(S.cleanState(), settings);
  assert.equal(state.override, true);
  assert.equal(S.reasonFor(state, settings, false), 'manual');

  state = S.shareStarted(state, '1:0', 'meet.google.com');
  state = S.shareStopped(state, ['1:0']);
  assert.equal(S.isDown(state, settings), true, 'dropped by hand stays down');

  state = S.toggled(state, settings);
  assert.equal(S.isDown(state, settings), false);
  assert.equal(state.override, null);
});

test('lifting by hand during a share lasts until that share ends', () => {
  const settings = S.withDefaults();
  let state = S.shareStarted(S.cleanState(), '1:0', 'meet.google.com');
  state = S.toggled(state, settings);
  assert.equal(S.isDown(state, settings), false);
  assert.equal(S.reasonFor(state, settings, false), 'lifted');

  state = S.shareStopped(state, ['1:0']);
  assert.equal(state.override, null);
  state = S.shareStarted(state, '1:0', 'meet.google.com');
  assert.equal(S.isDown(state, settings), true, 'the next share drops it again');
});

test('with automatic off, a share does nothing and the switch still works', () => {
  const settings = S.withDefaults({ auto: false });
  let state = S.shareStarted(S.cleanState(), '1:0', 'meet.google.com');
  assert.equal(S.isDown(state, settings), false);
  state = S.toggled(state, settings);
  assert.equal(S.isDown(state, settings), true);
});

test('an always-hidden site is its own reason while the curtain is otherwise up', () => {
  const settings = S.withDefaults();
  assert.equal(S.reasonFor(S.cleanState(), settings, true), 'site');
});
