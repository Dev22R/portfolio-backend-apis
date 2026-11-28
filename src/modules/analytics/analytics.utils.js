import { isIP } from 'node:net';
import geoip from 'geoip-lite';
import { isbot } from 'isbot';
import { UAParser } from 'ua-parser-js';
import { IGNORED_TRACK_PATH_PREFIXES } from '../../config/constants.js';

const MAX_UA_CACHE = 1000;
const MAX_GEO_CACHE = 2000;

/** @type {Map<string, { browser: string, browserVersion: string, os: string, osVersion: string, deviceType: 'mobile' | 'tablet' | 'desktop' | 'unknown', isBot: boolean }>} */
const uaCache = new Map();

/** @type {Map<string, { country: string, region: string, city: string, latitude: number | null, longitude: number | null, ipType: 'IPv4' | 'IPv6' | 'private' | 'localhost' | 'unknown' }>} */
const geoCache = new Map();

/**
 * Stores a value in a bounded Map (evicting oldest entry when full).
 * @template K, V
 * @param {Map<K, V>} cache
 * @param {K} key
 * @param {V} value
 * @param {number} maxSize
 * @returns {void}
 */
function setBoundedCache(cache, key, value, maxSize) {
  if (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

/**
 * Parses a User-Agent string with `ua-parser-js` and `isbot`, using an in-memory LRU cache.
 * @param {string} uaString
 * @returns {{ browser: string, browserVersion: string, os: string, osVersion: string, deviceType: 'mobile' | 'tablet' | 'desktop' | 'unknown', isBot: boolean }}
 */
export function parseUserAgent(uaString) {
  const key = uaString || '';
  const cached = uaCache.get(key);
  if (cached) {
    return cached;
  }

  const botDetected = key.length === 0 ? false : isbot(key);
  const parser = new UAParser(key);
  const browser = parser.getBrowser();
  const os = parser.getOS();
  const device = parser.getDevice();

  /** @type {'mobile' | 'tablet' | 'desktop' | 'unknown'} */
  let deviceType = 'desktop';
  if (device.type === 'mobile') {
    deviceType = 'mobile';
  } else if (device.type === 'tablet') {
    deviceType = 'tablet';
  } else if (botDetected || key.length === 0) {
    deviceType = 'unknown';
  }

  const result = {
    browser: browser.name || 'Unknown',
    browserVersion: browser.version || '',
    os: os.name || 'Unknown',
    osVersion: os.version || '',
    deviceType,
    isBot: botDetected,
  };

  setBoundedCache(uaCache, key, result, MAX_UA_CACHE);
  return result;
}

/**
 * Classifies an IP address as localhost, private, IPv4, IPv6, or unknown.
 * @param {string} ip
 * @returns {'IPv4' | 'IPv6' | 'private' | 'localhost' | 'unknown'}
 */
export function classifyIpType(ip) {
  if (!ip) return 'unknown';
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (normalized === '127.0.0.1' || normalized === '::1') {
    return 'localhost';
  }

  if (
    normalized.startsWith('10.') ||
    normalized.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized) ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80:')
  ) {
    return 'private';
  }

  const version = isIP(normalized);
  if (version === 4) return 'IPv4';
  if (version === 6) return 'IPv6';
  return 'unknown';
}

/**
 * Looks up approximate geographic location for an IP using offline `geoip-lite`.
 * Never sends IP addresses to any third-party service.
 * @param {string} ip
 * @returns {{ country: string, region: string, city: string, latitude: number | null, longitude: number | null, ipType: 'IPv4' | 'IPv6' | 'private' | 'localhost' | 'unknown' }}
 */
export function lookupGeoIp(ip) {
  const key = ip || '';
  const cached = geoCache.get(key);
  if (cached) {
    return cached;
  }

  const ipType = classifyIpType(key);
  const normalized = key.startsWith('::ffff:') ? key.slice(7) : key;

  if (ipType === 'localhost' || ipType === 'private' || ipType === 'unknown') {
    const localResult = {
      country: 'Local',
      region: 'Local',
      city: 'Local',
      latitude: null,
      longitude: null,
      ipType,
    };
    setBoundedCache(geoCache, key, localResult, MAX_GEO_CACHE);
    return localResult;
  }

  const geo = geoip.lookup(normalized);
  const result = {
    country: geo?.country || 'Unknown',
    region: geo?.region || 'Unknown',
    city: geo?.city || 'Unknown',
    latitude: Array.isArray(geo?.ll) && typeof geo.ll[0] === 'number' ? geo.ll[0] : null,
    longitude: Array.isArray(geo?.ll) && typeof geo.ll[1] === 'number' ? geo.ll[1] : null,
    ipType,
  };

  setBoundedCache(geoCache, key, result, MAX_GEO_CACHE);
  return result;
}

/**
 * Normalizes a tracked URL path (strips query/hash, enforces leading slash and max length)
 * and returns null if the path looks like scanner noise or an attack payload.
 * @param {string} rawPath
 * @returns {string | null}
 */
export function normalizeTrackPath(rawPath) {
  if (typeof rawPath !== 'string') return null;

  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/')) return null;

  // Strip query string and hash fragment
  const withoutQuery = trimmed.split('?')[0]?.split('#')[0] ?? '';
  const collapsed = withoutQuery.replace(/\/{2,}/g, '/');

  if (collapsed.length === 0 || collapsed.length > 200) {
    return null;
  }

  // Reject attack/scanner patterns
  const lower = collapsed.toLowerCase();
  if (
    lower.includes('..') ||
    lower.includes('<') ||
    lower.includes('>') ||
    lower.includes('\0') ||
    lower.includes('wp-login') ||
    lower.includes('wp-admin') ||
    lower.includes('.php') ||
    lower.includes('.env')
  ) {
    return null;
  }

  if (IGNORED_TRACK_PATH_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`))) {
    return null;
  }

  return collapsed;
}
