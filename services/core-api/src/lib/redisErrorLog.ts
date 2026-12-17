// Safe logging fields for Redis / ioredis / BullMQ errors.
// Their messages, stacks and `command.args` can contain AUTH credentials, so only an allowlisted
// error name and code are ever logged — never err.message, err.stack, args or URLs.

const SAFE_CODES = new Set([
  // Redis replies (first word of the reply; the rest of the message is not logged)
  'WRONGPASS', 'NOAUTH', 'NOPERM', 'LOADING', 'READONLY', 'OOM', 'BUSY', 'MASTERDOWN', 'CLUSTERDOWN',
  // Network / DNS
  'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH',
  'ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'ESERVFAIL', 'EREFUSED',
  // TLS
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_TLS_HANDSHAKE_TIMEOUT',
]);

export function safeRedisErrorFields(err: unknown): { errorName: string; errorCode: string } {
  const e = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof e.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error';
  const replyWord = typeof e.message === 'string' ? e.message.split(/\s/, 1)[0] : '';
  const candidate = typeof e.code === 'string' ? e.code : replyWord;
  return { errorName: name, errorCode: SAFE_CODES.has(candidate) ? candidate : 'UNKNOWN' };
}
