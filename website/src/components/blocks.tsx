import type { PageBlock } from '@crm/contracts';
import { PROVINCES } from '@crm/domain';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Plan, Site } from '@/lib/api';
import { browserApiUrl } from '@/lib/config';
import { formatDate, formatPrice } from '@/lib/format';
import { provinceName } from './footer';
import { LeadForm, type LeadFormSettings } from './lead-form';
import { RichText } from './rich-text';

type Block<T extends PageBlock['type']> = Extract<PageBlock, { type: T }>;

export function Blocks({ blocks, site }: { blocks: PageBlock[]; site: Site }) {
  const formSettings: LeadFormSettings = {
    apiUrl: browserApiUrl(),
    ...site.settings.leadForm,
    turnstileSiteKey: site.settings.turnstileSiteKey,
    serviceProvinces: site.settings.serviceProvinces,
    provinces: PROVINCES.map((code) => ({ code, name: provinceName(code) })),
  };
  // The header's "Check availability" goes to #lead-form: the first form on the page holds it.
  const formIndex = blocks.findIndex(
    (block) => block.type === 'leadForm' || (block.type === 'hero' && block.addressForm),
  );
  // Without a form here, buttons go to the front page's form.
  const formHref = formIndex >= 0 ? '#lead-form' : '/#lead-form';
  // The first block of a kind gets the plain id (#plans, #faq); later ones add their place.
  const sectionId = (type: PageBlock['type'], index: number) =>
    blocks.findIndex((block) => block.type === type) === index ? type : `${type}-${index + 1}`;
  return blocks.map((block, index) => {
    const anchor = index === formIndex ? 'lead-form' : undefined;
    switch (block.type) {
      case 'hero':
        return (
          <Hero
            key={index}
            block={block}
            form={formSettings}
            anchor={anchor}
            formHref={formHref}
            site={site}
          />
        );
      case 'plans':
        return (
          <Plans
            key={index}
            id={sectionId('plans', index)}
            block={block}
            plans={site.plans}
            formHref={formHref}
          />
        );
      case 'services':
        return <Services key={index} block={block} />;
      case 'features':
        return <Features key={index} block={block} />;
      case 'steps':
        return <Steps key={index} block={block} />;
      case 'faq':
        return <Faq key={index} id={sectionId('faq', index)} block={block} />;
      case 'testimonials':
        return <Testimonials key={index} block={block} />;
      case 'richText':
        return (
          <Section key={index}>
            <div className="max-w-3xl">
              {block.heading && <Heading>{block.heading}</Heading>}
              <div className={block.heading ? 'mt-6' : ''}>
                <RichText body={block.body} />
              </div>
            </div>
          </Section>
        );
      case 'leadForm':
        return <LeadFormBlock key={index} block={block} form={formSettings} anchor={anchor} />;
      case 'cta':
        return <Cta key={index} block={block} />;
    }
  });
}

function Section({ children, tone, id }: { children: ReactNode; tone?: 'paper'; id?: string }) {
  return (
    <section id={id} className={tone === 'paper' ? 'bg-paper' : undefined}>
      <div className="mx-auto max-w-6xl px-5 py-16 md:py-20">{children}</div>
    </section>
  );
}

function Heading({ children, intro }: { children: ReactNode; intro?: string | null }) {
  return (
    <div className="max-w-2xl">
      <h2 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
        {children}
      </h2>
      {intro && <p className="mt-3 text-lg text-muted">{intro}</p>}
    </div>
  );
}

function Hero({
  block,
  form,
  anchor,
  formHref,
  site,
}: {
  block: Block<'hero'>;
  form: LeadFormSettings;
  anchor: string | undefined;
  formHref: string;
  site: Site;
}) {
  const lowest = lowestPrice(site.plans);
  return (
    <section className="relative overflow-hidden bg-paper">
      {block.imageUrl && (
        // The image sits behind a wash of the page colour, so the text stays readable on any photo.
        <div aria-hidden="true" className="absolute inset-0">
          <img src={block.imageUrl} alt="" className="h-full w-full object-cover opacity-25" />
        </div>
      )}
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 py-14 md:grid-cols-[1.15fr_1fr] md:py-20">
        <div>
          <h1 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight md:text-6xl">
            {block.headline}
          </h1>
          {block.subheadline && (
            <p className="mt-5 max-w-xl text-lg text-muted md:text-xl">{block.subheadline}</p>
          )}
          {lowest !== null && (
            <p className="mt-6 text-lg">
              Plans from{' '}
              <span className="font-display text-3xl font-extrabold text-brand">
                {formatPrice(lowest)}
              </span>
              <span className="text-muted">/mo.</span>
            </p>
          )}
          {block.highlights.length > 0 && (
            <ul className="mt-6 flex flex-wrap gap-2">
              {block.highlights.map((point, index) => (
                <li
                  key={index}
                  className="rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold shadow-[0_0_0_1px_var(--color-line)]"
                >
                  {point}
                </li>
              ))}
            </ul>
          )}
          {!block.addressForm && (
            <a href={formHref} className="btn mt-8 text-lg">
              {block.ctaLabel}
            </a>
          )}
        </div>
        {block.addressForm && (
          <div id={anchor} className="label-card p-6 pt-8 md:p-8 md:pt-10">
            <h2 className="font-display text-2xl font-bold">Let’s find your home</h2>
            <p className="mb-5 mt-1 text-muted">
              We check which plans and promotions reach your address.
            </p>
            <LeadForm
              settings={form}
              addressFirst
              serviceInterest={null}
              submitLabel={block.ctaLabel}
            />
          </div>
        )}
      </div>
    </section>
  );
}

const shownPrice = (plan: Plan): number => plan.promoPriceCents ?? plan.monthlyPriceCents;

function lowestPrice(plans: Plan[]): number | null {
  return plans.length === 0 ? null : Math.min(...plans.map(shownPrice));
}

function Plans({
  id,
  block,
  plans,
  formHref,
}: {
  id: string;
  block: Block<'plans'>;
  plans: Plan[];
  formHref: string;
}) {
  const shown = plans
    .filter((plan) => block.categories.includes(plan.category))
    .slice(0, block.limit);
  if (shown.length === 0) return null;
  return (
    <Section id={id}>
      <Heading intro={block.intro}>{block.heading}</Heading>
      <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {shown.map((plan) => (
          <li key={plan.id}>
            <PlanCard plan={plan} formHref={formHref} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function PlanCard({ plan, formHref }: { plan: Plan; formHref: string }) {
  const promo = plan.promoPriceCents !== null;
  return (
    <article
      className={`flex h-full flex-col rounded-2xl border p-6 ${plan.badge ? 'border-brand border-2' : 'border-line'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-bold">{plan.name}</h3>
          {plan.label && <p className="text-muted">{plan.label}</p>}
        </div>
        {plan.badge && (
          <span className="shrink-0 rounded-full bg-accent px-3 py-1 text-xs font-bold text-ink">
            {plan.badge}
          </span>
        )}
      </div>
      <p className="mt-6">
        <span className="font-display text-5xl font-extrabold tracking-tight">
          {formatPrice(shownPrice(plan), plan.currency)}
        </span>
        <span className="text-muted">/mo.</span>
      </p>
      {promo && (
        <p className="mt-1 text-sm text-muted">
          <s>{formatPrice(plan.monthlyPriceCents, plan.currency)}</s> regular price
          {plan.promoEndsOn && <>, promotion until {formatDate(plan.promoEndsOn)}</>}
        </p>
      )}
      {plan.features.length > 0 && (
        <ul className="mt-5 space-y-2 border-t border-line pt-5">
          {plan.features.map((feature, index) => (
            <li key={index} className="flex gap-2">
              <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
              {feature}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto pt-6">
        <a href={formHref} className="btn btn-quiet">
          Get this plan
        </a>
      </div>
    </article>
  );
}

function Services({ block }: { block: Block<'services'> }) {
  return (
    <Section tone="paper">
      <Heading intro={block.intro}>{block.heading}</Heading>
      <ul className="mt-10 divide-y divide-line border-y border-line">
        {block.items.map((item, index) => (
          <li
            key={index}
            className="grid gap-2 py-6 md:grid-cols-[1fr_2fr_auto] md:items-baseline md:gap-8"
          >
            <h3 className="font-display text-2xl font-bold">{item.title}</h3>
            <p className="text-lg text-muted">{item.text}</p>
            {item.href && (
              <SmartLink
                href={item.href}
                className="font-semibold text-brand underline-offset-4 hover:underline"
              >
                {item.linkLabel ?? 'Learn more'}
              </SmartLink>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Features({ block }: { block: Block<'features'> }) {
  return (
    <Section>
      <Heading intro={block.intro}>{block.heading}</Heading>
      <dl className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
        {block.items.map((item, index) => (
          <div key={index} className="border-l-4 border-accent pl-5">
            <dt className="font-display text-xl font-bold">{item.title}</dt>
            <dd className="mt-1 text-lg text-muted">{item.text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Steps({ block }: { block: Block<'steps'> }) {
  return (
    <Section tone="paper">
      <Heading intro={block.intro}>{block.heading}</Heading>
      <ol className="mt-10 grid gap-8 md:grid-cols-3">
        {block.items.map((item, index) => (
          <li key={index}>
            <span aria-hidden="true" className="font-display text-6xl font-extrabold text-brand/25">
              {index + 1}
            </span>
            <h3 className="mt-1 font-display text-xl font-bold">{item.title}</h3>
            <p className="mt-1 text-lg text-muted">{item.text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Faq({ id, block }: { id: string; block: Block<'faq'> }) {
  return (
    <Section id={id}>
      <Heading>{block.heading}</Heading>
      <div className="mt-8 max-w-3xl divide-y divide-line border-y border-line">
        {block.items.map((item, index) => (
          <details key={index} className="group py-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-bold">
              {item.question}
              <span
                aria-hidden="true"
                className="text-2xl text-brand transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3 text-lg text-muted">{item.answer}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function Testimonials({ block }: { block: Block<'testimonials'> }) {
  return (
    <Section tone="paper">
      <Heading>{block.heading}</Heading>
      <ul className="mt-10 grid gap-6 md:grid-cols-3">
        {block.items.map((item, index) => (
          <li key={index}>
            <figure>
              <blockquote className="text-lg leading-relaxed">“{item.quote}”</blockquote>
              <figcaption className="mt-3 font-semibold">
                {item.name}
                {item.place && <span className="font-normal text-muted">, {item.place}</span>}
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function LeadFormBlock({
  block,
  form,
  anchor,
}: {
  block: Block<'leadForm'>;
  form: LeadFormSettings;
  anchor: string | undefined;
}) {
  return (
    <section id={anchor} className="bg-brand">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:grid-cols-[1fr_1.2fr] md:py-20">
        <div className="text-white">
          <h2 className="font-display text-3xl font-extrabold tracking-tight md:text-4xl">
            {block.heading}
          </h2>
          {block.intro && <p className="mt-3 text-lg text-white/85">{block.intro}</p>}
        </div>
        <div className="label-card p-6 pt-8 md:p-8 md:pt-10">
          <LeadForm settings={form} addressFirst={false} serviceInterest={block.serviceInterest} />
        </div>
      </div>
    </section>
  );
}

function Cta({ block }: { block: Block<'cta'> }) {
  return (
    <Section>
      <div className="flex flex-col items-start gap-6 rounded-3xl bg-ink px-8 py-12 text-white md:flex-row md:items-center md:justify-between md:px-12">
        <div>
          <h2 className="font-display text-3xl font-extrabold tracking-tight">{block.headline}</h2>
          {block.text && <p className="mt-2 text-lg text-white/75">{block.text}</p>}
        </div>
        <SmartLink href={block.href} className="btn shrink-0 bg-accent text-ink">
          {block.ctaLabel}
        </SmartLink>
      </div>
    </Section>
  );
}

/** A page link through the router; a place or a web address as a plain link. */
function SmartLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  if (href.startsWith('/')) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }
  const external = href.startsWith('http');
  return (
    <a href={href} className={className} {...(external && { rel: 'noopener' })}>
      {children}
    </a>
  );
}
