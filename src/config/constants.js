export const API_PREFIX = '/api/v1';

export const ACCESS_TOKEN_COOKIE_NAME = 'portfolio_access_token';
export const REFRESH_TOKEN_COOKIE_NAME = 'portfolio_refresh_token';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const ACCOUNT_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_ACTIVE_REFRESH_TOKENS = 5;

export const BODY_LIMIT_BYTES = 10 * 1024; // 10 KB

export const DEFAULT_STATUS = Object.freeze({
  currentCompany: 'Acore IT Hub Pvt Ltd',
  currentRole: 'Software Engineer',
  openToWork: true,
  openToWorkText: 'I am looking for a new opportunity.',
});

export const CSRF_HEADER_NAME = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'XMLHttpRequest';

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'throwawaymail.com',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'dispostable.com',
  'fakeinbox.com',
]);

export const TRACK_BODY_LIMIT_BYTES = 2 * 1024; // 2 KB
export const SESSION_INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_HEARTBEAT_DURATION_SECONDS = 30 * 60; // 30 minutes
export const LIVE_VISITORS_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_IP_HISTORY_ENTRIES = 5;
export const IGNORED_TRACK_PATH_PREFIXES = ['/api', '/admin', '/_next', '/.well-known'];
