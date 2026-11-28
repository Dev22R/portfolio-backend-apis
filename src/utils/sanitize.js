import sanitizeHtml from 'sanitize-html';

/**
 * Strips all HTML tags and attributes from plain-text user input.
 * @param {string} input - Raw user text.
 * @returns {string} Sanitized, trimmed plain text.
 */
export function sanitizePlainText(input) {
  const stripped = sanitizeHtml(input, {
    allowedTags: [],
    allowedAttributes: {},
    disallowedTagsMode: 'discard',
  });
  return stripped.trim();
}

/**
 * Escapes HTML special characters for safe interpolation inside HTML email templates.
 * @param {string} input - Untrusted string.
 * @returns {string} HTML-escaped string.
 */
export function escapeHtml(input) {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Removes CR/LF/NULL characters to prevent email header injection.
 * @param {string} input - Header value.
 * @returns {string} Single-line sanitized header value.
 */
export function stripHeaderNewlines(input) {
  return input.replace(/[\r\n\0]+/g, ' ').trim();
}

/**
 * Recursively strips MongoDB operator keys (`$` prefix or `.` in keys) and
 * blocks prototype pollution keys (`__proto__`, `constructor`, `prototype`).
 * @template T
 * @param {T} value - Input value to sanitize.
 * @returns {T} Sanitized value.
 */
export function sanitizeMongoKeys(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return /** @type {T} */ (value.map((item) => sanitizeMongoKeys(item)));
  }

  const record = /** @type {Record<string, unknown>} */ (value);
  /** @type {Record<string, unknown>} */
  const cleaned = {};

  for (const [key, val] of Object.entries(record)) {
    if (
      key.startsWith('$') ||
      key.includes('.') ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      continue;
    }
    cleaned[key] = sanitizeMongoKeys(val);
  }

  return /** @type {T} */ (cleaned);
}
