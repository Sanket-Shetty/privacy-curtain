// Privacy Curtain: the rules that decide what counts as sensitive.
// A plain script (no imports) so the same file runs in a page, in the popup and in Node tests.
// It adds one global: PrivacyCurtainDetect.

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

  // When two finds overlap, the merged find takes the kind that comes first here.
  const RANK = ['key', 'card', 'email', 'phone', 'money', 'word'];

  // Cheap test run before the real rules: most text on a page has none of these.
  const QUICK = /[@\d]|\S{20}|passw|pwd|secret|token|key|bearer/i;

  // Keys whose shape gives them away.
  const KEY_SHAPES = [
    /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI, Anthropic and lookalikes
    /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
    /\bgh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub
    /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
    /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key ID
    /\bAIza[0-9A-Za-z_-]{35}/g, // Google API key
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
    /\bnpm_[A-Za-z0-9]{36}\b/g,
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JSON web token
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  ];

  // "api_key = abc123", "password: hunter2", "Bearer abc...": hide the value, keep the label.
  const LABELLED_SECRET =
    /(?<![A-Za-z])(?:api[_ -]?key|secret(?:[_ -]?key)?|access[_ -]?(?:key|token)|auth[_ -]?token|client[_ -]?secret|token|password|passwd|pwd)["']?\s*[:=]\s*["']?([^\s"',;]{6,})/gi;
  const BEARER = /\bBearer\s+([A-Za-z0-9._~+/-]{16,}=*)/g;

  // A long unbroken run that mixes capitals, small letters and digits is almost always a secret or an ID.
  const LONG_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;

  const CARD = /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-]|\.\d)/g;
  const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
  const LABELLED_ACCOUNT =
    /(?<![A-Za-z])(?:account|acct|a\/c|routing|sort code)\s*(?:no\.?|number|num|#)?\s*[:#-]?\s*(\d[\d -]{4,20}\d)/gi;

  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
  const NOT_EMAIL = /\.(?:png|jpe?g|gif|svg|webp|css|js)$/i; // "logo@2x.png"

  const PHONE =
    /(?<![\w.,:/#-])(?:\+\d{1,3}[ \u00a0.-]?)?(?:\(\d{1,4}\)[ \u00a0.-]?)?\d{1,5}(?:[ \u00a0.-]\d{2,5}){1,4}(?![\w/-]|[.,:]\d)/g;
  const PHONE_PLAIN = /(?<![\w.,:/#-])(?:\+\d{10,14}|\d{10})(?![\w/-]|[.,:]\d)/g;

  const MONEY =
    /(?:[$€£₹¥]|\b(?:USD|EUR|GBP|INR|Rs\.?)\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|bn|million|billion|lakh|crore)\b)?|\b\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|INR)\b/gi;

  function luhnValid(digits) {
    if (!/^\d{13,19}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
    let sum = 0;
    let double = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let d = digits.charCodeAt(i) - 48;
      if (double) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      double = !double;
    }
    return sum % 10 === 0;
  }

  function ibanValid(raw) {
    const iban = raw.replace(/ /g, '');
    if (iban.length < 15 || iban.length > 34) return false;
    const moved = iban.slice(4) + iban.slice(0, 4);
    let remainder = 0;
    for (const ch of moved) {
      const value = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
      for (const digit of value) remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
    }
    return remainder === 1;
  }

  function phoneLike(raw) {
    const digits = raw.replace(/\D/g, '').length;
    const international = raw.startsWith('+');
    if (international ? digits < 8 || digits > 15 : digits < 10 || digits > 13) return false;
    if (/^\d{4}[-. ]\d{1,2}[-. ]\d{1,2}(?!\d)/.test(raw)) return false; // 2026-12-30 ...
    if (/^\d{1,2}[-. ]\d{1,2}[-. ]\d{4}(?!\d)/.test(raw)) return false; // 30-12-2026 ...
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) return false; // an IP address
    return true;
  }

  // A labelled value such as "password: required" is not a secret; "password: hunter2" is.
  function secretLike(value) {
    return value.length >= 12 || /[\d!@#$%^&*+=?~_-]/.test(value);
  }

  function mixedToken(value) {
    return /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function merge(found) {
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    for (const item of found) {
      const last = out[out.length - 1];
      if (last && item.start < last.end) {
        last.end = Math.max(last.end, item.end);
        if (RANK.indexOf(item.kind) < RANK.indexOf(last.kind)) last.kind = item.kind;
      } else {
        out.push({ ...item });
      }
    }
    return out;
  }

  /**
   * Find the sensitive stretches of a piece of text.
   * options.kinds switches rule groups on and off; options.words is the user's own list.
   * Returns [{ start, end, kind }], sorted, never overlapping.
   */
  function findSensitive(text, options = {}) {
    if (typeof text !== 'string' || text.length < 2) return [];
    const kinds = { ...DEFAULT_KINDS, ...(options.kinds || {}) };
    const words = (options.words || []).filter((w) => typeof w === 'string' && w.trim().length >= 2);
    const found = [];

    if (words.length) {
      const pattern = new RegExp(words.map((w) => escapeRegExp(w.trim())).join('|'), 'gi');
      for (const m of text.matchAll(pattern)) found.push({ start: m.index, end: m.index + m[0].length, kind: 'word' });
    }

    if (!QUICK.test(text)) return merge(found);

    // The whole match is the sensitive part.
    const whole = (pattern, kind, accept) => {
      for (const m of text.matchAll(pattern)) {
        if (!accept || accept(m[0])) found.push({ start: m.index, end: m.index + m[0].length, kind });
      }
    };
    // Only the last captured group is; it always sits at the end of the match.
    const tail = (pattern, kind, accept) => {
      for (const m of text.matchAll(pattern)) {
        const value = m[1];
        const end = m.index + m[0].length;
        if (!accept || accept(value)) found.push({ start: end - value.length, end, kind });
      }
    };

    if (kinds.key) {
      for (const shape of KEY_SHAPES) whole(shape, 'key');
      tail(LABELLED_SECRET, 'key', secretLike);
      tail(BEARER, 'key');
      whole(LONG_TOKEN, 'key', mixedToken);
    }
    if (kinds.card) {
      whole(CARD, 'card', (raw) => luhnValid(raw.replace(/\D/g, '')));
      whole(IBAN, 'card', ibanValid);
      tail(LABELLED_ACCOUNT, 'card');
    }
    if (kinds.email) whole(EMAIL, 'email', (raw) => !NOT_EMAIL.test(raw));
    if (kinds.phone) {
      whole(PHONE, 'phone', phoneLike);
      whole(PHONE_PLAIN, 'phone');
    }
    if (kinds.money) whole(MONEY, 'money');

    return merge(found);
  }

  const TEXT_INPUT_TYPES = new Set(['', 'text', 'password', 'email', 'tel', 'number', 'search', 'url']);
  const SECRET_FIELD_NAME =
    /passw|passcode|passphrase|(?<![a-z])pwd(?![a-z])|card.?(?:num(?:ber)?|no)(?![a-z])|cc.?(?:num(?:ber)?|no)(?![a-z])|cvv|cvc|(?<![a-z])csc(?![a-z])|(?<![a-z])ssn(?![a-z])|iban|acc(?:oun)?t.?(?:num(?:ber)?|no)(?![a-z])|routing|secret|token|api.?key|(?<![a-z])otp(?![a-z])|(?<![a-z])pin(?![a-z])/i;

  /** Can someone type text into this field? Checkboxes, buttons and the like are left alone. */
  function isTextField(tag, type) {
    if (tag === 'textarea') return true;
    return tag === 'input' && TEXT_INPUT_TYPES.has(String(type || '').toLowerCase());
  }

  /** Does the field itself say it holds a secret, whatever is typed in it? */
  function fieldLooksSecret({ tag, type, autocomplete, name, id }) {
    if (!isTextField(tag, type)) return false;
    if (String(type || '').toLowerCase() === 'password') return true;
    if (/^cc-|one-time-code|current-password|new-password/.test(String(autocomplete || '').toLowerCase())) return true;
    return SECRET_FIELD_NAME.test(`${name || ''} ${id || ''}`);
  }

  globalThis.PrivacyCurtainDetect = {
    DEFAULT_KINDS,
    findSensitive,
    fieldLooksSecret,
    isTextField,
    luhnValid,
    ibanValid,
  };
})();
