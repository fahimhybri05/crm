import { createHash } from 'node:crypto';
import { api, type RequestOf, type ResponseOf, type SiteSettings } from '@crm/contracts';
import type { Prisma, PricingPlan, PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import { SYSTEM_ACTOR, type Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { businessToday, toDate, toIsoDate } from '../common/format.js';
import { ClientIp, CurrentActor, Input, Route } from '../common/route.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { CmsService } from '../cms/cms.service.js';
import { leadContact, LeadsService } from '../leads/leads.service.js';
import { enqueue, OUTBOX_TOPICS } from '../outbox/outbox.js';
import { loadSiteSettings, type SiteSettingsVersion } from './site-settings.js';
import { formTokenValid, issueFormToken } from './form-token.js';
import { verifyTurnstile } from './turnstile.js';

const { pricingPlans, siteSettings, publicSite } = api;
type PlanView = ResponseOf<typeof pricingPlans.list>['items'][number];
type PlanBody = RequestOf<typeof pricingPlans.update>['body'];

const dateOrNull = (date: string | null | undefined): Date | null | undefined =>
  date === undefined ? undefined : date === null ? null : toDate(date);

/** Active and, when it has an end date, not past it. */
const isShown = (plan: PricingPlan, today: string): boolean =>
  plan.active && (plan.validUntil === null || toIsoDate(plan.validUntil) >= today);

const planView = (plan: PricingPlan, today: string): PlanView => ({
  id: plan.id,
  version: plan.version,
  category: plan.category,
  name: plan.name,
  label: plan.label,
  currency: plan.currency,
  monthlyPriceCents: Number(plan.monthlyPriceCents),
  promoPriceCents: plan.promoPriceCents === null ? null : Number(plan.promoPriceCents),
  promoEndsOn: plan.promoEndsOn && toIsoDate(plan.promoEndsOn),
  features: Array.isArray(plan.features) ? plan.features.map(String) : [],
  badge: plan.badge,
  sortOrder: plan.sortOrder,
  active: plan.active,
  validUntil: plan.validUntil && toIsoDate(plan.validUntil),
  productId: plan.productId,
  shown: isShown(plan, today),
  updatedAt: plan.updatedAt.toISOString(),
});

const planData = (body: PlanBody) => ({
  category: body.category,
  name: body.name,
  label: body.label,
  monthlyPriceCents:
    body.monthlyPriceCents === undefined ? undefined : BigInt(body.monthlyPriceCents),
  promoPriceCents:
    body.promoPriceCents === undefined
      ? undefined
      : body.promoPriceCents === null
        ? null
        : BigInt(body.promoPriceCents),
  promoEndsOn: dateOrNull(body.promoEndsOn),
  features: body.features,
  badge: body.badge,
  sortOrder: body.sortOrder,
  active: body.active,
  validUntil: dateOrNull(body.validUntil),
  productId: body.productId,
});

/**
 * Settings as the audit log records them. Staff addresses that receive lead emails are personal
 * data: only a fingerprint is kept, enough to show that the list changed.
 */
const auditable = (settings: SiteSettings) => ({
  ...settings,
  leadForm: {
    ...settings.leadForm,
    notifyEmails: {
      count: settings.leadForm.notifyEmails.length,
      fingerprint: createHash('sha256')
        .update(settings.leadForm.notifyEmails.join('\n'))
        .digest('hex')
        .slice(0, 12),
    },
  },
});

const settingsView = (current: SiteSettingsVersion) => ({
  version: current.version,
  settings: current.settings,
  updatedAt: current.updatedAt?.toISOString() ?? null,
});

@Controller()
export class WebsiteController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(CmsService) private readonly cms: CmsService,
  ) {}

  private today(): string {
    return businessToday(this.config.businessTimeZone);
  }

  @Route(pricingPlans.list)
  async listPlans(): Promise<ResponseOf<typeof pricingPlans.list>> {
    const plans = await this.prisma.pricingPlan.findMany({
      where: { deletedAt: null },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
    });
    const today = this.today();
    return { items: plans.map((plan) => planView(plan, today)) };
  }

  @Route(pricingPlans.create)
  createPlan(
    @Input() { body }: RequestOf<typeof pricingPlans.create>,
    @CurrentActor() actor: Actor,
  ): Promise<PlanView> {
    return this.prisma.$transaction(async (tx) => {
      await this.checkProduct(tx, body.productId);
      const sortOrder =
        body.sortOrder ??
        ((
          await tx.pricingPlan.aggregate({
            where: { category: body.category },
            _max: { sortOrder: true },
          })
        )._max.sortOrder ?? 0) + 10;
      const plan = await tx.pricingPlan.create({
        data: {
          ...planData(body),
          category: body.category,
          name: body.name,
          monthlyPriceCents: BigInt(body.monthlyPriceCents),
          features: body.features,
          sortOrder,
          createdById: actor.userId,
        },
      });
      await enqueue(tx, OUTBOX_TOPICS.websiteChanged, { paths: [] });
      await audit(tx, actor, 'pricing_plan.created', 'pricing_plan', plan.id, {
        category: plan.category,
        name: plan.name,
        monthlyPriceCents: body.monthlyPriceCents,
      });
      return planView(plan, this.today());
    });
  }

  @Route(pricingPlans.update)
  updatePlan(
    @Input() { params, body, version }: RequestOf<typeof pricingPlans.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<PlanView> {
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.pricingPlan.findFirst({ where: { id: params.id, deletedAt: null } });
      if (!plan) throw new ApiError('not_found');
      if (plan.version !== version) throw new ApiError('version_conflict');
      await this.checkProduct(tx, body.productId);
      const monthly = body.monthlyPriceCents ?? Number(plan.monthlyPriceCents);
      const promo =
        body.promoPriceCents === undefined
          ? plan.promoPriceCents === null
            ? null
            : Number(plan.promoPriceCents)
          : body.promoPriceCents;
      if (promo !== null && promo >= monthly) {
        throw invalid('promoPriceCents', 'A promo price is below the monthly price');
      }
      const data = planData(body);
      const { count } = await tx.pricingPlan.updateMany({
        where: { id: plan.id, version, deletedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await enqueue(tx, OUTBOX_TOPICS.websiteChanged, { paths: [] });
      await audit(tx, actor, 'pricing_plan.updated', 'pricing_plan', plan.id, changes(plan, data));
      return planView(
        await tx.pricingPlan.findUniqueOrThrow({ where: { id: plan.id } }),
        this.today(),
      );
    });
  }

  @Route(siteSettings.get)
  async getSettings(): Promise<ResponseOf<typeof siteSettings.get>> {
    return settingsView(await loadSiteSettings(this.prisma));
  }

  @Route(siteSettings.save)
  saveSettings(
    @Input() { body, version }: RequestOf<typeof siteSettings.save> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof siteSettings.save>> {
    return this.prisma
      .$transaction(async (tx) => {
        const current = await loadSiteSettings(tx);
        if (current.version !== version) throw new ApiError('version_conflict');
        // The primary key makes a second save of the same version fail instead of overwriting.
        await tx.siteSettingsVersion.create({
          data: { version: version + 1, settings: body, createdById: actor.userId },
        });
        await enqueue(tx, OUTBOX_TOPICS.websiteChanged, { paths: [] });
        await audit(
          tx,
          actor,
          'site_settings.saved',
          'site_settings',
          String(version + 1),
          changes(auditable(current.settings), auditable(body)),
        );
        return settingsView(await loadSiteSettings(tx));
      })
      .catch((error: unknown) => {
        // Another save of the same version committed first.
        throw isUniqueViolation(error) ? new ApiError('version_conflict') : error;
      });
  }

  @Route(publicSite.site)
  async site(): Promise<ResponseOf<typeof publicSite.site>> {
    const today = this.today();
    const [{ settings }, plans, pages] = await Promise.all([
      loadSiteSettings(this.prisma, { strict: false }),
      this.prisma.pricingPlan.findMany({
        where: {
          deletedAt: null,
          active: true,
          OR: [{ validUntil: null }, { validUntil: { gte: toDate(today) } }],
        },
        orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.cms.publicLinks(),
    ]);
    // Who gets lead emails stays private.
    const { emailRequired, services, consentText, successMessage } = settings.leadForm;
    const leadForm = { emailRequired, services, consentText, successMessage };
    return {
      settings: {
        ...settings,
        leadForm,
        turnstileSiteKey: this.turnstileKey(settings.turnstileSiteKey),
      },
      plans: plans.map((plan) => {
        const view = planView(plan, today);
        const promoRuns = view.promoEndsOn === null || view.promoEndsOn >= today;
        return {
          id: view.id,
          category: view.category,
          name: view.name,
          label: view.label,
          currency: view.currency,
          monthlyPriceCents: view.monthlyPriceCents,
          promoPriceCents: promoRuns ? view.promoPriceCents : null,
          promoEndsOn: promoRuns ? view.promoEndsOn : null,
          features: view.features,
          badge: view.badge,
        };
      }),
      pages,
    };
  }

  @Route(publicSite.formToken)
  formToken(): ResponseOf<typeof publicSite.formToken> {
    return { token: issueFormToken(this.config.appSecret, new Date()) };
  }

  @Route(publicSite.submitLead)
  async submitLead(
    @Input() { body }: RequestOf<typeof publicSite.submitLead>,
    @ClientIp() ip: string,
  ): Promise<ResponseOf<typeof publicSite.submitLead>> {
    const { settings } = await loadSiteSettings(this.prisma, { strict: false });
    const reply = { message: settings.leadForm.successMessage };
    // Bots get the same answer as people, so they learn nothing from it.
    if (
      body.website ||
      !formTokenValid(
        body.formToken,
        this.config.appSecret,
        new Date(),
        this.config.leads.minFillMs,
      )
    ) {
      return reply;
    }

    const form = settings.leadForm;
    if (form.emailRequired && !body.email) throw invalid('email', 'Required');
    if (body.serviceInterest && !form.services.some((item) => item.code === body.serviceInterest)) {
      throw invalid('serviceInterest', 'Choose a service from the list');
    }
    const contact = leadContact(body);
    const siteKey = this.turnstileKey(settings.turnstileSiteKey);
    if (siteKey && this.config.leads.turnstileSecret) {
      const passed =
        Boolean(body.turnstileToken) &&
        (await verifyTurnstile(
          this.config.leads.turnstileVerifyUrl,
          this.config.leads.turnstileSecret,
          body.turnstileToken ?? '',
          ip,
        ));
      if (!passed) throw new ApiError('captcha_failed');
    }
    await this.prisma.$transaction((tx) =>
      this.leads.insert(
        tx,
        {
          name: body.name,
          phone: contact.phone ?? '',
          email: contact.email ?? null,
          address: body.address?.trim() || null,
          postalCode: contact.postalCode ?? null,
          serviceInterest: body.serviceInterest ?? null,
          message: body.message?.trim() || null,
        },
        {
          channel: 'website',
          sourcePage: body.sourcePage,
          referrer: body.referrer,
          utm: body.utm,
          consentText: form.consentText,
        },
        { ...SYSTEM_ACTOR, ip },
      ),
    );
    return reply;
  }

  /** The site key, only when this server can check the answers. */
  private turnstileKey(siteKey: string | null): string | null {
    return siteKey && this.config.leads.turnstileSecret ? siteKey : null;
  }

  private async checkProduct(
    tx: Prisma.TransactionClient,
    productId: string | null | undefined,
  ): Promise<void> {
    if (!productId) return;
    const product = await tx.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new ApiError('invalid_reference', 'The product does not exist.');
  }
}
