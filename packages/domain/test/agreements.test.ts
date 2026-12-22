import { describe, expect, it } from 'vitest';
import {
  boundText,
  INITIAL_POLICY,
  isOrderNumber,
  fileNameHint,
  findPdf,
  needsReview,
  parseAgreement,
  parseMoney,
  parseWrittenDate,
  serviceLineKey,
  suggestProducts,
} from '../src/index.js';

/** A synthetic summary laid out like the provider's, as pdftotext -layout prints it. */
const summary = (
  change: { account?: string; monthly?: string; extra?: string } = {},
) => `Docusign Envelope ID: 11111111-2222-3333-4444-555555555555


        CRITICAL INFORMATION SUMMARY

           YOUR INFORMATION

           Name: Test Customer
           Service Address: 12-100 Sample St, Testville, BC, V1A 1A1
           Mailing Address: 12-100 Sample St, Testville, BC, V1A 1A1
           Account Number: ${change.account ?? '099-0000-0001'}

        Plan Details for Internet and TV Services, current as of 3 December 2026

           Minimum Monthly Charges                                                     ${change.monthly ?? '$166.00'}
           One-Time Charges                                                               $29.00

        Internet (Services provided for the fixed term of the ValuePlan Commitment Period)
        Sample Internet 500 (Gateway rental included)                                    $130.00
              Sample Promotion (03-Dec-2026 - 02-Dec-2028)                               -$60.00

        Sample Gateway Rental                                                              $0.00

        TV (Services provided for the fixed term of the ValuePlan Commitment Period)
        Sample TV Plus                                                                    $85.00
              Bundle Promotion (03-Dec-2026 - 02-Dec-2028)                               -$28.00

        Sample Box (x2)                                                                   $15.00

        An Early Cancellation Fee of $360 applies to the above services.

        Internet (Services provided on a month-to-month basis and renewing each invoice due
        Sample StreamSaver with a description long enough that it wraps                  $24.00
        onto the next line
        Free Channels                                                                     $0.00
        Starting soon, a card processing charge applies to bills paid by credit card, as the fine print explains.

        One-Time Fees & Charges
        Bill Credit*                                                                     -$50.00
\fDocusign Envelope ID: 11111111-2222-3333-4444-555555555555
        Internet (Services provided for the fixed term of the ValuePlan Commitment Period)
        Repeated Later In The Agreement                                                  $999.00
${change.extra ?? ''}`;

const bytes = (text: string) => new TextEncoder().encode(text);

describe('findPdf', () => {
  it('finds a PDF wrapped in blank lines and a trailing web page', () => {
    const pdf = '%PDF-1.5\n1 0 obj <<>> endobj\n%%EOF\n';
    const file = bytes(`\n\n\n${pdf}<html><body>portal</body></html>`);
    const span = findPdf(file);
    expect(
      span.ok && new TextDecoder().decode(file.subarray(span.value.start, span.value.end)),
    ).toBe(pdf);
  });

  it('refuses files that are not PDFs, encrypted PDFs and PDFs with scripts', () => {
    expect(findPdf(bytes('<html></html>'))).toEqual({ ok: false, error: 'not_pdf' });
    expect(findPdf(bytes(`${' '.repeat(2000)}%PDF-1.5\n%%EOF`))).toEqual({
      ok: false,
      error: 'not_pdf',
    });
    expect(findPdf(bytes('%PDF-1.7\n<< /Encrypt 5 0 R >>\n%%EOF'))).toEqual({
      ok: false,
      error: 'encrypted',
    });
    expect(findPdf(bytes('%PDF-1.7\n<< /S /JavaScript /JS (x) >>\n%%EOF'))).toEqual({
      ok: false,
      error: 'active_content',
    });
  });
});

describe('the Rogers critical information summary', () => {
  it('reads the customer, account, address, date, charge and priced lines', () => {
    const fields = parseAgreement(summary());
    expect(fields).toMatchObject({
      template: 'rogers_cis',
      reference: '11111111-2222-3333-4444-555555555555',
      customerName: { value: 'Test Customer', confidence: 'high', source: 'pdf' },
      accountNumber: { value: '099-0000-0001', confidence: 'high' },
      serviceAddress: {
        value: {
          street: '12-100 Sample St',
          city: 'Testville',
          province: 'BC',
          postalCode: 'V1A 1A1',
        },
      },
      saleDate: { value: '2026-12-03' },
      monthlyCents: { value: 16600 },
      warnings: [],
    });
    expect(
      fields.services.map((line) => [line.section, line.kind, line.text, line.amountCents]),
    ).toEqual([
      ['Internet', 'service', 'Sample Internet 500 (Gateway rental included)', 13000],
      ['Internet', 'promotion', 'Sample Promotion (03-Dec-2026 - 02-Dec-2028)', -6000],
      ['Internet', 'equipment', 'Sample Gateway Rental', 0],
      ['TV', 'service', 'Sample TV Plus', 8500],
      ['TV', 'promotion', 'Bundle Promotion (03-Dec-2026 - 02-Dec-2028)', -2800],
      ['TV', 'equipment', 'Sample Box (x2)', 1500],
      [
        'Internet',
        'service',
        'Sample StreamSaver with a description long enough that it wraps onto the next line',
        2400,
      ],
      ['Internet', 'equipment', 'Free Channels', 0],
    ]);
    expect(needsReview(fields)).toBe(false);
  });

  it('flags lines that do not add up to the monthly charges', () => {
    const fields = parseAgreement(summary({ monthly: '$1,130.50' }));
    expect(fields.monthlyCents?.value).toBe(113050);
    expect(fields.warnings).toEqual(['The service lines do not add up to the monthly charges']);
    expect(needsReview(fields)).toBe(true);
  });

  it('flags an account number of an unusual form for review', () => {
    const fields = parseAgreement(summary({ account: '12345' }));
    expect(fields.accountNumber).toMatchObject({ value: '12345', confidence: 'low' });
    expect(needsReview(fields)).toBe(true);
  });
});

describe('an unknown document', () => {
  it('finds only loose patterns, at low confidence, and leaves the provider phone out', () => {
    const fields = parseAgreement(
      'Call 1-888-472-2222.\nReach me at (416) 555-0123 or someone@example.com, T2T 2T2',
    );
    expect(fields).toMatchObject({
      template: 'unknown',
      phone: { value: '+14165550123', confidence: 'low' },
      email: { value: 'someone@example.com', confidence: 'low' },
      serviceAddress: { value: { postalCode: 'T2T 2T2' } },
      customerName: null,
    });
    expect(needsReview(fields)).toBe(true);
  });
});

describe('helpers', () => {
  it('reads written dates and refuses impossible ones', () => {
    expect(parseWrittenDate('11 December 2026')).toBe('2026-12-11');
    expect(parseWrittenDate('December 14, 2026')).toBe('2026-12-14');
    expect(parseWrittenDate('31 February 2026')).toBeNull();
    expect(parseWrittenDate('soon')).toBeNull();
  });

  it('reads money as cents', () => {
    expect(parseMoney('$1,234.50')).toBe(123450);
    expect(parseMoney('-$60.00')).toBe(-6000);
    expect(parseMoney('$0.00')).toBe(0);
    expect(parseMoney('60')).toBeNull();
  });

  it('suggests a name and phone from the file name', () => {
    expect(fileNameHint('Test Person-4165550123.pdf')).toEqual({
      name: 'Test Person',
      phone: '+14165550123',
    });
    expect(fileNameHint('Test Person 416 555 0123.pdf')).toEqual({
      name: 'Test Person',
      phone: '+14165550123',
    });
    expect(fileNameHint('123456_future.pdf')).toEqual({ name: null, phone: null });
  });
});

describe('file name hints', () => {
  it('needs at least two words for a name', () => {
    expect(fileNameHint('scan.pdf')).toEqual({ name: null, phone: null });
    expect(fileNameHint('Jo Ann Smith 416 555 0123.pdf').name).toBe('Jo Ann Smith');
  });
});

describe('product suggestions', () => {
  it('keys a line without its price or plan code', () => {
    expect(serviceLineKey('Internet  1 Gig (WBAB) $85.00')).toBe('INTERNET 1 GIG');
    expect(serviceLineKey('TV Plus,')).toBe('TV PLUS');
  });

  it('suggests only remembered products, once per line, and skips equipment and free lines', () => {
    const services = [
      { section: 'Internet', kind: 'service' as const, text: 'Internet 1 Gig', amountCents: 8500 },
      { section: 'Internet', kind: 'service' as const, text: 'internet 1 gig', amountCents: 8500 },
      { section: 'TV', kind: 'service' as const, text: 'TV Plus', amountCents: 2000 },
      { section: 'Internet', kind: 'equipment' as const, text: 'Gateway', amountCents: 0 },
      { section: 'TV', kind: 'service' as const, text: 'Free Channels', amountCents: 0 },
    ];
    const aliases = new Map([['INTERNET 1 GIG', 'p1']]);
    expect(suggestProducts(services, aliases)).toEqual([
      { key: 'INTERNET 1 GIG', text: 'Internet 1 Gig', productId: 'p1' },
      { key: 'TV PLUS', text: 'TV Plus', productId: null },
    ]);
  });
});

describe('untrusted text', () => {
  it('cuts long lines and merges runs of blank lines', () => {
    expect(boundText(`a\r\n\n  \n\nb\n${'x'.repeat(600)}`)).toBe(`a\n\nb\n${'x'.repeat(500)}`);
  });

  it('reads a crafted megabyte of whitespace quickly', () => {
    const crafted = `CRITICAL INFORMATION SUMMARY\nAccount Number: 099-1234-5678\n${' '.repeat(1_000_000)}$1.00\n${'\n'.repeat(1_000_000)}x`;
    const started = performance.now();
    expect(parseAgreement(crafted).template).toBe('rogers_cis');
    expect(parseAgreement(' '.repeat(1_000_000)).template).toBe('unknown');
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

/** A synthetic portal confirmation, as pdftotext prints it after OCR. */
const confirmation = (
  change: { column?: string; subtotal?: string } = {},
) => `12/14/26, 2:13 AM   portal.example/OrderConfirmation.aspx

        ROGERS          Welcome: Test Agent (Test.Agent@Example.com) Your session will expire in 29:53 MM:SS

      You order successfully processed.
      Order K1234567 has been successfully updated to Submitted status.

       Order Type                       Order #                              Date                     Time
       Business                         ${change.column ?? 'K1234567'}                             December 13, 2026        09:12 PM

       MONTHLY FEES

       Business Internet

       Business Internet 1500(WBAB)                                                                    $252.99
       CDY: Business Internet Offer 36mos - Ontario(HSI) (CDY)                         1               -$55.00
       T7V:Bus.Internet Offer 36mos. Term - Ontario(HSI) (T7V)                         1              -$128.00
       Business Internet Gateway.                                                      1                 $0.00

       Sub Total for Monthly Fees                                                                       ${change.subtotal ?? '$69.99'}

       Installation Option
       Pro installation (WPIB).                                                        1                $99.00
`;

describe('the portal order confirmation', () => {
  it('reads the order number, type, date, login and monthly fees', () => {
    const fields = parseAgreement(confirmation());
    expect(fields).toMatchObject({
      template: 'oasys_confirmation',
      orderNumber: { value: 'K1234567', confidence: 'high' },
      saleDate: { value: '2026-12-13' },
      orderType: { value: 'business' },
      portalLogin: { value: 'test.agent@example.com' },
      monthlyCents: { value: 6999 },
      customerName: null,
      warnings: [],
    });
    expect(fields.services.map((line) => [line.kind, line.text, line.amountCents])).toEqual([
      ['service', 'Business Internet 1500(WBAB)', 25299],
      ['promotion', 'CDY: Business Internet Offer 36mos - Ontario(HSI) (CDY)', -5500],
      ['promotion', 'T7V:Bus.Internet Offer 36mos. Term - Ontario(HSI) (T7V)', -12800],
      ['equipment', 'Business Internet Gateway', 0],
    ]);
    // The customer's name comes only from the file name, so a person always checks it.
    expect(needsReview(fields)).toBe(true);
  });

  it('marks a number OCR read two ways, and fees that do not add up', () => {
    const fields = parseAgreement(confirmation({ column: 'K1284567', subtotal: '$79.99' }));
    expect(fields.orderNumber).toMatchObject({ value: 'K1234567', confidence: 'low' });
    expect(fields.warnings).toEqual([
      'The order number could not be checked twice',
      'The service lines do not add up to the monthly charges',
    ]);
  });
});

describe('order numbers', () => {
  it('takes a K number only when the business rules call it an order number', () => {
    expect(isOrderNumber('0001234567890', INITIAL_POLICY)).toBe(true);
    expect(isOrderNumber('K1234567', INITIAL_POLICY)).toBe(false);
    expect(
      isOrderNumber('K1234567', { ...INITIAL_POLICY, businessNumberMeaning: 'order_number' }),
    ).toBe(true);
  });
});
