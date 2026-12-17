import { URL } from 'url';
import { env } from '../config/env';
import { AppError } from './errors';

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /\.internal$/i,
  /\.local$/i,
  /metadata\.google\.internal$/i,
];

/**
 * Validates outbound HTTP tool destinations against SSRF and domain allowlists.
 */
export function validateSafeExternalUrl(rawUrl: string, toolAllowedDomains?: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, 'INVALID_URL', 'Malformed URL provided to HTTP tool.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new AppError(403, 'SSRF_BLOCKED', 'Only HTTP(S) protocols are permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new AppError(
      403,
      'SSRF_BLOCKED',
      `Destination host '${host}' is blocked by SSRF protection policy.`
    );
  }

  const allowlist =
    toolAllowedDomains && toolAllowedDomains.length > 0
      ? toolAllowedDomains.map((d) => d.toLowerCase())
      : env.allowedHttpDomains;

  if (!allowlist.includes(host)) {
    throw new AppError(
      403,
      'DOMAIN_NOT_ALLOWLISTED',
      `Destination host '${host}' is not in the permitted tool allowlist.`
    );
  }

  return parsed;
}
