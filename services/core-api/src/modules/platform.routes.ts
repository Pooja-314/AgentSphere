import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { encryptSecret, generateSecureToken, sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { checkGatewayHealth } from '../lib/gatewayClient';
import { checkDatabaseHealth } from '../lib/prisma';
import { ok, paginate } from '../lib/response';
import { authenticate, requireRoles, requireTenant } from '../middleware/auth';
import { checkRedisHealth } from '../queues/workerQueue';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';
import { SubscriptionPlan } from '../store/types';

export const platformRouter = Router();

// ==================== HEALTH & READINESS (PUBLIC) ====================

platformRouter.get('/health', (_req, res) => {
  return ok(res, {
    status: 'ok',
    service: 'core-api',
    timestamp: new Date().toISOString(),
  });
});

platformRouter.get('/ready', async (_req, res) => {
  const [db, redis, gateway] = await Promise.all([
    checkDatabaseHealth(),
    checkRedisHealth(),
    checkGatewayHealth(),
  ]);
  return ok(res, {
    status: db.status === 'ok' ? 'ready' : 'degraded',
    dependencies: { database: db, redis, inferenceGateway: gateway },
    timestamp: new Date().toISOString(),
  });
});

// ==================== PROVIDERS ====================

platformRouter.get('/providers', authenticate, requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const providers = Array.from(store.modelProviders.values());
  const configs = Array.from(store.providerConfigs.values()).filter(
    (c) => c.organizationId === orgId
  );
  const secrets = Array.from(store.secrets.values())
    .filter((s) => s.organizationId === orgId)
    .map((s) => ({ id: s.id, name: s.name, keyVersion: s.keyVersion, updatedAt: s.updatedAt }));
  return ok(res, { providers, configurations: configs, configuredSecrets: secrets });
});

platformRouter.put(
  '/providers/:providerCode',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const code = String(req.params.providerCode);
      if (!store.modelProviders.has(code)) {
        throw Errors.notFound('Model provider');
      }
      const body = z
        .object({
          isDefault: z.boolean().optional(),
          fallbackProvider: z.string().nullable().optional(),
          defaultModel: z.string().min(2).max(100),
          timeoutMs: z.number().int().min(1000).max(60000).default(15000),
          maxRetries: z.number().int().min(0).max(5).default(2),
          isEnabled: z.boolean().default(true),
          apiKey: z.string().min(8).optional(),
        })
        .parse(req.body);

      const orgId = req.auth!.organizationId!;
      const now = new Date().toISOString();

      let secretName: string | undefined;
      if (body.apiKey) {
        secretName = `provider_${code}_api_key`;
        const enc = encryptSecret(body.apiKey);
        const existingSecret = Array.from(store.secrets.values()).find(
          (s) => s.organizationId === orgId && s.name === secretName
        );
        if (existingSecret) {
          Object.assign(existingSecret, enc, {
            keyVersion: existingSecret.keyVersion + 1,
            updatedAt: now,
          });
        } else {
          const sid = uuidv4();
          store.secrets.set(sid, {
            id: sid,
            organizationId: orgId,
            name: secretName,
            ...enc,
            keyVersion: 1,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      if (body.isDefault) {
        for (const cfg of store.providerConfigs.values()) {
          if (cfg.organizationId === orgId) cfg.isDefault = false;
        }
      }

      let cfg = Array.from(store.providerConfigs.values()).find(
        (c) => c.organizationId === orgId && c.providerCode === code
      );
      if (cfg) {
        cfg.isDefault = body.isDefault ?? cfg.isDefault;
        cfg.fallbackProvider =
          body.fallbackProvider === null ? undefined : (body.fallbackProvider ?? cfg.fallbackProvider);
        cfg.defaultModel = body.defaultModel;
        cfg.timeoutMs = body.timeoutMs;
        cfg.maxRetries = body.maxRetries;
        cfg.isEnabled = body.isEnabled;
        if (secretName) cfg.secretName = secretName;
        cfg.updatedAt = now;
      } else {
        const createdCfg = {
          id: uuidv4(),
          organizationId: orgId,
          providerCode: code,
          isDefault: Boolean(body.isDefault),
          fallbackProvider: body.fallbackProvider || undefined,
          defaultModel: body.defaultModel,
          timeoutMs: body.timeoutMs,
          maxRetries: body.maxRetries,
          secretName,
          isEnabled: body.isEnabled,
          updatedAt: now,
        };
        store.providerConfigs.set(createdCfg.id, createdCfg);
        cfg = createdCfg;
      }

      const savedCfg = cfg!;
      store.recordAudit({
        organizationId: orgId,
        actorUserId: req.auth!.userId,
        action: 'PROVIDER_CONFIG_UPDATED',
        resourceType: 'ProviderConfiguration',
        resourceId: savedCfg.id,
        outcome: 'SUCCESS',
        correlationId: res.locals.requestId,
        metadata: { providerCode: code, secretUpdated: Boolean(body.apiKey) },
      });

      return ok(res, savedCfg);
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== USAGE & QUOTAS ====================

platformRouter.get('/usage/summary', authenticate, requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const quota = store.usageQuotas.get(orgId);
  const execs = Array.from(store.executions.values()).filter((e) => e.organizationId === orgId);
  const usageRows = Array.from(store.tokenUsage.values()).filter(
    (u) => u.organizationId === orgId
  );

  const byProvider: Record<string, { tokens: number; cost: number; calls: number }> = {};
  for (const row of usageRows) {
    if (!byProvider[row.provider]) {
      byProvider[row.provider] = { tokens: 0, cost: 0, calls: 0 };
    }
    byProvider[row.provider].tokens += row.totalTokens;
    byProvider[row.provider].cost = Number(
      (byProvider[row.provider].cost + row.estimatedCost).toFixed(6)
    );
    byProvider[row.provider].calls += 1;
  }

  return ok(res, {
    quota,
    stats: {
      totalExecutions: execs.length,
      completedExecutions: execs.filter((e) => e.status === 'COMPLETED').length,
      failedExecutions: execs.filter((e) =>
        ['FAILED', 'TIMED_OUT', 'LIMIT_EXCEEDED'].includes(e.status)
      ).length,
      waitingForApproval: execs.filter((e) => e.status === 'WAITING_FOR_APPROVAL').length,
      totalTokens: usageRows.reduce((s, r) => s + r.totalTokens, 0),
      totalInputTokens: usageRows.reduce((s, r) => s + r.inputTokens, 0),
      totalOutputTokens: usageRows.reduce((s, r) => s + r.outputTokens, 0),
      estimatedCostUsd: Number(
        usageRows.reduce((s, r) => s + r.estimatedCost, 0).toFixed(6)
      ),
    },
    byProvider,
    recentUsage: usageRows.slice(-25).reverse(),
  });
});

platformRouter.patch(
  '/usage/quota',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER'),
  (req, res, next) => {
    try {
      const orgId = req.auth!.organizationId!;
      const quota = store.usageQuotas.get(orgId);
      if (!quota) throw Errors.notFound('Usage quota');
      const patch = z
        .object({
          dailyExecutionLimit: z.number().int().min(1).max(100000).optional(),
          monthlyTokenLimit: z.number().int().min(100).max(100_000_000).optional(),
          monthlySpendLimitUsd: z.number().min(0.01).max(100000).optional(),
          storageLimitMb: z.number().int().min(10).max(100000).optional(),
          warningThresholdPct: z.number().int().min(50).max(99).optional(),
        })
        .parse(req.body);

      Object.assign(quota, patch, { updatedAt: new Date().toISOString() });
      void pgRepo.upsertUsageQuota(quota);
      store.recordAudit({
        organizationId: orgId,
        actorUserId: req.auth!.userId,
        action: 'USAGE_QUOTA_UPDATED',
        resourceType: 'UsageQuota',
        resourceId: orgId,
        outcome: 'SUCCESS',
        correlationId: res.locals.requestId,
        metadata: patch,
      });
      return ok(res, quota);
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== BILLING SIMULATION ====================

const PLAN_CONFIG: Record<
  SubscriptionPlan,
  { price: number; dailyExec: number; monthlyTokens: number; monthlySpend: number }
> = {
  FREE_DEMO: { price: 0, dailyExec: 500, monthlyTokens: 500_000, monthlySpend: 50 },
  STARTER_SIM: { price: 49, dailyExec: 2500, monthlyTokens: 2_500_000, monthlySpend: 250 },
  ENTERPRISE_SIM: { price: 299, dailyExec: 25000, monthlyTokens: 25_000_000, monthlySpend: 2500 },
};

platformRouter.get('/billing', authenticate, requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const subscription = store.subscriptions.get(orgId);
  const invoices = Array.from(store.billingRecords.values())
    .filter((b) => b.organizationId === orgId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok(res, {
    simulationNotice: 'Billing is simulated only. No real payment processing occurs.',
    subscription,
    invoices,
    availablePlans: PLAN_CONFIG,
  });
});

platformRouter.post(
  '/billing/subscription',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER'),
  (req, res, next) => {
    try {
      const { plan } = z
        .object({ plan: z.enum(['FREE_DEMO', 'STARTER_SIM', 'ENTERPRISE_SIM']) })
        .parse(req.body);
      const orgId = req.auth!.organizationId!;
      const cfg = PLAN_CONFIG[plan];
      const now = new Date().toISOString();
      const sub = store.subscriptions.get(orgId)!;
      sub.plan = plan;
      sub.monthlyPriceUsd = cfg.price;
      sub.updatedAt = now;

      const quota = store.usageQuotas.get(orgId);
      if (quota) {
        quota.dailyExecutionLimit = cfg.dailyExec;
        quota.monthlyTokenLimit = cfg.monthlyTokens;
        quota.monthlySpendLimitUsd = cfg.monthlySpend;
        quota.updatedAt = now;
      }

      const invId = uuidv4();
      const invoice = {
        id: invId,
        organizationId: orgId,
        invoiceNumber: `SIM-INV-${Date.now().toString().slice(-6)}`,
        periodLabel: `${now.slice(0, 7)} Plan Change (${plan})`,
        amountUsd: cfg.price,
        tokenCount: quota?.usedTokensMonth || 0,
        executionCount: quota?.usedExecutionsToday || 0,
        status: 'SIMULATED_PAID' as const,
        isSimulated: true as const,
        createdAt: now,
      };
      store.billingRecords.set(invId, invoice);

      return ok(res, { subscription: sub, invoice });
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== SCOPED API KEYS ====================

platformRouter.get('/api-keys', authenticate, requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const keys = Array.from(store.apiKeys.values())
    .filter((k) => k.organizationId === orgId)
    .map(({ keyHash: _h, ...safe }) => safe);
  return ok(res, keys);
});

platformRouter.post(
  '/api-keys',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const body = z
        .object({
          name: z.string().min(2).max(100),
          scopes: z
            .array(z.enum(['executions:run', 'knowledge:read', 'agents:read']))
            .min(1)
            .default(['executions:run', 'knowledge:read']),
          expiresInDays: z.number().int().min(1).max(365).optional(),
        })
        .parse(req.body);

      const rawKey = generateSecureToken('ags_');
      const now = new Date().toISOString();
      const rec = {
        id: uuidv4(),
        organizationId: req.auth!.organizationId!,
        createdById: req.auth!.userId,
        name: body.name,
        keyPrefix: rawKey.slice(0, 12),
        keyHash: sha256(rawKey),
        scopes: body.scopes,
        expiresAt: body.expiresInDays
          ? new Date(Date.now() + body.expiresInDays * 86400000).toISOString()
          : undefined,
        createdAt: now,
      };
      store.apiKeys.set(rec.id, rec);
      void pgRepo.upsertApiKey(rec);

      store.recordAudit({
        organizationId: rec.organizationId,
        actorUserId: req.auth!.userId,
        action: 'API_KEY_CREATED',
        resourceType: 'ApiKey',
        resourceId: rec.id,
        outcome: 'SUCCESS',
        correlationId: res.locals.requestId,
        metadata: { name: rec.name, scopes: rec.scopes },
      });

      const { keyHash: _h, ...safe } = rec;
      return ok(res, { ...safe, plainTextKey: rawKey }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

platformRouter.delete(
  '/api-keys/:id',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    const key = store.apiKeys.get(String(req.params.id));
    if (!key || key.organizationId !== req.auth!.organizationId) {
      return next(Errors.notFound('API key'));
    }
    key.revokedAt = new Date().toISOString();
    return ok(res, { revoked: true, id: key.id });
  }
);

// ==================== AUDIT LOGS & RELEASES ====================

platformRouter.get(
  '/audit-logs',
  authenticate,
  requireTenant,
  requireRoles('ORGANIZATION_OWNER', 'AUDITOR', 'PLATFORM_ADMIN'),
  (req, res) => {
    const orgId = req.auth!.organizationId!;
    let logs = store.auditLogs.filter((l) => l.organizationId === orgId);
    if (req.query.action) logs = logs.filter((l) => l.action === req.query.action);
    if (req.query.outcome) logs = logs.filter((l) => l.outcome === req.query.outcome);
    const paged = paginate(logs, Number(req.query.page), Number(req.query.pageSize));
    return ok(res, paged.items, 200, paged.meta);
  }
);

platformRouter.get('/releases', authenticate, requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const items = Array.from(store.releaseRecords.values())
    .filter((r) => r.organizationId === orgId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok(res, items);
});

// ==================== PLATFORM ADMINISTRATION (RESTRICTED FROM TENANT CONTENT) ====================

platformRouter.get(
  '/admin/overview',
  authenticate,
  requireRoles('PLATFORM_ADMIN'),
  async (_req, res) => {
    const [db, redis, gateway] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
      checkGatewayHealth(),
    ]);

    // Strictly aggregate metadata only — never expose tenant document text or prompt contents
    const tenantSummaries = Array.from(store.organizations.values()).map((org) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      isActive: org.isActive,
      memberCount: Array.from(store.members.values()).filter((m) => m.organizationId === org.id)
        .length,
      agentCount: Array.from(store.agents.values()).filter(
        (a) => a.organizationId === org.id && !a.deletedAt
      ).length,
      executionCount: Array.from(store.executions.values()).filter(
        (e) => e.organizationId === org.id
      ).length,
      quota: store.usageQuotas.get(org.id),
      subscription: store.subscriptions.get(org.id),
    }));

    return ok(res, {
      platformHealth: { database: db, redis, inferenceGateway: gateway },
      totals: {
        organizations: store.organizations.size,
        users: store.users.size,
        totalExecutions: store.executions.size,
        pendingApprovals: Array.from(store.approvalRequests.values()).filter(
          (a) => a.status === 'PENDING'
        ).length,
      },
      tenants: tenantSummaries,
    });
  }
);
