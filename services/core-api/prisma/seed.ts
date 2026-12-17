import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('DemoPass123!', 10);

  const mockProvider = await prisma.modelProvider.upsert({
    where: { code: 'mock' },
    update: {},
    create: {
      code: 'mock',
      name: 'AgentSphere Deterministic Offline Mock',
      isOfflineCapable: true,
      requiresApiKey: false,
      supportedModels: ['agentsphere-mock-v1', 'agentsphere-mock-fast'],
      costPer1kInput: 0.0005,
      costPer1kOutput: 0.0015,
    },
  });

  await prisma.modelProvider.upsert({
    where: { code: 'gemini' },
    update: {},
    create: {
      code: 'gemini',
      name: 'Google Gemini API (Optional)',
      isOfflineCapable: false,
      requiresApiKey: true,
      supportedModels: ['gemini-2.0-flash', 'gemini-1.5-pro'],
      costPer1kInput: 0.0001,
      costPer1kOutput: 0.0004,
    },
  });

  const owner = await prisma.user.upsert({
    where: { email: 'owner@acme.demo' },
    update: {},
    create: {
      email: 'owner@acme.demo',
      passwordHash,
      fullName: 'Elena Vance (Org Owner)',
    },
  });

  const acme = await prisma.organization.upsert({
    where: { slug: 'acme-ai-corp' },
    update: {},
    create: {
      name: 'Acme AI Corp',
      slug: 'acme-ai-corp',
      description: 'Enterprise customer support and SRE automation tenant (synthetic demo).',
    },
  });

  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: acme.id, userId: owner.id } },
    update: {},
    create: {
      organizationId: acme.id,
      userId: owner.id,
      role: 'ORGANIZATION_OWNER',
    },
  });

  await prisma.usageQuota.upsert({
    where: { organizationId: acme.id },
    update: {},
    create: {
      organizationId: acme.id,
      dailyExecutionLimit: 500,
      monthlyTokenLimit: 500000,
      monthlySpendLimitUsd: 50,
    },
  });

  await prisma.subscription.upsert({
    where: { organizationId: acme.id },
    update: {},
    create: {
      organizationId: acme.id,
      plan: 'FREE_DEMO',
      monthlyPriceUsd: 0,
      currentPeriodEnd: new Date(Date.now() + 30 * 86400000),
      isSimulated: true,
    },
  });

  await prisma.providerConfiguration.upsert({
    where: {
      organizationId_providerId: { organizationId: acme.id, providerId: mockProvider.id },
    },
    update: {},
    create: {
      organizationId: acme.id,
      providerId: mockProvider.id,
      isDefault: true,
      defaultModel: 'agentsphere-mock-v1',
    },
  });

  console.log('AgentSphere PostgreSQL synthetic seed completed successfully.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
