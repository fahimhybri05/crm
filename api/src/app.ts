import 'reflect-metadata';
import { timingSafeEqual } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import type { Endpoint } from '@crm/contracts';
import { createPrismaClient, type PrismaClient } from '@crm/db';
import { Module, type DynamicModule, type ExecutionContext } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { collectDefaultMetrics, Histogram, Registry } from 'prom-client';
import { AgentPayController } from './agent-pay/agent-pay.controller.js';
import { AgentPayService } from './agent-pay/agent-pay.service.js';
import {
  AgreementsController,
  OrderAgreementsController,
} from './agreements/agreements.controller.js';
import { AgreementsService } from './agreements/agreements.service.js';
import { OrderAgreementsService } from './agreements/order-agreements.service.js';
import { ManualLinesController, ManualLinesService } from './commission/manual-lines.service.js';
import { CommissionController } from './commission/commission.controller.js';
import { CommissionService } from './commission/commission.service.js';
import { CommissionEngine } from './commission/engine.js';
import { PeriodsService } from './commission/periods.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { SessionService } from './auth/session.service.js';
import { AccessGuard } from './common/access.guard.js';
import { ContractInterceptor } from './common/contract.interceptor.js';
import { PolicyService } from './common/policy.service.js';
import { ProblemFilter } from './common/problem.filter.js';
import { ENDPOINT } from './common/route.js';
import { CONFIG, FILE_STORAGE, MAILER, PRISMA } from './common/tokens.js';
import type { Config } from './config.js';
import { FilesController } from './files/files.controller.js';
import { LocalFileStorage } from './files/storage.js';
import { LeadsController } from './leads/leads.controller.js';
import { LeadsService } from './leads/leads.service.js';
import { CmsController } from './cms/cms.controller.js';
import { CmsService } from './cms/cms.service.js';
import { createMailer, type Mailer } from './outbox/mailer.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { AdSpendController } from './ad-spend/ad-spend.controller.js';
import { AdSpendService } from './ad-spend/ad-spend.service.js';
import { ReconciliationController } from './reconciliation/reconciliation.controller.js';
import { ReconciliationService } from './reconciliation/reconciliation.service.js';
import { SuggestionsService } from './commission/suggestions.service.js';
import { Notifier } from './notifications/notifier.js';
import { OutboxController } from './outbox/outbox.controller.js';
import { OutboxRelay } from './outbox/outbox-relay.js';
import { WebsiteController } from './website/website.controller.js';
import { ImportProcessor } from './imports/import-processor.js';
import { ImportReportService } from './imports/import-report.service.js';
import { ApiTokensController } from './api-tokens/api-tokens.controller.js';
import { ApiTokensService } from './api-tokens/api-tokens.service.js';
import { RetentionController } from './retention/retention.controller.js';
import { RetentionService } from './retention/retention.service.js';
import { ApplicantsService } from './public-services/applicants.service.js';
import { PublicServicesController } from './public-services/public-services.controller.js';
import { PublicServicesService } from './public-services/public-services.service.js';
import { ImportsController } from './imports/imports.controller.js';
import { CustomersController } from './modules/customers.controller.js';
import { ExceptionsController } from './modules/exceptions.controller.js';
import { GovernanceController } from './modules/governance.controller.js';
import { JobsService } from './modules/jobs.service.js';
import { OrderStatusesController } from './modules/order-statuses.controller.js';
import { ReferenceController } from './modules/reference.controller.js';
import { SavedViewsController } from './modules/saved-views.controller.js';
import { SavedViews } from './modules/saved-views.service.js';
import { ReportsController } from './modules/reports.controller.js';
import { SystemController } from './modules/system.controller.js';
import { UsersController } from './modules/users.controller.js';
import { BulkOrders } from './orders/bulk-orders.js';
import { OrderDeletion } from './orders/order-deletion.js';
import { OrderReader } from './orders/order-reader.js';
import { OrderWriter } from './orders/order-writer.js';
import { OrdersController } from './orders/orders.controller.js';
import { Reconciler } from './orders/reconciler.js';

const DEFAULT_RATE_LIMIT = 600;

const rateLimit = (context: ExecutionContext): number =>
  (Reflect.getMetadata(ENDPOINT, context.getHandler()) as Endpoint | undefined)?.rateLimit ??
  DEFAULT_RATE_LIMIT;

@Module({})
class AppModule {}

/**
 * The whole API. `mailer` defaults to the SMTP server in the settings; tests pass one that keeps
 * the messages.
 */
export function appModule(
  config: Config,
  prisma: PrismaClient,
  mailer: Mailer | null = createMailer(config),
): DynamicModule {
  return {
    module: AppModule,
    imports: [
      ThrottlerModule.forRoot({
        throttlers: [{ ttl: 60_000, limit: rateLimit }],
        skipIf: () => !config.rateLimits,
      }),
    ],
    controllers: [
      SystemController,
      AuthController,
      UsersController,
      OrdersController,
      CustomersController,
      ExceptionsController,
      ImportsController,
      PublicServicesController,
      ApiTokensController,
      RetentionController,
      AgreementsController,
      OrderAgreementsController,
      ManualLinesController,
      FilesController,
      ReportsController,
      AgentPayController,
      CommissionController,
      ReferenceController,
      OrderStatusesController,
      SavedViewsController,
      GovernanceController,
      LeadsController,
      CmsController,
      WebsiteController,
      OutboxController,
      NotificationsController,
      AdSpendController,
      ReconciliationController,
    ],
    providers: [
      { provide: CONFIG, useValue: config },
      { provide: PRISMA, useValue: prisma },
      { provide: FILE_STORAGE, useValue: new LocalFileStorage(config.files.storageDir) },
      { provide: MAILER, useValue: mailer },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: AccessGuard },
      { provide: APP_INTERCEPTOR, useClass: ContractInterceptor },
      { provide: APP_FILTER, useClass: ProblemFilter },
      AuthService,
      SessionService,
      PolicyService,
      OrderReader,
      OrderWriter,
      BulkOrders,
      OrderDeletion,
      AgreementsService,
      OrderAgreementsService,
      ManualLinesService,
      SavedViews,
      AgentPayService,
      CommissionEngine,
      CommissionService,
      PeriodsService,
      Reconciler,
      ImportProcessor,
      ImportReportService,
      ApplicantsService,
      ApiTokensService,
      RetentionService,
      PublicServicesService,
      JobsService,
      LeadsService,
      CmsService,
      OutboxRelay,
      NotificationsService,
      AdSpendService,
      ReconciliationService,
      SuggestionsService,
      Notifier,
    ],
  };
}

export interface App {
  nest: NestFastifyApplication;
  prisma: PrismaClient;
  close(): Promise<void>;
}

export async function createApp(
  config: Config,
  options: { mailer?: Mailer | null } = {},
): Promise<App> {
  const prisma = createPrismaClient(config.databaseUrl, {
    maxConnections: config.databasePoolSize,
  });
  const adapter = new FastifyAdapter({
    // Only a proxy on this machine may say who the visitor is; others could invent an address.
    trustProxy: config.trustProxy ? 'loopback' : false,
    bodyLimit: 1024 * 1024,
    genReqId: () => crypto.randomUUID(),
    logger: {
      level: config.logLevel,
      // Search text can hold a customer's name, so only the path of a request is logged.
      serializers: {
        req: (request: { method: string; url: string }) => ({
          method: request.method,
          path: request.url.split('?')[0],
        }),
      },
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    },
  });
  const nest = await NestFactory.create<NestFastifyApplication>(
    appModule(config, prisma, options.mailer === undefined ? createMailer(config) : options.mailer),
    adapter,
    { logger: config.logLevel === 'silent' ? false : ['fatal', 'error', 'warn', 'log'] },
  );
  nest.setGlobalPrefix('api/v1');
  await nest.register(cookie);
  await nest.register(helmet);
  // The public website calls the public endpoints from the visitor's browser, so the form
  // reaches the API with the visitor's own address. Nothing else is shared across origins:
  // the admin app runs on its own origin through the same-origin rule and the session cookie.
  await nest.register(cors, {
    hook: 'preHandler',
    delegator: (request, callback) => {
      const isPublic = (request.url ?? '').startsWith('/api/v1/public/');
      callback(null, {
        origin: isPublic && config.websiteOrigins.length > 0 ? config.websiteOrigins : false,
        methods: ['GET', 'POST'],
        allowedHeaders: ['content-type'],
        credentials: false,
        maxAge: 600,
      });
    },
  });
  await nest.register(multipart, {
    // Each upload endpoint checks its own, lower limit.
    limits: { files: 1, fields: 5, fileSize: config.files.agreementMaxBytes },
  });
  const server = nest.getHttpAdapter().getInstance();
  server.addHook('onSend', async (request, reply) => {
    void reply.header('x-request-id', request.id).header('cache-control', 'no-store');
  });
  if (config.metricsToken) addMetrics(server, config.metricsToken);
  await nest.init();
  await server.ready();
  return {
    nest,
    prisma,
    close: async () => {
      await nest.close();
      await prisma.$disconnect();
    },
  };
}

function addMetrics(
  server: ReturnType<ReturnType<NestFastifyApplication['getHttpAdapter']>['getInstance']>,
  token: string,
): void {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const duration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Time to answer a request',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });
  server.addHook('onResponse', async (request, reply) => {
    const labels = {
      method: request.method,
      route: request.routeOptions.url ?? 'unknown',
      status: reply.statusCode,
    };
    duration.observe(labels, reply.elapsedTime / 1000);
  });
  const expected = Buffer.from(`Bearer ${token}`);
  server.get('/metrics', async (request, reply) => {
    const given = Buffer.from(request.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply.status(401).send();
    }
    return reply.header('content-type', registry.contentType).send(await registry.metrics());
  });
}
