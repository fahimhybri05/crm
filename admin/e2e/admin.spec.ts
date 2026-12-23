import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { OWNER } from './stack';

const PASSWORD = 'a much better password';
const SHOTS = process.env.E2E_SCREENSHOTS;

/** The code an authenticator app would show now (RFC 6238). */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)?.map((byte) => parseInt(byte, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

const HEADER =
  'Name,Status,Products,Pay Status,Account Number,Order Number,Phone,Install date,Sale date,Email,Address,Agent,Source,Notes';
const date = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

/** Invented orders over 80 days, with every status the dashboard shows. */
function sampleCsv(): string {
  const pays = ['PAID', 'PAID', 'PAID', 'MISSING', 'PAID', 'CLAWBACK', 'PAID', '"MISSING, PAY2"'];
  const agents = ['SAIFUL', 'KM', 'SADMAN', 'TAMIM'];
  const rows = Array.from({ length: 120 }, (_, index) => {
    const sold = 4 + ((index * 7) % 80);
    const isCancelled = index % 11 === 0;
    return [
      `Sample Person${String.fromCharCode(65 + (index % 26))}${String.fromCharCode(97 + (index >> 3))}`,
      isCancelled ? 'Cancelled' : 'Installed',
      index % 3 ? '"1.5Gig, Plus"' : '500 Mbps',
      isCancelled ? 'CANCELLED' : pays[index % pays.length],
      `099-7000-${1000 + index}`,
      '',
      `604-555-0${100 + index}`,
      isCancelled ? '' : date(sold - 3),
      date(sold),
      `sample${index}@example.com`,
      `"${index + 1} Test Road, Calgary, AB T3T 3T3"`,
      agents[index % agents.length],
      ['Facebook', 'Referral', 'Sales call'][index % 3],
      '',
    ].join(',');
  });
  return [HEADER, ...rows].join('\n');
}

test('a new owner sets up the CRM and runs an order from sale to payment', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('console', (message) => {
    // The browser reports every refused request; the test provokes one on purpose.
    const isExpected = message.text().includes('the server responded with a status of 4');
    if (message.type() === 'error' && !isExpected) problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));

  await test.step('sign in for the first time', async () => {
    await page.goto('/orders');
    await expect(page).toHaveURL(/sign-in/);
    await shot(page, '01-sign-in');
    const temporary = process.env.E2E_TEMPORARY_PASSWORD ?? '';
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill(temporary);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('Current password').fill(temporary);
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Repeat new password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Change password' }).click();
    await page.getByText('Enter a key by hand instead').click();
    const secret = (await page.locator('code').textContent()) ?? '';
    await shot(page, '02-two-factor');
    await page.getByLabel('6-digit code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on two-factor' }).click();
    await page.getByRole('button', { name: 'I saved the codes' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });

  await test.step('import a file', async () => {
    await page.getByRole('link', { name: 'Imports' }).click();
    await page.getByLabel('CSV file').setInputFiles({
      name: 'sample.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(sampleCsv()),
    });
    await page.getByLabel('Save with the current meaning').check();
    await expect(page.getByText('120 new orders')).toBeVisible();
    await shot(page, '03-import');
    await page.getByRole('button', { name: 'Save as orders' }).click();
    // "Saved" is also a row filter, so wait for the actions of a saved import instead.
    await expect(page.getByRole('button', { name: 'Undo import' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: /Save as orders|Continue saving/ })).toHaveCount(
      0,
    );
  });

  await test.step('read the dashboard', async () => {
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page.getByText('still waiting for overdue commission')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(2);
    await page.waitForTimeout(600);
    await shot(page, '04-dashboard');
    await page.getByRole('button', { name: 'Switch between light and dark' }).click();
    await page.waitForTimeout(600);
    await shot(page, '05-dashboard-dark');
    await page.getByRole('button', { name: 'Switch between light and dark' }).click();
  });

  await test.step('create an order and see a field error', async () => {
    await page.getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Orders' }).getByRole('row')).toHaveCount(51);
    await shot(page, '06-orders');
    await page.getByRole('link', { name: 'New order' }).click();
    await page.getByLabel('First name').fill('Nadia');
    await page.getByLabel('Last name').fill('Newcustomer');
    await page.getByLabel('Phone').fill('12');
    await page.getByLabel('Email').fill('nadia@example.com');
    await page.getByLabel('Street').fill('9 Sample Street');
    await page.getByLabel('City').fill('Calgary');
    await page.getByLabel('Province').selectOption('AB');
    await page.getByLabel('Postal code').fill('T2T 2T2');
    await page.getByLabel('Account number').fill('099-1234-5678');
    await page.getByLabel('Agent').selectOption({ index: 1 });
    await page.getByLabel('Source').selectOption({ index: 1 });
    await page.getByLabel('Main product').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Create order' }).click();
    await expect(page.getByText('The phone number is not valid').first()).toBeVisible();
    await shot(page, '07-new-order');
    await page.getByLabel('Phone').fill('604-555-0199');
    await page.getByRole('button', { name: 'Create order' }).click();
    await expect(page.getByRole('heading', { name: 'Nadia Newcustomer' })).toBeVisible();
  });

  await test.step('install it and record the payment', async () => {
    for (const status of ['scheduled', 'installed']) {
      await page.getByRole('button', { name: 'Update service' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('New service status').selectOption(status);
      const sold = await dialog.getByLabel('Install date').getAttribute('min');
      await dialog.getByLabel('Install date').fill(sold ?? '');
      await dialog.getByRole('button', { name: 'Update service' }).click();
      await expect(dialog).toBeHidden();
    }
    await page.getByRole('button', { name: 'Update commission' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Amount paid (CAD)').fill('120.50');
    await shot(page, '08-payout');
    await dialog.getByRole('button', { name: 'Update commission' }).click();
    await expect(page.getByText('$120.50')).toBeVisible();
    await shot(page, '09-order');
  });

  await test.step('link a renewal on the same account', async () => {
    await page.getByRole('link', { name: 'Open customer' }).click();
    await page.getByRole('button', { name: 'Show in full' }).click();
    await expect(page.getByText('+16045550199')).toBeVisible();
    await shot(page, '10-customer');
    await page.getByRole('link', { name: 'New order' }).click();
    await page.getByRole('button', { name: 'Remove address' }).click();
    await page.getByLabel('Account number').fill('099-1234-5678');
    await page.getByLabel('Agent').selectOption({ index: 1 });
    await page.getByLabel('Source').selectOption({ index: 1 });
    await page.getByLabel('Main product').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Create order' }).click();
    await page.getByLabel('Earlier order').selectOption({ index: 1 });
    await page.getByLabel('This order is').selectOption('renewal');
    await page.getByRole('button', { name: 'Create order' }).click();
    await expect(page.getByText('Renewal of an earlier order')).toBeVisible();
  });

  await test.step('change a business rule', async () => {
    await page.getByRole('link', { name: 'Business rules' }).click();
    await page.getByLabel('MISSING, PAY2 is confirmed').check();
    await page.getByLabel('Why is this changing?').fill('Confirmed in a test');
    await page.getByRole('button', { name: 'Save new version' }).click();
    await expect(page.getByText(/^Version 2, from/)).toBeVisible();
    await shot(page, '11-rules');
  });

  await test.step('set agent rates and pay an agent', async () => {
    await page.getByRole('link', { name: 'Agent pay' }).click();
    await expect(page.getByRole('heading', { name: 'Agent pay', level: 1 })).toBeVisible();
    await expect(page.getByText(/installed orders? earns? nothing yet/)).toBeVisible();
    await page.getByRole('link', { name: 'Set the rates' }).click();
    await expect(page.getByRole('heading', { name: 'Agent rates', level: 1 })).toBeVisible();
    const buttons = page.getByRole('button', { name: 'Set rate' });
    await expect(buttons.first()).toBeVisible();
    const count = await buttons.count();
    for (let index = 0; index < count; index += 1) {
      await buttons.nth(index).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Amount per unit').fill('50');
      await dialog.getByLabel('In force from').fill('2020-01-01');
      await dialog.getByRole('button', { name: 'Save rate' }).click();
      await expect(dialog).toBeHidden();
    }
    await expect(page.getByText('No rate')).toHaveCount(0);
    await shot(page, '12-agent-rates');

    await page.getByRole('link', { name: 'Agent pay', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Agent pay', level: 1 })).toBeVisible();
    // The worker calculates the pay within seconds.
    await expect(async () => {
      await page.reload();
      await expect(page.getByText(/earns? nothing yet/)).toHaveCount(0);
      await expect(page.getByRole('table', { name: /Agent pay for/ })).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await page.getByLabel('Month', { exact: true }).fill(date(10).slice(0, 7));
    await expect(page.getByRole('table', { name: /Agent pay for/ })).toBeVisible();
    await shot(page, '13-agent-pay');
    await page.getByRole('link', { name: 'SAIFUL' }).click();
    await expect(page.getByRole('heading', { name: 'SAIFUL', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Amount paid').fill('25.00');
    await dialog.getByLabel('Method').fill('e-transfer');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(dialog).toBeHidden();
    await page.getByLabel('Month', { exact: true }).fill(date(0).slice(0, 7));
    await expect(
      page.getByRole('table', { name: /Pay entries in/ }).getByText('Payment'),
    ).toBeVisible();
    await shot(page, '14-agent-statement');
  });

  await test.step('open every other page', async () => {
    for (const name of [
      'Commission',
      'Exceptions',
      'Customers',
      'Agents and sources',
      'Products',
      'Users',
      'Audit log',
    ]) {
      await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
      await expect(page.getByRole('table').first()).toBeVisible();
      await page.waitForTimeout(500);
      await shot(page, `20-${name.toLowerCase().replaceAll(' ', '-')}`);
    }
  });

  await test.step('add a colleague with fewer rights', async () => {
    await page.getByRole('link', { name: 'Users' }).click();
    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Dana Entry');
    await dialog.getByLabel('Email').fill('dana@example.com');
    await dialog.getByLabel('Data Entry').check();
    await dialog.getByRole('button', { name: 'Add user' }).click();
    const temporary = (await dialog.getByLabel('Temporary password').textContent()) ?? '';
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();

    await page.getByLabel('Email').fill('dana@example.com');
    await page.getByLabel('Password').fill(temporary);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('Current password').fill(temporary);
    await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Repeat new password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Commission' })).toHaveCount(0);
  });

  await test.step('use it on a phone', async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('link', { name: 'Customers' }).click();
    await expect(page.getByRole('heading', { name: 'Customers' })).toBeVisible();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('link', { name: 'Orders' }).click();
    await expect(page.getByRole('table', { name: 'Orders' })).toBeVisible();
    await shot(page, '30-phone');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  await test.step('install the phone app', async () => {
    const manifest = await page.request.get('/manifest.webmanifest');
    expect(await manifest.json()).toMatchObject({ start_url: '/m', display: 'standalone' });
    expect((await page.request.get('/app-icon/maskable')).headers()['content-type']).toBe(
      'image/png',
    );

    await page.goto('/m');
    await expect(page.getByRole('heading', { name: 'Installs' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Phone app' });
    // A login without an agent has no pay to show.
    await expect(tabs.getByRole('link', { name: 'Pay' })).toHaveCount(0);
    await tabs.getByRole('link', { name: 'Orders' }).click();
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    await page.getByLabel('Search').fill('Sample Person');
    await page
      .getByRole('link', { name: /Sample Person/ })
      .first()
      .click();
    await expect(
      page.getByRole('link', { name: 'Open the full order, with its history' }),
    ).toBeVisible();
    await shot(page, '31-phone-app');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    // Signing out of the phone app and back in returns to it, never to another site.
    await tabs.getByRole('link', { name: 'Today' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in\?to=phone$/);
    await page.getByLabel('Email').fill('dana@example.com');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/m$/);
    // Only the name "phone" is read: any other value goes to the CRM's own start page.
    await page.goto('/sign-in?to=//evil.example');
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/orders');
  });

  expect(problems).toEqual([]);
});
