import { NextFunction, Request, Response } from 'express';
import { sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { verifyAccessToken } from '../lib/jwt';
import { store } from '../store/dataStore';
import { Role } from '../store/types';

export interface AuthContext {
  userId: string;
  email: string;
  isPlatformAdmin: boolean;
  authType: 'jwt' | 'api_key';
  apiKeyScopes?: string[];
  organizationId?: string;
  role?: Role;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const apiKeyHeader = req.headers['x-api-key'] as string | undefined;

  if (apiKeyHeader) {
    const keyHash = sha256(apiKeyHeader);
    const record = Array.from(store.apiKeys.values()).find((k) => k.keyHash === keyHash);
    if (!record || record.revokedAt) {
      store.recordAudit({
        action: 'API_KEY_REJECTED',
        resourceType: 'ApiKey',
        outcome: 'DENIED',
        ipAddress: req.ip,
        correlationId: _res.locals.requestId,
        metadata: { reason: 'invalid_or_revoked' },
      });
      return next(Errors.unauthorized('Invalid or revoked API key.'));
    }
    if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
      return next(Errors.unauthorized('API key has expired.'));
    }
    record.lastUsedAt = new Date().toISOString();
    const creator = store.users.get(record.createdById);
    req.auth = {
      userId: record.createdById,
      email: creator?.email || 'api-key@agentsphere.local',
      isPlatformAdmin: false,
      authType: 'api_key',
      apiKeyScopes: record.scopes,
      organizationId: record.organizationId,
      role: 'WORKFLOW_OPERATOR',
    };
    return next();
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(Errors.unauthorized('Missing Bearer token or X-API-Key header.'));
  }

  const token = authHeader.slice(7).trim();
  try {
    const payload = verifyAccessToken(token);
    const user = store.users.get(payload.sub);
    if (!user || !user.isActive) {
      return next(Errors.unauthorized('User account is inactive or does not exist.'));
    }
    req.auth = {
      userId: user.id,
      email: user.email,
      isPlatformAdmin: user.isPlatformAdmin,
      authType: 'jwt',
    };
    return next();
  } catch {
    return next(Errors.unauthorized('Invalid or expired access token.'));
  }
}

/**
 * Verifies tenant membership server-side. Never trusts a browser-supplied tenant ID
 * without validating that the authenticated user is a member of that organization.
 */
export function requireTenant(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) return next(Errors.unauthorized());

  const requestedOrgId =
    (req.headers['x-organization-id'] as string) ||
    (req.params.orgId as string) ||
    (req.query.organizationId as string);

  // API keys are permanently bound to a single organization
  if (req.auth.authType === 'api_key') {
    if (requestedOrgId && requestedOrgId !== req.auth.organizationId) {
      store.recordAudit({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        action: 'CROSS_TENANT_API_KEY_ATTEMPT',
        resourceType: 'Organization',
        resourceId: requestedOrgId,
        outcome: 'DENIED',
        correlationId: res.locals.requestId,
        metadata: { boundOrg: req.auth.organizationId, attemptedOrg: requestedOrgId },
      });
      return next(Errors.tenantViolation('API key is not authorized for the requested organization.'));
    }
    return next();
  }

  const userMemberships = Array.from(store.members.values()).filter(
    (m) => m.userId === req.auth!.userId
  );

  if (!requestedOrgId) {
    if (userMemberships.length === 0) {
      return next(Errors.forbidden('User does not belong to any organization.'));
    }
    req.auth.organizationId = userMemberships[0].organizationId;
    req.auth.role = userMemberships[0].role;
    return next();
  }

  const membership = userMemberships.find((m) => m.organizationId === requestedOrgId);
  if (!membership) {
    store.recordAudit({
      organizationId: requestedOrgId,
      actorUserId: req.auth.userId,
      action: 'CROSS_TENANT_ACCESS_BLOCKED',
      resourceType: 'Organization',
      resourceId: requestedOrgId,
      outcome: 'DENIED',
      ipAddress: req.ip,
      correlationId: res.locals.requestId,
      metadata: { path: req.originalUrl, method: req.method },
    });
    return next(
      Errors.tenantViolation('You are not a member of the requested organization.')
    );
  }

  req.auth.organizationId = membership.organizationId;
  req.auth.role = membership.role;
  return next();
}

export function requireRoles(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return next(Errors.unauthorized());
    if (allowedRoles.includes('PLATFORM_ADMIN') && req.auth.isPlatformAdmin) {
      return next();
    }
    if (!req.auth.role || !allowedRoles.includes(req.auth.role)) {
      store.recordAudit({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        action: 'RBAC_PERMISSION_DENIED',
        resourceType: 'Endpoint',
        resourceId: req.originalUrl,
        outcome: 'DENIED',
        correlationId: res.locals.requestId,
        metadata: { userRole: req.auth.role, requiredRoles: allowedRoles },
      });
      return next(
        Errors.forbidden(`Role '${req.auth.role || 'NONE'}' is not permitted for this operation.`)
      );
    }
    return next();
  };
}

export function requireApiKeyScope(scope: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.auth?.authType === 'api_key') {
      if (!req.auth.apiKeyScopes?.includes(scope)) {
        return next(Errors.forbidden(`API key missing required scope '${scope}'.`));
      }
    }
    return next();
  };
}
