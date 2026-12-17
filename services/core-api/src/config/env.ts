import dotenv from 'dotenv';
dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || process.env.CORE_API_PORT || 4000),
  offlineDemoMode: (process.env.OFFLINE_DEMO_MODE ?? 'true') === 'true',
  databaseUrl: process.env.DATABASE_URL || '',
  directUrl: process.env.DIRECT_URL || process.env.DATABASE_URL || '',
  dataBackend: (process.env.DATA_BACKEND || (process.env.DATABASE_URL ? 'prisma' : 'memory')) as
    | 'prisma'
    | 'memory',
  redisUrl: process.env.REDIS_URL || '',
  // Comma-separated allowed browser origins; empty reflects any origin (local dev).
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
  inferenceGatewayUrl: process.env.INFERENCE_GATEWAY_URL || 'http://localhost:8000',
  serviceAuthToken:
    process.env.SERVICE_AUTH_TOKEN || 'agentsphere_internal_service_token_change_me',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ||
    'dev_access_secret_replace_in_production_64_chars_minimum_00000001',
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET ||
    'dev_refresh_secret_replace_in_production_64_chars_minimum_0000002',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  encryptionKeyHex:
    process.env.ENCRYPTION_KEY ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  approvalExpirationMinutes: Number(process.env.APPROVAL_EXPIRATION_MINUTES || 30),
  defaultMaxSteps: Number(process.env.DEFAULT_MAX_STEPS || 10),
  defaultMaxTokensPerExecution: Number(process.env.DEFAULT_MAX_TOKENS_PER_EXECUTION || 8000),
  defaultExecutionTimeoutMs: Number(process.env.DEFAULT_EXECUTION_TIMEOUT_MS || 60000),
  allowedHttpDomains: (
    process.env.HTTP_TOOL_ALLOWED_DOMAINS || 'api.example.com,jsonplaceholder.typicode.com'
  )
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean),
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 300),
};
