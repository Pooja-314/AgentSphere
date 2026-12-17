import { v4 as uuidv4 } from 'uuid';
import { Errors } from '../lib/errors';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';
import { UsageQuotaRecord } from '../store/types';

export interface QuotaCheckResult {
  quota: UsageQuotaRecord;
  warnings: string[];
}

/**
 * Concurrency-safe quota reservation.
 * Uses PostgreSQL `SELECT ... FOR UPDATE` row-level locking when DATA_BACKEND=prisma,
 * and per-tenant mutex lock in offline memory mode.
 */
export async function reserveExecutionQuota(
  organizationId: string,
  estimatedTokens = 200
): Promise<QuotaCheckResult> {
  if (pgRepo.isEnabled()) {
    try {
      const updated = await pgRepo.reserveQuotaRowLocked(organizationId, estimatedTokens);
      store.usageQuotas.set(organizationId, updated);
      const warnings: string[] = [];
      const execPct = (updated.usedExecutionsToday / updated.dailyExecutionLimit) * 100;
      const tokenPct = (updated.usedTokensMonth / updated.monthlyTokenLimit) * 100;
      const spendPct = (updated.usedSpendMonthUsd / updated.monthlySpendLimitUsd) * 100;
      if (execPct >= updated.warningThresholdPct) warnings.push(`Daily execution quota at ${Math.round(execPct)}%`);
      if (tokenPct >= updated.warningThresholdPct) warnings.push(`Monthly token quota at ${Math.round(tokenPct)}%`);
      if (spendPct >= updated.warningThresholdPct) warnings.push(`Monthly spend quota at ${Math.round(spendPct)}%`);
      return { quota: updated, warnings };
    } catch (err) {
      store.recordAudit({
        organizationId,
        action: 'QUOTA_LIMIT_EXCEEDED',
        resourceType: 'UsageQuota',
        outcome: 'DENIED',
        metadata: { error: err instanceof Error ? err.message : 'quota_exceeded' },
      });
      throw err;
    }
  }

  return store.withLock(`quota:${organizationId}`, () => {
    const quota = store.usageQuotas.get(organizationId);
    if (!quota) {
      throw Errors.notFound('Organization usage quota');
    }

    if (quota.usedExecutionsToday + 1 > quota.dailyExecutionLimit) {
      store.recordAudit({
        organizationId,
        action: 'QUOTA_LIMIT_EXCEEDED',
        resourceType: 'UsageQuota',
        outcome: 'DENIED',
        metadata: {
          limitType: 'dailyExecutionLimit',
          used: quota.usedExecutionsToday,
          limit: quota.dailyExecutionLimit,
        },
      });
      throw Errors.quotaExceeded(
        `Daily execution limit (${quota.dailyExecutionLimit}) exceeded for this organization.`
      );
    }

    if (quota.usedTokensMonth + estimatedTokens > quota.monthlyTokenLimit) {
      store.recordAudit({
        organizationId,
        action: 'QUOTA_LIMIT_EXCEEDED',
        resourceType: 'UsageQuota',
        outcome: 'DENIED',
        metadata: {
          limitType: 'monthlyTokenLimit',
          used: quota.usedTokensMonth,
          limit: quota.monthlyTokenLimit,
        },
      });
      throw Errors.quotaExceeded(
        `Monthly token limit (${quota.monthlyTokenLimit}) exceeded for this organization.`
      );
    }

    if (quota.usedSpendMonthUsd >= quota.monthlySpendLimitUsd) {
      store.recordAudit({
        organizationId,
        action: 'QUOTA_LIMIT_EXCEEDED',
        resourceType: 'UsageQuota',
        outcome: 'DENIED',
        metadata: {
          limitType: 'monthlySpendLimitUsd',
          used: quota.usedSpendMonthUsd,
          limit: quota.monthlySpendLimitUsd,
        },
      });
      throw Errors.quotaExceeded(
        `Monthly spend limit ($${quota.monthlySpendLimitUsd.toFixed(2)}) reached for this organization.`
      );
    }

    quota.usedExecutionsToday += 1;
    quota.updatedAt = new Date().toISOString();

    const warnings: string[] = [];
    const execPct = (quota.usedExecutionsToday / quota.dailyExecutionLimit) * 100;
    const tokenPct = (quota.usedTokensMonth / quota.monthlyTokenLimit) * 100;
    const spendPct = (quota.usedSpendMonthUsd / quota.monthlySpendLimitUsd) * 100;

    if (execPct >= quota.warningThresholdPct) {
      warnings.push(`Daily execution quota at ${Math.round(execPct)}%`);
    }
    if (tokenPct >= quota.warningThresholdPct) {
      warnings.push(`Monthly token quota at ${Math.round(tokenPct)}%`);
    }
    if (spendPct >= quota.warningThresholdPct) {
      warnings.push(`Monthly spend quota at ${Math.round(spendPct)}%`);
    }

    return { quota, warnings };
  });
}

export async function recordTokenUsageAndSpend(params: {
  organizationId: string;
  executionId: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number;
  isEstimated: boolean;
}): Promise<void> {
  await store.withLock(`quota:${params.organizationId}`, async () => {
    const quota = store.usageQuotas.get(params.organizationId);
    if (quota) {
      quota.usedTokensMonth += params.totalTokens;
      quota.usedSpendMonthUsd = Number((quota.usedSpendMonthUsd + params.estimatedCost).toFixed(6));
      quota.updatedAt = new Date().toISOString();
      await pgRepo.upsertUsageQuota(quota);
    }

    const id = uuidv4();
    const record = {
      id,
      organizationId: params.organizationId,
      executionId: params.executionId,
      provider: params.provider,
      model: params.model,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      totalTokens: params.totalTokens,
      estimatedCost: params.estimatedCost,
      isEstimated: params.isEstimated,
      createdAt: new Date().toISOString(),
    };
    store.tokenUsage.set(id, record);
    await pgRepo.createTokenUsage(record);
  });
}
