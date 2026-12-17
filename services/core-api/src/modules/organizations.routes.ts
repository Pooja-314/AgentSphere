import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { generateSecureToken, sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { ok } from '../lib/response';
import { authenticate, requireRoles, requireTenant } from '../middleware/auth';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';
import { Role } from '../store/types';

export const organizationsRouter = Router();

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().default(''),
});

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR']),
});

organizationsRouter.use(authenticate);

organizationsRouter.get('/', (req, res) => {
  const memberships = Array.from(store.members.values()).filter(
    (m) => m.userId === req.auth!.userId
  );
  const orgs = memberships
    .map((m) => {
      const org = store.organizations.get(m.organizationId);
      return org ? { ...org, role: m.role } : null;
    })
    .filter(Boolean);
  return ok(res, orgs);
});

organizationsRouter.post('/', async (req, res, next) => {
  try {
    const body = createOrgSchema.parse(req.body);
    const now = new Date().toISOString();
    const orgId = uuidv4();
    const slug =
      body.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') +
      '-' +
      orgId.slice(0, 6);

    const org = {
      id: orgId,
      name: body.name.trim(),
      slug,
      description: body.description,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    store.organizations.set(orgId, org);
    await pgRepo.upsertOrganization(org);

    const memId = uuidv4();
    const mem = {
      id: memId,
      organizationId: orgId,
      userId: req.auth!.userId,
      role: 'ORGANIZATION_OWNER' as const,
      createdAt: now,
      updatedAt: now,
    };
    store.members.set(memId, mem);
    await pgRepo.upsertMember(mem);

    store.seedDefaultsForNewOrg(orgId);
    const q = store.usageQuotas.get(orgId);
    const s = store.subscriptions.get(orgId);
    if (q) await pgRepo.upsertUsageQuota(q);
    if (s) await pgRepo.upsertSubscription(s);
    for (const t of store.tools.values()) {
      if (t.organizationId === orgId) await pgRepo.upsertTool(t);
    }
    store.recordAudit({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'ORGANIZATION_CREATED',
      resourceType: 'Organization',
      resourceId: orgId,
      outcome: 'SUCCESS',
      correlationId: res.locals.requestId,
      metadata: { name: org.name },
    });

    return ok(res, { ...org, role: 'ORGANIZATION_OWNER' }, 201);
  } catch (err) {
    return next(err);
  }
});

organizationsRouter.get('/current', requireTenant, (req, res, next) => {
  const org = store.organizations.get(req.auth!.organizationId!);
  if (!org) return next(Errors.notFound('Organization'));
  return ok(res, { ...org, role: req.auth!.role });
});

organizationsRouter.get('/members', requireTenant, (req, res) => {
  const orgId = req.auth!.organizationId!;
  const members = Array.from(store.members.values())
    .filter((m) => m.organizationId === orgId)
    .map((m) => {
      const user = store.users.get(m.userId);
      return {
        id: m.id,
        userId: m.userId,
        role: m.role,
        email: user?.email,
        fullName: user?.fullName,
        createdAt: m.createdAt,
      };
    });
  const invitations = Array.from(store.invitations.values())
    .filter((i) => i.organizationId === orgId)
    .map(({ tokenHash: _th, ...rest }) => rest);
  return ok(res, { members, invitations });
});

organizationsRouter.post(
  '/invitations',
  requireTenant,
  requireRoles('ORGANIZATION_OWNER'),
  (req, res, next) => {
    try {
      const body = inviteSchema.parse(req.body);
      const orgId = req.auth!.organizationId!;
      const rawToken = generateSecureToken('inv_');
      const now = new Date().toISOString();
      const inv = {
        id: uuidv4(),
        organizationId: orgId,
        email: body.email.toLowerCase(),
        role: body.role as Role,
        tokenHash: sha256(rawToken),
        status: 'PENDING' as const,
        invitedById: req.auth!.userId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        createdAt: now,
      };
      store.invitations.set(inv.id, inv);
      store.recordAudit({
        organizationId: orgId,
        actorUserId: req.auth!.userId,
        action: 'MEMBER_INVITED',
        resourceType: 'Invitation',
        resourceId: inv.id,
        outcome: 'SUCCESS',
        correlationId: res.locals.requestId,
        metadata: { email: inv.email, role: inv.role },
      });
      return ok(
        res,
        {
          id: inv.id,
          email: inv.email,
          role: inv.role,
          status: inv.status,
          expiresAt: inv.expiresAt,
          inviteToken: rawToken,
        },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

organizationsRouter.post('/invitations/accept', (req, res, next) => {
  try {
    const { inviteToken } = z.object({ inviteToken: z.string().min(8) }).parse(req.body);
    const hash = sha256(inviteToken);
    const inv = Array.from(store.invitations.values()).find((i) => i.tokenHash === hash);
    if (!inv || inv.status !== 'PENDING') {
      throw Errors.badRequest('Invalid or already used invitation token.');
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      inv.status = 'EXPIRED';
      throw Errors.badRequest('Invitation has expired.');
    }
    const existing = Array.from(store.members.values()).find(
      (m) => m.organizationId === inv.organizationId && m.userId === req.auth!.userId
    );
    if (!existing) {
      const mId = uuidv4();
      const now = new Date().toISOString();
      store.members.set(mId, {
        id: mId,
        organizationId: inv.organizationId,
        userId: req.auth!.userId,
        role: inv.role,
        createdAt: now,
        updatedAt: now,
      });
    }
    inv.status = 'ACCEPTED';
    inv.acceptedAt = new Date().toISOString();
    return ok(res, { organizationId: inv.organizationId, role: inv.role, accepted: true });
  } catch (err) {
    return next(err);
  }
});

organizationsRouter.patch(
  '/members/:memberId',
  requireTenant,
  requireRoles('ORGANIZATION_OWNER'),
  (req, res, next) => {
    try {
      const { role } = z
        .object({
          role: z.enum(['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR']),
        })
        .parse(req.body);
      const member = store.members.get(String(req.params.memberId));
      if (!member || member.organizationId !== req.auth!.organizationId) {
        throw Errors.notFound('Organization member');
      }
      member.role = role;
      member.updatedAt = new Date().toISOString();
      return ok(res, member);
    } catch (err) {
      return next(err);
    }
  }
);
