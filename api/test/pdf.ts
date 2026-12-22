/**
 * Builds a small, valid PDF that shows the given lines in a monospaced font, so pdftotext -layout
 * gives the columns back. For tests only: agreements in tests are always synthetic.
 */
export function textPdf(lines: readonly string[]): Buffer {
  const escape = (line: string) => line.replace(/[\\()]/g, (char) => `\\${char}`);
  const stream = [
    'BT /F1 8 Tf 10 TL 30 770 Td',
    ...lines.map((line) => `(${escape(line)}) Tj T*`),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** A synthetic agreement laid out like the provider's critical information summary. */
export const agreementLines = (account: string, name = 'Test Customer'): string[] => [
  'Docusign Envelope ID: 11111111-2222-3333-4444-555555555555',
  '',
  '   CRITICAL INFORMATION SUMMARY',
  '',
  '      YOUR INFORMATION',
  `      Name: ${name}`,
  '      Service Address: 12-100 Sample St, Testville, BC, V1A 1A1',
  '      Mailing Address: 12-100 Sample St, Testville, BC, V1A 1A1',
  `      Account Number: ${account}`,
  '',
  '   Plan Details for Internet and TV Services, current as of 3 December 2026',
  '',
  '      Minimum Monthly Charges                                            $70.00',
  '',
  '   Internet (Services provided for the fixed term of the ValuePlan Commitment Period)',
  '   Sample Internet 500 (Gateway rental included)                      $130.00',
  '         Sample Promotion (03-Dec-2026 - 02-Dec-2028)                 -$60.00',
  '',
  '   Sample Gateway Rental                                               $0.00',
  '',
  '   An Early Cancellation Fee of $360 applies to the above services.',
];
