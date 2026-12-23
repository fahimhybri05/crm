import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  api,
  errorCodesOf,
  problemSchema,
  toHttpRequest,
  type ClientOptions,
  type ClientRequestOf,
  type Endpoint,
  type Problem,
  type ResponseOf,
} from '@crm/contracts';
import { seed, SYSTEM_USER_ID, type DatabaseProvider } from '@crm/db';
import { startServer } from '@crm/db/testing';
import { expect } from 'vitest';
import { createApp, type App } from '../src/app.js';
import { hashPassword } from '../src/auth/auth.service.js';
import { totpAt, totpStep } from '../src/auth/crypto.js';
import { parseConfig } from '../src/config.js';
import { JobsService } from '../src/modules/jobs.service.js';
import type { Email } from '../src/outbox/mailer.js';

export const PASSWORD = 'a long test password';
const ORIGIN = 'https://crm.example.com';
export const SECOND_ORIGIN = 'http://192.168.1.10:3000';
export const WEBSITE_ORIGIN = 'https://www.example.com';
export const APP_SECRET = 'test-secret-test-secret-test-secret';
/** The only Turnstile answer the stand-in for Cloudflare accepts. */
export const TURNSTILE_PASS = 'turnstile-pass-token';

export const REVALIDATE_SECRET = 'test-revalidate-secret-test-revalidate';

/** A refresh request the website stand-in received. */
export interface Revalidation {
  secret: string | undefined;
  paths: string[];
}

/**
 * Stands in for the outside services: it answers Turnstile checks like Cloudflare does, and
 * records the website's cache refresh requests, without the network.
 */
async function startStandIns(): Promise<{
  turnstileUrl: string;
  revalidateUrl: string;
  revalidations: Revalidation[];
  server: Server;
}> {
  const revalidations: Revalidation[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.url === '/revalidate') {
        const secret = request.headers['x-revalidate-secret'];
        revalidations.push({
          secret: typeof secret === 'string' ? secret : undefined,
          paths: (JSON.parse(body) as { paths: string[] }).paths,
        });
        response.end('{}');
        return;
      }
      const form = new URLSearchParams(body);
      const success =
        form.get('secret') === 'test-turnstile-secret' && form.get('response') === TURNSTILE_PASS;
      response.end(JSON.stringify({ success }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  return {
    turnstileUrl: `${base}/siteverify`,
    revalidateUrl: `${base}/revalidate`,
    revalidations,
    server,
  };
}

interface Reply<T> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** A browser-like caller that keeps its session cookie. */
export class Client {
  cookie = '';
  origin = ORIGIN;

  constructor(private readonly app: App) {}

  async raw(request: {
    method: 'GET' | 'POST' | 'PATCH' | 'PUT';
    url: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  }): Promise<Reply<unknown>> {
    const response = await this.app.nest.inject({
      method: request.method,
      url: `/api/v1${request.url}`,
      headers: { origin: this.origin, cookie: this.cookie, ...request.headers },
      ...(request.body !== undefined && { payload: request.body }),
    });
    const session = response.cookies.find((cookie) => cookie.name === 'crm_session');
    if (session) this.cookie = `crm_session=${session.value}`;
    const type = String(response.headers['content-type']);
    const isJson = /json/.test(type);
    return {
      status: response.statusCode,
      // Workbooks are binary; decoding them as text would damage them.
      body: isJson
        ? response.json()
        : /spreadsheetml/.test(type)
          ? response.rawPayload
          : response.body,
      headers: response.headers,
    };
  }

  /** Calls an endpoint and expects its documented success status. */
  async ok<E extends Endpoint>(
    endpoint: E,
    request?: ClientRequestOf<E>,
    options: ClientOptions = {},
  ): Promise<ResponseOf<E>> {
    const reply = await this.raw(toHttpRequest(endpoint, request, withKey(endpoint, options)));
    expect(reply.status, JSON.stringify(reply.body)).toBe(endpoint.status ?? 200);
    return reply.body as ResponseOf<E>;
  }

  /** Calls an endpoint and returns its problem, which must be a documented one. */
  async fails<E extends Endpoint>(
    endpoint: E,
    request?: ClientRequestOf<E>,
    options: ClientOptions = {},
  ): Promise<Problem> {
    const reply = await this.raw(toHttpRequest(endpoint, request, withKey(endpoint, options)));
    const problem = problemSchema.parse(reply.body);
    expect(problem.status).toBe(reply.status);
    expect(errorCodesOf(endpoint), `${endpoint.method} ${endpoint.path}`).toContain(problem.code);
    return problem;
  }

  upload(csv: string | Buffer, fileName = 'orders.csv') {
    return this.sendFile('/imports', csv, fileName, 'text/csv') as Promise<
      Reply<ResponseOf<typeof api.imports.upload>>
    >;
  }

  /** Sends one file as multipart/form-data, as the admin's upload forms do. */
  sendFile(url: string, content: string | Buffer, fileName: string, type: string) {
    const boundary = 'crm-test-boundary';
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${type}\r\n\r\n`;
    return this.raw({
      method: 'POST',
      url,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat([
        Buffer.from(head),
        Buffer.from(content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  }
}

const withKey = (endpoint: Endpoint, options: ClientOptions): ClientOptions =>
  endpoint.idempotent ? { idempotencyKey: randomUUID(), ...options } : options;

/** Extra settings for a test user. */
export interface UserSetup {
  agentId?: string;
  access?: {
    orderScope?: 'all' | 'assigned' | 'own';
    canViewCommission?: boolean;
    canChangeStatus?: boolean;
    canExport?: boolean;
    canViewLeads?: boolean;
  };
}

export interface World {
  app: App;
  client(): Client;
  /** Signs in as a new user with this role, completing two-factor when the role needs it. */
  as(role: string, setup?: UserSetup): Promise<Client>;
  createUser(role: string, setup?: UserSetup): Promise<{ id: string; email: string }>;
  runJobs(): Promise<void>;
  /** Cache refresh requests the website stand-in received, oldest first. */
  revalidations: Revalidation[];
  /** Emails the API sent, oldest first. Tests may empty it. */
  mail: Email[];
  stop(): Promise<void>;
}

export async function startWorld(provider: DatabaseProvider): Promise<World> {
  const server = await startServer(provider);
  const storageDir = mkdtempSync(join(tmpdir(), 'crm-files-'));
  const standIns = await startStandIns();
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('../../packages/db', import.meta.url)),
    env: { ...process.env, DATABASE_URL: server.url },
    stdio: 'pipe',
  });
  const mail: Email[] = [];
  const app = await createApp(
    parseConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
      DATABASE_URL: server.url,
      APP_SECRET,
      ADMIN_ORIGIN: `${ORIGIN},${SECOND_ORIGIN}`,
      METRICS_TOKEN: 'metrics-token-for-tests',
      FILE_STORAGE_DIR: storageDir,
      AGREEMENT_BATCH_LIMIT: '3',
      // Tests never depend on OCR being installed; the parser has its own tests.
      OCRMYPDF_PATH: 'crm-test-no-ocrmypdf',
      WEBSITE_ORIGIN,
      // As behind the usual reverse proxy, so a test can stand for several client addresses.
      TRUST_PROXY: 'true',
      TURNSTILE_SECRET: 'test-turnstile-secret',
      TURNSTILE_VERIFY_URL: standIns.turnstileUrl,
      WEBSITE_REVALIDATE_URL: standIns.revalidateUrl,
      WEBSITE_REVALIDATE_SECRET: REVALIDATE_SECRET,
    }),
    { mailer: { send: async (email) => void mail.push(email) } },
  );
  const { prisma } = app;
  await seed(prisma);
  const passwordHash = await hashPassword(PASSWORD);

  const createUser = async (roleCode: string, setup: UserSetup = {}) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    return prisma.user.create({
      data: {
        email: `${roleCode}-${randomUUID().slice(0, 8)}@example.com`,
        displayName: `Test ${roleCode}`,
        passwordHash,
        agentId: setup.agentId ?? null,
        createdById: SYSTEM_USER_ID,
        roles: { create: { roleId: role.id } },
        ...(setup.access && {
          access: { create: { ...setup.access, createdById: SYSTEM_USER_ID } },
        }),
      },
    });
  };
  return {
    app,
    client: () => new Client(app),
    createUser,
    as: async (role, setup) => {
      const { email } = await createUser(role, setup);
      const client = new Client(app);
      const session = await client.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      if (session.next === 'set_up_two_factor') {
        const { secret } = await client.ok(api.auth.startTwoFactor);
        await client.ok(api.auth.confirmTwoFactor, { body: { code: totpAt(secret, totpStep()) } });
      }
      return client;
    },
    runJobs: () => app.nest.get(JobsService).tick(),
    revalidations: standIns.revalidations,
    mail,
    stop: async () => {
      await app.close();
      await server.stop();
      await new Promise((resolve) => standIns.server.close(resolve));
      rmSync(storageDir, { recursive: true, force: true });
    },
  };
}
