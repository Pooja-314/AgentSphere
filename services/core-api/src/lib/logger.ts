import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  level: env.nodeEnv === 'test' ? 'silent' : 'info',
  base: { service: 'core-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-api-key"]',
      '*.password',
      '*.passwordHash',
      '*.ciphertext',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
});
