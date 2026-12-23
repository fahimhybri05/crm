import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { allEndpoints, ERROR_CODES, errorCodesOf, type Endpoint } from '@crm/contracts';
import { DEFAULT_ROLES } from '@crm/domain';
import { z } from 'zod';

/**
 * Writes docs/api from the endpoint definitions that the server itself uses. With --check it only
 * compares, so a test can fail when the files are out of date.
 */
const directory = fileURLToPath(new URL('../../docs/api/', import.meta.url));

const TAGS: Readonly<Record<string, [title: string, about: string]>> = {
  auth: ['Sign-in', 'Sessions, two-factor sign-in and your own password.'],
  users: ['Users and roles', 'User accounts and the permissions behind each role.'],
  applicants: [
    'Applicants',
    'People who applied to sell as agents through the website, and how each is handled.',
  ],
  'api-tokens': [
    'API tokens',
    'Read-only tokens for other systems: send one as "Authorization: Bearer <token>". A token reads, as its owner, only what its scopes allow.',
  ],
  retention: [
    'Data retention',
    'Personal data past its retention period, and the purges that remove it. A purge blanks personal fields and keeps every order and amount.',
  ],
  orders: ['Orders', 'Sales from booking to install, with their full history.'],
  payouts: ['Payouts', 'Commission status and amounts.'],
  customers: ['Customers', 'People and businesses behind the orders.'],
  exceptions: ['Exceptions', 'Problems that the rules found and a person must settle.'],
  imports: ['Imports', 'Monthly CSV files: check, save and undo.'],
  agreements: [
    'Agreements',
    'Upload signed agreement PDFs, review what was read from them and create the orders.',
  ],
  files: ['Files', 'Stored files such as agreement PDFs, downloaded under access checks.'],
  reports: ['Reports', 'Figures for the dashboard and the CSV export.'],
  'agent-pay': [
    'Agent pay',
    'What each agent earns per product, monthly pay statements, payments and adjustments.',
  ],
  reference: ['Reference data', 'Agents, portal logins, lead sources and products.'],
  policies: ['Business policies', 'Versioned business rules that can change over time.'],
  audit: ['Audit log', 'Who did what, and when.'],
  system: ['System', 'Health checks for monitoring.'],
};

interface JsonSchema {
  type?: string | string[];
  description?: string;
  format?: string;
  pattern?: string;
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: JsonSchema | boolean;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
}

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
const code = (value: unknown): string =>
  `\`${typeof value === 'string' ? value : JSON.stringify(value)}\``;
/** The file name a curl example saves a download as: the path's last part when it has an extension. */
const downloadName = (path: string): string => {
  const last = path.split('/').at(-1) ?? '';
  return /\.[a-z]+$/.test(last) ? last : 'agreement.pdf';
};
const isSafeLimit = (value: number | undefined): value is number =>
  value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER;

/** Splits "T or null" into T and a flag. */
function withoutNull(schema: JsonSchema): { schema: JsonSchema; nullable: boolean } {
  if (Array.isArray(schema.type)) {
    const [type] = schema.type.filter((name) => name !== 'null');
    return { schema: { ...schema, type: type ?? 'any' }, nullable: schema.type.includes('null') };
  }
  const options = schema.anyOf?.filter((option) => option.type !== 'null');
  if (!schema.anyOf || options?.length !== 1 || !options[0]) return { schema, nullable: false };
  return {
    schema: { ...options[0], ...schema, anyOf: undefined },
    nullable: options.length < schema.anyOf.length,
  };
}

/** The property every shape of a discriminated union fixes to a constant, such as "kind". */
function discriminatorOf(shapes: JsonSchema[]): string | undefined {
  const [first] = shapes;
  return Object.keys(first?.properties ?? {}).find((name) =>
    shapes.every((shape) => shape.properties?.[name]?.const !== undefined),
  );
}

function typeOf(input: JsonSchema): string {
  const { schema, nullable } = withoutNull(input);
  if (schema.oneOf) {
    const key = discriminatorOf(schema.oneOf);
    const name = key
      ? `object, one of ${schema.oneOf.length} shapes by \`${key}\``
      : [...new Set(schema.oneOf.map(typeOf))].join(' or ');
    return nullable ? `${name} or null` : name;
  }
  // A union, such as "a user id or one of me, none": name each kind once.
  const options = schema.anyOf?.filter((option) => option.type !== 'null');
  if (options && options.length > 1) {
    const names = [...new Set(options.map(typeOf))].join(' or ');
    return nullable || options.length < (schema.anyOf?.length ?? 0) ? `${names} or null` : names;
  }
  const name =
    schema.format === 'uuid'
      ? 'UUID'
      : schema.format === 'date'
        ? 'date'
        : schema.format === 'date-time'
          ? 'timestamp'
          : schema.type === 'array'
            ? `list of ${schema.items ? typeOf(schema.items) : 'values'}`
            : schema.type === 'object' && typeof schema.additionalProperties === 'object'
              ? 'map'
              : schema.enum
                ? 'choice'
                : String(schema.type ?? 'JSON value');
  return nullable ? `${name} or null` : name;
}

function detailsOf(input: JsonSchema): string {
  const { schema } = withoutNull(input);
  const choices =
    schema.enum ??
    (schema.const !== undefined ? [schema.const] : undefined) ??
    schema.items?.enum ??
    (typeof schema.additionalProperties === 'object'
      ? schema.additionalProperties.enum
      : undefined);
  const limits: string[] = [];
  if (isSafeLimit(schema.minimum)) limits.push(`minimum ${schema.minimum}`);
  if (isSafeLimit(schema.maximum)) limits.push(`maximum ${schema.maximum}`);
  if (schema.minLength && schema.minLength > 1)
    limits.push(`at least ${schema.minLength} characters`);
  if (schema.maxLength) limits.push(`at most ${schema.maxLength} characters`);
  if (schema.minItems) limits.push(`at least ${schema.minItems} items`);
  if (schema.maxItems) limits.push(`at most ${schema.maxItems} items`);
  if (schema.format === 'email') limits.push('email address');
  return [
    schema.description,
    choices && `One of: ${choices.map(code).join(', ')}`,
    limits.length > 0 && limits.join(', '),
    schema.default !== undefined && `Default: ${code(schema.default)}`,
  ]
    .filter(Boolean)
    .map((part) => String(part).replace(/\.$/, ''))
    .join('. ');
}

type Row = [name: string, type: string, required: boolean, details: string];

/** Lists nested fields as "address.city" and "items[].id". */
function rowsOf(input: JsonSchema, prefix = ''): Row[] {
  const { schema } = withoutNull(input);
  return Object.entries(schema.properties ?? {}).flatMap(([name, property]) => {
    const path = `${prefix}${name}`;
    const row: Row = [
      path,
      typeOf(property),
      schema.required?.includes(name) ?? false,
      detailsOf(property),
    ];
    const inner = withoutNull(property).schema;
    if (inner.oneOf) return [row, ...shapeRows(inner.oneOf, path)];
    const children = inner.items
      ? rowsOf(inner.items, `${path}[].`)
      : typeof inner.additionalProperties === 'object'
        ? rowsOf(inner.additionalProperties, `${path}.*.`)
        : rowsOf(inner, `${path}.`);
    return [row, ...children];
  });
}

/**
 * The fields of a discriminated union: the discriminator once, with every value, then each
 * shape's other fields, marked with the value they belong to.
 */
function shapeRows(shapes: JsonSchema[], path: string): Row[] {
  const key = discriminatorOf(shapes);
  if (!key) return [];
  const values = shapes.map((shape) => shape.properties?.[key]?.const);
  const discriminator: Row = [
    `${path}.${key}`,
    'choice',
    true,
    `One of: ${values.map(code).join(', ')}`,
  ];
  const fields = shapes.flatMap((shape) => {
    const when = `When \`${key}\` is ${code(shape.properties?.[key]?.const)}`;
    return rowsOf(shape, `${path}.`)
      .filter(([name]) => name !== `${path}.${key}`)
      .map(([name, type, required, details]): Row => [
        name,
        type,
        required,
        [when, details].filter(Boolean).join('. '),
      ]);
  });
  return [discriminator, ...fields];
}

const isTransformPipe = (schema: z.core.$ZodType): schema is z.core.$ZodPipe =>
  schema._zod.def.type === 'pipe' &&
  (schema as z.core.$ZodPipe)._zod.def.out._zod.def.type === 'transform';

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema =>
  z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    // A transform's result has no JSON schema. The contracts only use transforms that tidy a
    // value (trim, '' to null), so the output is documented as the input before the transform.
    override: (context) => {
      if (io !== 'output' || !isTransformPipe(context.zodSchema)) return;
      const before = z.toJSONSchema(context.zodSchema._zod.def.in, { io, unrepresentable: 'any' });
      Object.assign(context.jsonSchema, before);
      // The nested document's dialect line does not belong inside a property.
      delete (context.jsonSchema as Record<string, unknown>).$schema;
    },
  }) as JsonSchema;

function table(schema: z.ZodType, io: 'input' | 'output'): string {
  const rows = rowsOf(jsonSchema(schema, io));
  const isInput = io === 'input';
  return [
    isInput ? '| Field | Type | Required | Details |' : '| Field | Type | Details |',
    isInput ? '| --- | --- | --- | --- |' : '| --- | --- | --- |',
    ...rows.map(([name, type, required, details]) =>
      isInput
        ? `| \`${name}\` | ${type} | ${required ? 'yes' : 'no'} | ${cell(details)} |`
        : `| \`${name}\` | ${type} | ${cell(details)} |`,
    ),
  ].join('\n');
}

/** An example value with the right shape for a response. */
function sampleOf(input: JsonSchema): unknown {
  const { schema } = withoutNull(input);
  if (schema.const !== undefined) return schema.const;
  if (schema.oneOf?.[0]) return sampleOf(schema.oneOf[0]);
  if (schema.enum) return schema.enum[0];
  if (schema.format === 'uuid') return '01900000-0000-7000-8000-000000000001';
  if (schema.format === 'date') return '2027-01-04';
  if (schema.format === 'date-time') return '2027-01-04T17:30:00.000Z';
  if (schema.properties) {
    return Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [name, sampleOf(property)]),
    );
  }
  if (schema.type === 'array') return schema.items ? [sampleOf(schema.items)] : [];
  if (schema.type === 'object') {
    return typeof schema.additionalProperties === 'object'
      ? { key: sampleOf(schema.additionalProperties) }
      : {};
  }
  if (schema.type === 'boolean') return true;
  return schema.type === 'string' ? 'text' : 1;
}

function accessOf(endpoint: Endpoint): string {
  if (endpoint.access === 'public') return 'Anyone, without a session.';
  if (endpoint.access === 'partial') return 'Any session, even before sign-in is complete.';
  if (!endpoint.permission) return 'Any signed-in user.';
  const { permission } = endpoint;
  const roles = DEFAULT_ROLES.filter((role) => role.permissions.includes(permission));
  return `Permission \`${permission}\`. Starting roles: ${roles.map((role) => role.name).join(', ')}.`;
}

function curl(endpoint: Endpoint): string {
  const path = endpoint.path.replace(/:\w+/g, '01900000-0000-7000-8000-000000000001');
  const lines = [
    `curl -X ${endpoint.method} "$API${path}"`,
    ...(endpoint.access === 'public' ? [] : ['-b cookies.txt']),
    ...(endpoint.path === '/auth/sign-in' ? ['-c cookies.txt'] : []),
    ...(endpoint.ifMatch ? [`-H 'If-Match: "1"'`] : []),
    ...(endpoint.idempotent ? [`-H "Idempotency-Key: $(uuidgen)"`] : []),
    ...(endpoint.upload
      ? [
          endpoint.tag === 'agreements'
            ? '-F "file=@agreement.pdf;type=application/pdf"'
            : '-F "file=@orders.csv;type=text/csv"',
        ]
      : []),
    ...(endpoint.response === 'csv' || endpoint.response === 'file'
      ? [`-o ${downloadName(endpoint.path)}`]
      : []),
    ...(endpoint.example?.body
      ? [
          '-H "Content-Type: application/json"',
          `-d '${JSON.stringify(endpoint.example.body, null, 2)}'`,
        ]
      : []),
  ];
  return lines.join(' \\\n  ');
}

function section(endpoint: Endpoint): string {
  const { response, status = 200 } = endpoint;
  const headers = [
    ...(endpoint.ifMatch
      ? ['- `If-Match` (required): the `version` you last read, for example `"3"`.']
      : []),
    ...(endpoint.idempotent
      ? ['- `Idempotency-Key` (required): a new UUID for each action. Reuse it only for a retry.']
      : []),
  ];
  const input: [string, z.ZodType | undefined][] = [
    ['Path', endpoint.params],
    ['Query', endpoint.query],
    ['Body (JSON)', endpoint.body],
  ];
  return [
    `## ${endpoint.summary}`,
    `\`${endpoint.method} /api/v1${endpoint.path}\``,
    `**Access:** ${accessOf(endpoint)}`,
    ...(endpoint.rateLimit
      ? [`**Limit:** ${endpoint.rateLimit} requests a minute for each address.`]
      : []),
    ...(endpoint.notes ? [endpoint.notes.map((note) => `- ${note}`).join('\n')] : []),
    ...(headers.length > 0 ? ['### Headers', headers.join('\n')] : []),
    ...input.flatMap(([title, schema]) => (schema ? [`### ${title}`, table(schema, 'input')] : [])),
    ...(endpoint.upload
      ? [
          '### Body (multipart/form-data)',
          `One field named \`file\` that holds the ${endpoint.tag === 'agreements' ? 'PDF' : 'CSV file'}.`,
        ]
      : []),
    `### Response ${status}`,
    response === null
      ? 'No body.'
      : response === 'csv'
        ? 'A CSV file (`text/csv`, UTF-8).'
        : response === 'file'
          ? 'The file itself, in its own content type (such as `application/pdf`, or for `.xlsx` paths an Excel workbook).'
          : table(response, 'output'),
    '### Errors',
    errorCodesOf(endpoint)
      .map((error) => `\`${error}\` (${ERROR_CODES[error][0]})`)
      .join(', '),
    '### Example',
    `\`\`\`bash\n${curl(endpoint)}\n\`\`\``,
    ...(response instanceof z.ZodType
      ? [
          'Response shape, with example values:',
          `\`\`\`json\n${JSON.stringify(sampleOf(jsonSchema(response, 'output')), null, 2)}\n\`\`\``,
        ]
      : []),
  ].join('\n\n');
}

const GENERATED =
  '<!-- Generated by `pnpm docs:api` from packages/contracts. Do not edit by hand. -->';

const tags = [...new Set(allEndpoints.map((endpoint) => endpoint.tag))];
const pages = new Map<string, string>(
  tags.map((tag) => {
    const [title, about] = TAGS[tag] ?? [tag, ''];
    const endpoints = allEndpoints.filter((endpoint) => endpoint.tag === tag);
    const body = [
      GENERATED,
      `# ${title} API`,
      about,
      'Read [the overview](README.md) first: it explains sign-in, errors, paging and headers.',
      ...endpoints.map(section),
    ];
    return [`${tag}.md`, `${body.join('\n\n')}\n`];
  }),
);

const anchor = (summary: string): string =>
  summary
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replaceAll(' ', '-');

pages.set(
  'README.md',
  `${[
    GENERATED,
    '# Sales CRM API',
    'JSON over HTTPS, below `/api/v1`. These pages are generated from the definitions that the server uses to validate requests and responses.',
    '## Sign in',
    [
      '1. `POST /auth/sign-in` sets the cookie `crm_session`. Send this cookie with every later request.',
      '2. Read `next` in the response. If it is not null, do that step first: `two_factor`, `change_password` or `set_up_two_factor`.',
      '3. A browser must call the API from one of the addresses in `ADMIN_ORIGIN`. Changes sent from any other website are refused.',
    ].join('\n'),
    '```bash\nexport API=http://127.0.0.1:4000/api/v1\ncurl -c cookies.txt "$API/auth/sign-in" -H "Content-Type: application/json" \\\n  -d \'{"email":"owner@example.com","password":"your password"}\'\ncurl -b cookies.txt -c cookies.txt "$API/auth/two-factor/verify" \\\n  -H "Content-Type: application/json" -d \'{"code":"123456"}\'\ncurl -b cookies.txt "$API/orders?limit=10"\n```',
    '## Rules for all endpoints',
    [
      '- **Dates.** A business date is `YYYY-MM-DD`. A timestamp is UTC, for example `2027-01-04T17:30:00.000Z`.',
      '- **Money.** Whole cents as an integer. `null` means unknown, which is not the same as 0.',
      '- **Lists.** Send `limit` (1 to 200, default 50). To get the next page, send `nextCursor` back as `cursor`. It is `null` on the last page.',
      '- **Changing a record.** Send its `version` in `If-Match`. If someone else changed it first, you get `version_conflict`: read it again and retry.',
      '- **Actions that must not happen twice.** Send an `Idempotency-Key`. A repeated key returns the first result.',
      '- **Personal data.** Phone and email are partly hidden. The full values need the permission `customers.unmask`, and each read is audited.',
      '- **Rate limit.** 600 requests a minute for each address, unless an endpoint states less.',
      '- **Request ID.** Every response has `x-request-id`. Use it to find the request in the server log.',
      '- **Compatibility.** Fields may be added at any time, so ignore fields that you do not know.',
    ].join('\n'),
    '## Errors',
    'Errors use `application/problem+json` (RFC 9457). Branch on `code`; it never changes.',
    '```json\n{\n  "type": "urn:crm:error:validation_failed",\n  "title": "The request is not valid. See \\"issues\\" for each field.",\n  "status": 400,\n  "code": "validation_failed",\n  "requestId": "0b7c…",\n  "issues": [{ "path": "saleDate", "message": "Invalid ISO date" }]\n}\n```',
    [
      '| Code | Status | Meaning |',
      '| --- | --- | --- |',
      ...Object.entries(ERROR_CODES).map(
        ([error, [status, meaning]]) => `| \`${error}\` | ${status} | ${cell(meaning)} |`,
      ),
    ].join('\n'),
    '## Endpoints',
    ...tags.map((tag) =>
      [
        `### [${TAGS[tag]?.[0] ?? tag}](${tag}.md)\n`,
        '| Method | Path | Purpose | Permission |',
        '| --- | --- | --- | --- |',
        ...allEndpoints
          .filter((endpoint) => endpoint.tag === tag)
          .map(
            (e) =>
              `| ${e.method} | \`${e.path}\` | [${e.summary}](${tag}.md#${anchor(e.summary)}) | ${e.permission ? `\`${e.permission}\`` : (e.access ?? 'signed in')} |`,
          ),
      ].join('\n'),
    ),
    '## Metrics',
    '`GET /metrics` (outside `/api/v1`) returns Prometheus metrics. It exists only when `METRICS_TOKEN` is set, and needs `Authorization: Bearer <token>`.',
  ].join('\n\n')}\n`,
);

if (process.argv.includes('--check')) {
  const existing = readdirSync(directory).sort();
  const isCurrent =
    existing.join() === [...pages.keys()].sort().join() &&
    existing.every((name) => readFileSync(directory + name, 'utf8') === pages.get(name));
  if (!isCurrent) {
    console.error('docs/api is out of date. Run "pnpm docs:api".');
    process.exit(1);
  }
} else {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of pages) writeFileSync(directory + name, text);
  console.info(`Wrote ${pages.size} files to docs/api`);
}
