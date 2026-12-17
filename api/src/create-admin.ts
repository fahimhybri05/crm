import { createPrismaClient } from '@crm/db';
import { z } from 'zod';
import { hashPassword } from './auth/auth.service.js';
import { randomCode } from './auth/crypto.js';
import { SYSTEM_ACTOR } from './common/actor.js';
import { audit } from './common/audit.js';
import { loadConfig } from './config.js';

/** Creates the first Super Admin. Later users are created in the admin panel. */
const email = z.email().safeParse(process.argv[2]?.toLowerCase());
const displayName = process.argv[3];
if (!email.success || !displayName) {
  console.error('Usage: pnpm create-admin <email> "<name>"');
  process.exit(1);
}
const prisma = createPrismaClient(loadConfig().databaseUrl);
try {
  const temporaryPassword = randomCode(16);
  const passwordHash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { code: 'super_admin' } });
    if (!role) throw new Error('Run "pnpm db:seed" first.');
    const user = await tx.user.create({
      data: {
        email: email.data,
        displayName,
        passwordHash,
        mustChangePassword: true,
        createdById: SYSTEM_ACTOR.userId,
        roles: { create: { roleId: role.id } },
      },
    });
    await audit(tx, SYSTEM_ACTOR, 'user.created', 'user', user.id, { roles: ['super_admin'] });
  });
  console.info(`Temporary password: ${temporaryPassword}`);
  console.info('It is shown only once and must be changed at the first sign-in.');
} finally {
  await prisma.$disconnect();
}
