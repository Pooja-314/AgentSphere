import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../lib/jwt';
import { ok } from '../lib/response';
import { authenticate } from '../middleware/auth';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  organizationName: z.string().min(2).max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function issueSessionTokens(user: { id: string; email: string; isPlatformAdmin: boolean }, reqIp?: string, userAgent?: string, existingFamilyId?: string) {
  const familyId = existingFamilyId || uuidv4();
  const tokenId = uuidv4();
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    isPlatformAdmin: user.isPlatformAdmin,
  });
  const refreshToken = signRefreshToken({
    sub: user.id,
    familyId,
    jti: tokenId,
  });
  const now = new Date().toISOString();
  const rtRec = {
    id: tokenId,
    userId: user.id,
    tokenHash: sha256(refreshToken),
    familyId,
    userAgent,
    ipAddress: reqIp,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: now,
  };
  store.refreshTokens.set(tokenId, rtRec);
  void pgRepo.upsertRefreshToken(rtRec);
  return { accessToken, refreshToken, tokenId };
}

authRouter.post('/register', async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const email = body.email.toLowerCase().trim();
    const exists = Array.from(store.users.values()).find((u) => u.email === email);
    if (exists) {
      throw Errors.conflict('An account with this email already exists.', 'EMAIL_EXISTS');
    }

    const now = new Date().toISOString();
    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(body.password, 10);
    const user = {
      id: userId,
      email,
      passwordHash,
      fullName: body.fullName.trim(),
      isPlatformAdmin: false,
      isActive: true,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };
    store.users.set(userId, user);
    await pgRepo.upsertUser(user);

    let organization = null;
    if (body.organizationName) {
      const orgId = uuidv4();
      const slug =
        body.organizationName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '') +
        '-' +
        orgId.slice(0, 6);
      organization = {
        id: orgId,
        name: body.organizationName.trim(),
        slug,
        description: 'Organization created during onboarding.',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      store.organizations.set(orgId, organization);
      await pgRepo.upsertOrganization(organization);
      const memId = uuidv4();
      const member = {
        id: memId,
        organizationId: orgId,
        userId,
        role: 'ORGANIZATION_OWNER' as const,
        createdAt: now,
        updatedAt: now,
      };
      store.members.set(memId, member);
      await pgRepo.upsertMember(member);
      store.seedDefaultsForNewOrg(orgId);
      const q = store.usageQuotas.get(orgId);
      const s = store.subscriptions.get(orgId);
      if (q) await pgRepo.upsertUsageQuota(q);
      if (s) await pgRepo.upsertSubscription(s);
    }

    const tokens = issueSessionTokens(user, req.ip, req.headers['user-agent']);
    store.recordAudit({
      organizationId: organization?.id,
      actorUserId: user.id,
      action: 'USER_REGISTERED',
      resourceType: 'User',
      resourceId: user.id,
      outcome: 'SUCCESS',
      ipAddress: req.ip,
      correlationId: res.locals.requestId,
      metadata: { email: user.email },
    });

    return ok(
      res,
      {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          isPlatformAdmin: user.isPlatformAdmin,
        },
        organization,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
      201
    );
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const email = body.email.toLowerCase().trim();
    const user = Array.from(store.users.values()).find((u) => u.email === email);
    if (!user || !user.isActive) {
      throw Errors.unauthorized('Invalid email or password.');
    }
    const valid = await bcrypt.compare(body.password, user.passwordHash);
    if (!valid) {
      store.recordAudit({
        actorUserId: user.id,
        action: 'LOGIN_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        outcome: 'DENIED',
        ipAddress: req.ip,
        correlationId: res.locals.requestId,
        metadata: { email },
      });
      throw Errors.unauthorized('Invalid email or password.');
    }

    user.lastLoginAt = new Date().toISOString();
    const tokens = issueSessionTokens(user, req.ip, req.headers['user-agent']);

    const memberships = Array.from(store.members.values())
      .filter((m) => m.userId === user.id)
      .map((m) => ({
        organizationId: m.organizationId,
        role: m.role,
        organization: store.organizations.get(m.organizationId),
      }));

    store.recordAudit({
      organizationId: memberships[0]?.organizationId,
      actorUserId: user.id,
      action: 'USER_LOGIN',
      resourceType: 'User',
      resourceId: user.id,
      outcome: 'SUCCESS',
      ipAddress: req.ip,
      correlationId: res.locals.requestId,
      metadata: { email: user.email },
    });

    return ok(res, {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isPlatformAdmin: user.isPlatformAdmin,
      },
      memberships,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/refresh', (req, res, next) => {
  try {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      throw Errors.unauthorized('Invalid or expired refresh token.');
    }

    const stored = store.refreshTokens.get(payload.jti);
    if (!stored || stored.tokenHash !== sha256(refreshToken)) {
      throw Errors.unauthorized('Refresh token not recognized.');
    }

    // Reuse detection: if already revoked, revoke entire token family!
    if (stored.revokedAt) {
      const now = new Date().toISOString();
      for (const rt of store.refreshTokens.values()) {
        if (rt.familyId === stored.familyId && !rt.revokedAt) {
          rt.revokedAt = now;
        }
      }
      store.recordAudit({
        actorUserId: stored.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resourceType: 'RefreshToken',
        resourceId: stored.familyId,
        outcome: 'DENIED',
        correlationId: res.locals.requestId,
        metadata: { familyId: stored.familyId },
      });
      throw Errors.unauthorized('Refresh token reuse detected. All sessions in family revoked.');
    }

    const user = store.users.get(stored.userId);
    if (!user || !user.isActive) {
      throw Errors.unauthorized('User inactive.');
    }

    const nextTokens = issueSessionTokens(user, req.ip, req.headers['user-agent'], stored.familyId);
    stored.revokedAt = new Date().toISOString();
    stored.replacedById = nextTokens.tokenId;

    return ok(res, {
      accessToken: nextTokens.accessToken,
      refreshToken: nextTokens.refreshToken,
    });
  } catch (err) {
    return next(err);
  }
});

authRouter.post('/logout', authenticate, (req, res) => {
  const { refreshToken } = (req.body || {}) as { refreshToken?: string };
  const now = new Date().toISOString();
  if (refreshToken) {
    const hash = sha256(refreshToken);
    for (const rt of store.refreshTokens.values()) {
      if (rt.tokenHash === hash && rt.userId === req.auth!.userId) {
        rt.revokedAt = now;
      }
    }
  } else {
    for (const rt of store.refreshTokens.values()) {
      if (rt.userId === req.auth!.userId && !rt.revokedAt) {
        rt.revokedAt = now;
      }
    }
  }
  return ok(res, { loggedOut: true });
});

authRouter.get('/me', authenticate, (req, res, next) => {
  const user = store.users.get(req.auth!.userId);
  if (!user) return next(Errors.notFound('User'));
  const memberships = Array.from(store.members.values())
    .filter((m) => m.userId === user.id)
    .map((m) => ({
      organizationId: m.organizationId,
      role: m.role,
      organization: store.organizations.get(m.organizationId),
    }));
  const activeSessions = Array.from(store.refreshTokens.values())
    .filter((rt) => rt.userId === user.id && !rt.revokedAt)
    .map((rt) => ({
      id: rt.id,
      userAgent: rt.userAgent,
      ipAddress: rt.ipAddress,
      createdAt: rt.createdAt,
      expiresAt: rt.expiresAt,
    }));

  return ok(res, {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      isPlatformAdmin: user.isPlatformAdmin,
      lastLoginAt: user.lastLoginAt,
    },
    memberships,
    activeSessions,
  });
});
