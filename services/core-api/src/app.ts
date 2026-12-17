import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { requestIdMiddleware } from './middleware/requestId';
import { agentsRouter, promptsRouter } from './modules/agents.routes';
import { authRouter } from './modules/auth.routes';
import { approvalsRouter, executionsRouter } from './modules/executions.routes';
import { knowledgeRouter } from './modules/knowledge.routes';
import { organizationsRouter } from './modules/organizations.routes';
import { platformRouter } from './modules/platform.routes';
import { toolsRouter, workflowsRouter } from './modules/tools.routes';
import { openApiSpec } from './openapi/spec';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(requestIdMiddleware);

  if (env.nodeEnv !== 'test') {
    app.use(
      '/api/v1',
      rateLimit({
        windowMs: env.rateLimitWindowMs,
        max: env.rateLimitMaxRequests,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          success: false,
          error: { code: 'RATE_LIMITED', message: 'Too many requests; please retry shortly.' },
        },
      })
    );
  }

  // OpenAPI & Swagger UI
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Root health alias
  app.get('/health', (_req, res) =>
    res.json({ success: true, data: { status: 'ok', service: 'core-api' } })
  );

  // Versioned REST API (/api/v1)
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/organizations', organizationsRouter);
  app.use('/api/v1/agents', agentsRouter);
  app.use('/api/v1/prompts', promptsRouter);
  app.use('/api/v1/tools', toolsRouter);
  app.use('/api/v1/workflows', workflowsRouter);
  app.use('/api/v1/knowledge', knowledgeRouter);
  app.use('/api/v1/executions', executionsRouter);
  app.use('/api/v1/approvals', approvalsRouter);
  app.use('/api/v1', platformRouter);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'ROUTE_NOT_FOUND', message: 'API endpoint not found.' },
      requestId: res.locals.requestId,
    });
  });

  app.use(errorHandler);
  return app;
}
