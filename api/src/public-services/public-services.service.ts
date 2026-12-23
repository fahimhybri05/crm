import { createHmac } from 'node:crypto';
import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import {
  isLookupLocked,
  lookupClientKey,
  normalizeLookupAccount,
  normalizePostalCode,
  PUBLIC_STAGE_LABELS,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { SYSTEM_ACTOR } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { enqueue, OUTBOX_TOPICS } from '../outbox/outbox.js';
import { leadContact } from '../leads/leads.service.js';
import { isBotSubmission, requireTurnstile } from '../website/public-form.js';
import { loadSiteSettings } from '../website/site-settings.js';
import { applicantSearchText } from './applicants.service.js';

type LookupBody = RequestOf<typeof api.publicServices.lookupStatus>['body'];
type LookupReply = ResponseOf<typeof api.publicServices.lookupStatus>;
type ApplyBody = RequestOf<typeof api.publicServices.apply>['body'];

const NOT_FOUND: LookupReply = { found: false, orders: [] };

/** The two public forms that are not the lead form: order status lookup and agent applications. */
@Injectable()
export class PublicServicesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  async lookupStatus(body: LookupBody, ip: string): Promise<LookupReply> {
    const { settings } = await loadSiteSettings(this.prisma, { strict: false });
    if (!settings.statusLookup.enabled) throw new ApiError('not_found');
    if (isBotSubmission(body, this.config)) return NOT_FOUND;
    await requireTurnstile(body, settings.turnstileSiteKey, this.config, ip);

    const account = normalizeLookupAccount(body.accountNumber);
    const postal = normalizePostalCode(body.postalCode);
    const { policy } = await this.policies.current(this.prisma);
    const limits = policy.config.statusLookup;
    // A number that cannot be an account still counts against the same key, whatever its spacing.
    const accountHash = this.hash('account', account ?? body.accountNumber.replace(/[\s-]/g, ''));
    const clientHash = this.hash('client', lookupClientKey(ip));
    // The attempt is written before anything is counted, so tries sent at the same moment see
    // each other and cannot all slip under the limit. A refused try counts too.
    await this.prisma.statusLookup.create({
      data: { accountHash, clientHash, found: false, createdById: SYSTEM_ACTOR.userId },
    });
    const since = new Date(Date.now() - limits.windowMinutes * 60_000);
    const tally = async (where: { accountHash: string } | { clientHash: string }) => {
      const rows = await this.prisma.statusLookup.groupBy({
        by: ['found'],
        where: { ...where, createdAt: { gte: since } },
        _count: { _all: true },
      });
      const count = (found: boolean) => rows.find((row) => row.found === found)?._count._all ?? 0;
      return { attempts: count(false), found: count(true) };
    };
    const [accountTally, clientTally] = await Promise.all([
      tally({ accountHash }),
      tally({ clientHash }),
    ]);
    if (isLookupLocked({ account: accountTally, client: clientTally }, limits)) {
      throw new ApiError('rate_limited', 'Too many tries. Try again later.');
    }

    const orders =
      account && postal.ok
        ? await this.prisma.order.findMany({
            where: {
              deletedAt: null,
              serviceStatus: { not: 'draft' },
              // Any provider: the number and the postal code together pick out the customer's orders.
              account: { number: account, deletedAt: null },
              serviceAddress: { postalCode: postal.value, deletedAt: null },
            },
            select: { serviceStatus: true, installDate: true },
            orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
            take: limits.maxOrders,
          })
        : [];
    const shown = orders.flatMap((order) => {
      const stage = PUBLIC_STAGE_LABELS[order.serviceStatus];
      if (!stage) return [];
      const showsDate =
        order.serviceStatus === 'scheduled' ||
        order.serviceStatus === 'installed' ||
        order.serviceStatus === 'disconnected';
      return [
        {
          stage,
          installDate: showsDate && order.installDate ? toIsoDate(order.installDate) : null,
        },
      ];
    });
    if (shown.length === 0) return NOT_FOUND;
    await this.prisma.statusLookup.create({
      data: { accountHash, clientHash, found: true, createdById: SYSTEM_ACTOR.userId },
    });
    return { found: true, orders: shown };
  }

  async apply(body: ApplyBody, ip: string): Promise<{ message: string }> {
    const { settings } = await loadSiteSettings(this.prisma, { strict: false });
    const form = settings.recruitment;
    if (!form.enabled) throw new ApiError('not_found');
    const reply = { message: form.successMessage };
    if (isBotSubmission(body, this.config)) return reply;
    const contact = leadContact({ phone: body.phone, email: body.email });
    await requireTurnstile(body, settings.turnstileSiteKey, this.config, ip);
    // leadContact refuses a phone it cannot read, so a missing one here is a bug.
    if (!contact.phone) throw new Error('The applicant phone was not normalized');
    const phone = contact.phone;
    const email = contact.email ?? body.email.toLowerCase();
    await this.prisma.$transaction(async (tx) => {
      const application = await tx.agentApplication.create({
        data: {
          name: body.name,
          phone,
          email,
          city: body.city || null,
          experience: body.experience || null,
          message: body.message || null,
          sourcePage: body.sourcePage || null,
          searchText: applicantSearchText({ name: body.name, email, phone }),
          consentText: form.consentText,
          consentAt: new Date(),
          createdById: SYSTEM_ACTOR.userId,
        },
        select: { id: true },
      });
      await audit(
        tx,
        { ...SYSTEM_ACTOR, ip },
        'applicant.received',
        'agent_application',
        application.id,
        {
          sourcePage: body.sourcePage ?? null,
        },
      );
      await enqueue(tx, OUTBOX_TOPICS.applicantCreated, { applicationId: application.id });
    });
    return reply;
  }

  /** Keyed, so a stored hash cannot be reversed by trying every account number. */
  private hash(kind: 'account' | 'client', value: string): string {
    return createHmac('sha256', this.config.appSecret)
      .update(`status-lookup:${kind}:${value.toUpperCase()}`)
      .digest('hex');
  }
}
