import crypto from 'crypto';
import { env } from '../config/env';

function getKeyBuffer(): Buffer {
  const hex = env.encryptionKeyHex;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  return crypto.createHash('sha256').update(hex).digest();
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function encryptSecret(plaintext: string): EncryptedPayload {
  const key = getKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptSecret(payload: EncryptedPayload): string {
  const key = getKeyBuffer();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function generateSecureToken(prefix = ''): string {
  return `${prefix}${crypto.randomBytes(32).toString('hex')}`;
}

export function redactSecrets(input: unknown): unknown {
  if (typeof input === 'string') {
    return input
      .replace(/(ags_[a-zA-Z0-9_-]{12,})/g, '[REDACTED_API_KEY]')
      .replace(/(AIza[0-9A-Za-z_-]{20,})/g, '[REDACTED_GEMINI_KEY]')
      .replace(/(Bearer\s+[A-Za-z0-9\-_.]+)/gi, 'Bearer [REDACTED]');
  }
  if (Array.isArray(input)) return input.map(redactSecrets);
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/secret|password|token|apikey|api_key|authorization/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return input;
}
