import { PrismaClient } from '@prisma/client';
import { env } from '../config/env';

let prismaInstance: PrismaClient | null = null;

export function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    // directUrl (owner role) is only for `prisma migrate`; runtime services get DATABASE_URL alone.
    process.env.DIRECT_URL ||= process.env.DATABASE_URL;
    prismaInstance = new PrismaClient({
      log: env.nodeEnv === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return prismaInstance;
}

export async function disconnectPrisma(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}

export type PrismaTx = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

/**
 * Executes a Prisma interactive transaction with PostgreSQL RLS tenant context set via SET LOCAL.
 * SET LOCAL automatically resets when the transaction ends, preventing connection-pool tenant leakage.
 */
export async function withTenantTransaction<T>(
  organizationId: string,
  fn: (tx: PrismaTx) => Promise<T>,
  client?: PrismaClient
): Promise<T> {
  const prisma = client ?? getPrisma();
  return prisma.$transaction(
    async (tx: PrismaTx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.current_tenant_id', $1, true)`,
        organizationId
      );
      return fn(tx);
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

/**
 * Verifies PostgreSQL connectivity at startup. Fails fast if DATA_BACKEND=prisma and DB is down.
 */
export async function verifyDatabaseConnectionOrThrow(): Promise<void> {
  if (env.dataBackend !== 'prisma') return;
  if (!env.databaseUrl) {
    throw new Error(
      'FATAL: DATA_BACKEND=prisma is configured, but DATABASE_URL is missing.'
    );
  }
  const prisma = getPrisma();
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
}

export async function checkDatabaseHealth(): Promise<{ status: string; backend: string }> {
  if (env.dataBackend === 'memory') {
    return { status: 'ok', backend: 'memory-offline' };
  }
  try {
    const prisma = getPrisma();
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', backend: 'postgresql' };
  } catch {
    return { status: 'unavailable', backend: 'postgresql' };
  }
}
