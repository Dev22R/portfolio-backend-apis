import { isIP } from 'node:net';

/**
 * Converts an IPv4 address string to a 32-bit unsigned integer.
 * @param {string} ip
 * @returns {number | null}
 */
function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = (num << 8) + n;
  }
  return num >>> 0;
}

/**
 * Checks whether an IPv4/IPv6 address falls inside a CIDR block.
 * Supports IPv4-mapped IPv6 addresses (::ffff:a.b.c.d).
 * @param {string} clientIp
 * @param {string} cidr
 * @returns {boolean}
 */
export function isIpInCidr(clientIp, cidr) {
  const normalizedIp = clientIp.startsWith('::ffff:') ? clientIp.slice(7) : clientIp;
  const [range, prefixStr] = cidr.trim().split('/');
  if (!range) return false;

  const prefix = prefixStr !== undefined ? Number(prefixStr) : isIP(range) === 4 ? 32 : 128;
  if (!Number.isInteger(prefix)) return false;

  if (isIP(normalizedIp) === 4 && isIP(range) === 4) {
    if (prefix < 0 || prefix > 32) return false;
    const ipInt = ipv4ToInt(normalizedIp);
    const rangeInt = ipv4ToInt(range);
    if (ipInt === null || rangeInt === null) return false;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ipInt & mask) === (rangeInt & mask);
  }

  // Exact IPv6 match fallback if prefix is 128
  if (isIP(normalizedIp) === 6 && isIP(range) === 6 && prefix === 128) {
    return normalizedIp.toLowerCase() === range.toLowerCase();
  }

  return false;
}

/**
 * Checks if a client IP matches any CIDR in a comma-separated allowlist.
 * @param {string} clientIp
 * @param {string | undefined} allowlistCsv
 * @returns {boolean}
 */
export function isIpAllowedByList(clientIp, allowlistCsv) {
  if (!allowlistCsv || allowlistCsv.trim().length === 0) {
    return true;
  }
  const cidrs = allowlistCsv
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cidrs.length === 0) return true;
  return cidrs.some((cidr) => isIpInCidr(clientIp, cidr));
}

/**
 * Parses Brevo webhook `tag` (string or JSON-encoded array) and `tags` (string[])
 * and returns the first `log_<id>` tag if present.
 * @param {string | undefined} tag
 * @param {string[] | undefined} tags
 * @returns {string | null}
 */
export function extractBrevoLogTag(tag, tags) {
  /** @type {string[]} */
  const candidates = [];

  if (Array.isArray(tags)) {
    for (const t of tags) {
      if (typeof t === 'string') candidates.push(t.trim());
    }
  }

  if (typeof tag === 'string' && tag.trim().length > 0) {
    const trimmed = tag.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') candidates.push(item.trim());
          }
        }
      } catch {
        candidates.push(trimmed);
      }
    } else {
      candidates.push(trimmed);
    }
  }

  const found = candidates.find((c) => c.startsWith('log_'));
  return found ?? null;
}

/** @type {Record<string, { status: string, priority: number, suppressReason?: 'hard_bounce' | 'blocked' | 'spam' | 'invalid' }>} */
export const BREVO_EVENT_MAP = {
  request: { status: 'sent', priority: 2 },
  sent: { status: 'sent', priority: 2 },
  deferred: { status: 'deferred', priority: 3 },
  delivered: { status: 'delivered', priority: 4 },
  soft_bounce: { status: 'soft_bounce', priority: 5 },
  error: { status: 'failed', priority: 9 },
  hard_bounce: { status: 'hard_bounce', priority: 10, suppressReason: 'hard_bounce' },
  blocked: { status: 'blocked', priority: 10, suppressReason: 'blocked' },
  spam: { status: 'spam', priority: 10, suppressReason: 'spam' },
  invalid_email: { status: 'invalid', priority: 10, suppressReason: 'invalid' },
};

/** @type {Record<string, number>} */
export const STATUS_PRIORITY = {
  queued: 1,
  skipped: 1,
  sent: 2,
  deferred: 3,
  delivered: 4,
  soft_bounce: 5,
  failed: 9,
  hard_bounce: 10,
  blocked: 10,
  spam: 10,
  invalid: 10,
};

export const IGNORED_BREVO_EVENTS = new Set(['opened', 'unique_opened', 'click', 'unsubscribed']);
