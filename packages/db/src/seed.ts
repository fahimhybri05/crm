import {
  DEFAULT_LEAD_STATUSES,
  DEFAULT_ORDER_STATUSES,
  DEFAULT_ROLES,
  DEFAULT_STATUS_STEPS,
  INITIAL_POLICY,
} from '@crm/domain';
import type { PrismaClient } from './client.js';

export const SYSTEM_USER_ID = '00000000-0000-7000-8000-000000000001';

const AGENTS = ['SAIFUL', 'KM', 'SADMAN', 'TAMIM', 'AMAN', 'ABED'];

const SOURCES = [
  { code: 'SALES_CALL', name: 'Sales call' },
  { code: 'FACEBOOK', name: 'Facebook' },
  { code: 'REFERRAL', name: 'Referral' },
  { code: 'WEBSITE', name: 'Website' },
];

interface ProductSeed {
  code: string;
  name: string;
  category: string;
  speedMbps?: number;
  /** Mobile plans have no fixed value: their amounts are typed per order line (spec §17 G10). */
  commissionMode?: 'manual';
  aliases: string[];
}

const PRODUCTS: ProductSeed[] = [
  {
    code: 'INTERNET_100',
    name: 'Internet 100 Mbps',
    category: 'internet',
    speedMbps: 100,
    aliases: ['100 MBPS'],
  },
  {
    code: 'INTERNET_500',
    name: 'Internet 500 Mbps',
    category: 'internet',
    speedMbps: 500,
    aliases: ['500 MBPS'],
  },
  {
    code: 'INTERNET_1000',
    name: 'Internet 1 Gig',
    category: 'internet',
    speedMbps: 1000,
    aliases: ['1 GIG'],
  },
  {
    code: 'INTERNET_1500',
    name: 'Internet 1.5 Gig',
    category: 'internet',
    speedMbps: 1500,
    aliases: ['1.5GIG'],
  },
  {
    code: 'INTERNET_2000',
    name: 'Internet 2 Gig',
    category: 'internet',
    speedMbps: 2000,
    aliases: ['2 GIG'],
  },
  {
    code: 'HOME_5G',
    name: '5G Home Internet',
    category: '5g',
    aliases: ['5G', '5G HOME INTERNET'],
  },
  {
    code: 'BUSINESS_WEST',
    name: 'West Business Internet',
    category: 'business',
    aliases: ['WEST BUSINESS INTERNET'],
  },
  { code: 'TV_ESSENTIAL', name: 'TV Essential', category: 'tv', aliases: ['ESSENTIAL'] },
  { code: 'TV_PLUS', name: 'TV Plus', category: 'tv', aliases: ['PLUS'] },
  { code: 'TV_ULTIMATE', name: 'TV Ultimate', category: 'tv', aliases: ['ULTIMATE'] },
  { code: 'STREAMSAVER', name: 'StreamSaver', category: 'tv', aliases: ['STREAMSAVER'] },
  { code: 'APPLE_TV', name: 'Apple TV', category: 'tv', aliases: ['APPTV'] },
  {
    code: 'HOME_SECURITY',
    name: 'Home Security',
    category: 'security',
    aliases: ['HOME SECURITY'],
  },
  { code: 'HOME_PHONE', name: 'Home Phone', category: 'phone', aliases: ['HOMEPHONE'] },
  { code: 'MOBILE', name: 'Mobile', category: 'mobile', commissionMode: 'manual', aliases: [] },
  {
    code: 'STORM_READY',
    name: 'Storm-Ready',
    category: 'internet',
    aliases: ['STROM-READY', 'STORM-READY'],
  },
];

/** Creates missing reference data. Never overwrites values that an admin has changed. */
export async function seed(prisma: PrismaClient): Promise<void> {
  const createdById = SYSTEM_USER_ID;
  await prisma.$transaction(async (tx) => {
    await tx.user.createMany({
      data: [{ id: SYSTEM_USER_ID, email: 'system@crm.invalid', displayName: 'System' }],
      skipDuplicates: true,
    });
    await tx.policyVersion.createMany({
      data: [
        {
          version: 1,
          effectiveFrom: new Date('2026-01-01'),
          config: INITIAL_POLICY,
          reason: 'Initial answers from the business owner, 2026-12-15',
          createdById,
        },
      ],
      skipDuplicates: true,
    });
    await tx.agent.createMany({
      data: AGENTS.map((code) => ({ code, displayName: code, createdById })),
      skipDuplicates: true,
    });
    await tx.leadSource.createMany({
      data: SOURCES.map((source) => ({ ...source, createdById })),
      skipDuplicates: true,
    });
    for (const { aliases, ...product } of PRODUCTS) {
      const { id: productId } = await tx.product.upsert({
        where: { code: product.code },
        create: { ...product, createdById },
        update: {},
        select: { id: true },
      });
      await tx.productAlias.createMany({
        data: aliases.map((alias) => ({ alias, productId, createdById })),
        skipDuplicates: true,
      });
    }
    await tx.orderStatus.createMany({
      data: DEFAULT_ORDER_STATUSES.map((status, index) => ({
        ...status,
        defaultFor: status.stage,
        sortOrder: (index + 1) * 10,
        createdById,
      })),
      skipDuplicates: true,
    });
    const statuses = await tx.orderStatus.findMany({
      where: { code: { in: DEFAULT_ORDER_STATUSES.map((status) => status.code) } },
      select: { id: true, code: true },
    });
    const idOf = new Map(statuses.map((status) => [status.code, status.id]));
    await tx.orderStatusTransition.createMany({
      data: DEFAULT_STATUS_STEPS.flatMap((step, index) => {
        const fromStatusId = idOf.get(step.from);
        const toStatusId = idOf.get(step.to);
        return fromStatusId && toStatusId
          ? [
              {
                fromStatusId,
                toStatusId,
                needsOverride: step.needsOverride,
                sortOrder: index * 10,
                createdById,
              },
            ]
          : [];
      }),
      skipDuplicates: true,
    });
    await tx.leadStatus.createMany({
      data: DEFAULT_LEAD_STATUSES.map(({ isDefault, ...status }, index) => ({
        ...status,
        defaultFor: isDefault ? status.stage : null,
        sortOrder: (index + 1) * 10,
        createdById,
      })),
      skipDuplicates: true,
    });
    for (const { permissions, ...role } of DEFAULT_ROLES) {
      const existing = await tx.role.findUnique({ where: { code: role.code } });
      if (existing) continue;
      await tx.role.create({
        data: {
          ...role,
          createdById,
          permissions: { create: permissions.map((permission) => ({ permission })) },
        },
      });
    }
  });
}
