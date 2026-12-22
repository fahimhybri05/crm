import type { PageBody } from './cms.js';

const leadForm = (serviceInterest: string | null = null) =>
  ({
    type: 'leadForm',
    heading: 'Get your best offer',
    intro: 'Tell us where you live and how to reach you. A real person calls you back.',
    serviceInterest,
  }) as const;

const faqItems = [
  {
    question: 'Are you an authorized dealer?',
    answer:
      'Yes. We sell the same plans on the same network as the provider, and your account is with the provider.',
  },
  {
    question: 'Does it cost more to sign up through a dealer?',
    answer:
      'No. You pay the provider directly and our help costs you nothing. We often find promotions that are hard to see online.',
  },
  {
    question: 'What happens after I send the form?',
    answer:
      'We check which plans reach your address, then call you to go through the options. Nothing is ordered until you say yes.',
  },
  {
    question: 'Do I pay anything when I sign up?',
    answer: 'Most plans need no payment at sign-up. We tell you before you agree if one does.',
  },
  {
    question: 'Who installs the service?',
    answer:
      'A technician books a time that suits you. Many internet plans can also be set up by yourself with a self-install kit.',
  },
] as const;

/**
 * The pages a new website starts with (spec §4.1), unpublished, for the owner to edit. Text is a
 * starting point only; nothing here is shown until a page is published.
 */
export const STARTER_PAGES: readonly PageBody[] = [
  {
    slug: 'home',
    title: 'Home',
    navOrder: 0,
    seoTitle: 'Home internet, TV and mobile deals from an authorized dealer',
    metaDescription:
      'Compare home internet, TV and mobile plans, get the current promotions and have a real person set it all up for you.',
    blocks: [
      {
        type: 'hero',
        headline: 'Better internet at home, set up by people who care',
        subheadline:
          'Enter your address to see the plans that reach your home, with this month’s promotions.',
        highlights: ['No payment at sign-up', 'Free professional installation', 'Unlimited data'],
        ctaLabel: 'Check availability',
        addressForm: true,
      },
      {
        type: 'plans',
        heading: 'Internet plans',
        intro: 'Prices are per month. Promotions are shown while they last.',
        categories: ['internet'],
        limit: 4,
      },
      {
        type: 'services',
        heading: 'Everything for your home, on one bill',
        items: [
          {
            title: 'Home internet',
            text: 'Fibre-powered speeds for streaming, gaming and working from home.',
            href: '/internet',
            linkLabel: 'Internet plans',
          },
          {
            title: 'TV and streaming',
            text: 'Live TV with the apps you already use, on every screen.',
            href: '/tv',
            linkLabel: 'TV plans',
          },
          {
            title: 'Bundles',
            text: 'Put internet and TV together and save every month.',
            href: '/bundles',
            linkLabel: 'Bundles',
          },
          {
            title: 'Mobile',
            text: 'Add phones to your plan and get more for less.',
            href: '/mobile',
            linkLabel: 'Mobile plans',
          },
        ],
      },
      {
        type: 'features',
        heading: 'Why sign up with an authorized dealer',
        items: [
          {
            title: 'The same network and prices',
            text: 'Your service and your bill come from the provider. We just make it easier.',
          },
          {
            title: 'A person, not a queue',
            text: 'One contact from your first call to the day your service works.',
          },
          {
            title: 'Offers for your address',
            text: 'We check the promotions that apply where you live, not only the ones online.',
          },
          {
            title: 'Free installation',
            text: 'A technician sets it up, or we walk you through a self-install.',
          },
        ],
      },
      {
        type: 'steps',
        heading: 'Three simple steps',
        items: [
          { title: 'Enter your address', text: 'We see which plans reach your home.' },
          { title: 'Choose your plan', text: 'We call to go through the options with you.' },
          { title: 'Get connected', text: 'We book the installation and follow up after.' },
        ],
      },
      { type: 'faq', heading: 'Questions people ask', items: [...faqItems] },
      leadForm(),
    ],
  },
  {
    slug: 'internet',
    title: 'Internet',
    navLabel: 'Internet',
    navOrder: 10,
    metaDescription: 'Home internet plans with current monthly prices and promotions.',
    blocks: [
      {
        type: 'hero',
        headline: 'Home internet that keeps up with everyone',
        subheadline: 'Pick a speed for how your household uses the internet.',
        ctaLabel: 'Check availability',
        addressForm: true,
      },
      {
        type: 'plans',
        heading: 'Internet plans',
        intro: 'Prices are per month.',
        categories: ['internet'],
        limit: 12,
      },
      leadForm('internet'),
    ],
  },
  {
    slug: 'tv',
    title: 'TV',
    navLabel: 'TV',
    navOrder: 20,
    metaDescription: 'TV and streaming packages with current monthly prices.',
    blocks: [
      {
        type: 'hero',
        headline: 'TV and streaming in one place',
        subheadline: 'Live channels and your favourite apps, on every screen at home.',
        ctaLabel: 'See TV plans',
        addressForm: false,
      },
      { type: 'plans', heading: 'TV packages', categories: ['tv'], limit: 12 },
      leadForm('tv'),
    ],
  },
  {
    slug: 'bundles',
    title: 'Bundles',
    navLabel: 'Bundles',
    navOrder: 30,
    metaDescription: 'Internet and TV bundles that save every month.',
    blocks: [
      {
        type: 'hero',
        headline: 'Bundle and save',
        subheadline: 'Internet and TV together cost less than each on its own.',
        ctaLabel: 'Check availability',
        addressForm: true,
      },
      { type: 'plans', heading: 'Bundles', categories: ['bundle'], limit: 12 },
      leadForm('bundle'),
    ],
  },
  {
    slug: 'business-internet',
    title: 'Business internet',
    navLabel: 'Business',
    navOrder: 40,
    metaDescription: 'Internet plans for businesses, with a dedicated contact.',
    blocks: [
      {
        type: 'hero',
        headline: 'Internet your business can count on',
        subheadline: 'Plans for offices, shops and home businesses, with one person to call.',
        ctaLabel: 'Talk to us',
        addressForm: false,
      },
      {
        type: 'plans',
        heading: 'Business plans',
        categories: ['business_internet'],
        limit: 12,
      },
      leadForm('business_internet'),
    ],
  },
  {
    slug: '5g-home-internet',
    title: '5G Home Internet',
    navLabel: '5G Home',
    navOrder: 50,
    metaDescription: '5G Home Internet plans where wired service is not available.',
    blocks: [
      {
        type: 'hero',
        headline: 'Internet over 5G, no cable needed',
        subheadline: 'Plug in the modem and get online. Availability depends on your address.',
        ctaLabel: 'Check availability',
        addressForm: true,
      },
      { type: 'plans', heading: '5G Home Internet', categories: ['home_internet_5g'], limit: 12 },
      leadForm('home_internet_5g'),
    ],
  },
  {
    slug: 'mobile',
    title: 'Mobile',
    navLabel: 'Mobile',
    navOrder: 60,
    metaDescription: 'Mobile plans you can add to your home services.',
    blocks: [
      {
        type: 'hero',
        headline: 'Mobile plans that fit your family',
        subheadline: 'Add lines to your home services and save on each one.',
        ctaLabel: 'Talk to us',
        addressForm: false,
      },
      { type: 'plans', heading: 'Mobile plans', categories: ['mobile'], limit: 12 },
      leadForm('mobile'),
    ],
  },
  {
    slug: 'about',
    title: 'About us',
    navOrder: 80,
    blocks: [
      {
        type: 'richText',
        heading: 'About us',
        body: 'We are an authorized dealer helping households and businesses choose the right plans and get them set up.\n\nEdit this page to tell your story.',
      },
    ],
  },
  {
    slug: 'contact',
    title: 'Contact',
    navLabel: 'Contact',
    navOrder: 90,
    blocks: [leadForm()],
  },
  {
    slug: 'faq',
    title: 'FAQ',
    navLabel: 'FAQ',
    navOrder: 70,
    blocks: [{ type: 'faq', heading: 'Frequently asked questions', items: [...faqItems] }],
  },
  {
    slug: 'privacy',
    title: 'Privacy policy',
    navOrder: 100,
    blocks: [
      {
        type: 'richText',
        heading: 'Privacy policy',
        body: 'Replace this text with your privacy policy before publishing the page.\n\n## What we collect\n- Your name, phone, email and address, when you send the form\n- The page you sent it from\n\n## How we use it\nTo contact you about the services you asked about. You can withdraw your consent at any time.',
      },
    ],
  },
  {
    slug: 'terms',
    title: 'Terms of use',
    navOrder: 110,
    blocks: [
      {
        type: 'richText',
        heading: 'Terms of use',
        body: 'Replace this text with your terms of use before publishing the page.',
      },
    ],
  },
];
