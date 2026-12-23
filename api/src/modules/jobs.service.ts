import type { PrismaClient } from '@crm/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgreementsService } from '../agreements/agreements.service.js';
import { SessionService } from '../auth/session.service.js';
import { isUniqueViolation } from '../common/api-error.js';
import { CommissionEngine } from '../commission/engine.js';
import { businessToday, toDate } from '../common/format.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { ImportProcessor } from '../imports/import-processor.js';
import { ImportRowOrderBackfill } from '../imports/import-row-orders.js';
import { Notifier } from '../notifications/notifier.js';
import { OutboxRelay } from '../outbox/outbox-relay.js';
import { Reconciler } from '../orders/reconciler.js';
import { backfillOrderTypes } from '../orders/order-type.js';
import { backfillOrderStatuses } from '../orders/status-book.js';
import { RetentionService } from '../retention/retention.service.js';

const LOCK_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const AGREEMENT_PASS_MS = 60_000;
const AGREEMENTS_PER_PASS = 20;

/** Background work. Several workers can run at once: each step is claimed in the database. */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);
  private readonly importRowOrders: ImportRowOrderBackfill;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(ImportProcessor) private readonly imports: ImportProcessor,
    @Inject(Reconciler) private readonly reconciler: Reconciler,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(CommissionEngine) private readonly commission: CommissionEngine,
    @Inject(AgreementsService) private readonly agreements: AgreementsService,
    @Inject(OutboxRelay) private readonly outbox: OutboxRelay,
    @Inject(Notifier) private readonly notifier: Notifier,
    @Inject(RetentionService) private readonly retention: RetentionService,
  ) {
    this.importRowOrders = new ImportRowOrderBackfill(prisma);
  }

  /** Does everything that is due now. */
  async tick(): Promise<void> {
    await this.daily('reconcile', async () => {
      const result = await this.reconciler.checkAll();
      this.logger.log(`Checked ${result.checked} orders, changed ${result.changed}`);
    });
    await this.daily('delete-expired-sessions', () => this.sessions.deleteExpired());
    await this.daily('retention-clean-up', () => this.retention.dailyCleanUp());
    // Once a day, from the hour in Business rules: before it, the job is not started at all.
    // Once it has run today, the policy is not read again on every pass.
    if (!(await this.doneToday('install-digest')) && (await this.notifier.digestDue())) {
      await this.daily('install-digest', async () => {
        const queued = await this.notifier.queueInstallDigests();
        if (queued > 0) this.logger.log(`Queued the install-tomorrow email for ${queued} users`);
      });
    }
    // Early in the pass, so a new-lead email does not wait behind imports and scans.
    await this.outbox.relay();
    while (await this.imports.runNext());
    await this.readAgreements();
    await this.fillOrderStatuses();
    // After imports, so that installs from an import earn in the same pass.
    const synced = await this.commission.sweep();
    if (synced.orders + synced.months > 0) {
      this.logger.log(`Commission: synced ${synced.orders} orders and ${synced.months} months`);
    }
  }

  /**
   * Reads waiting uploads, a bounded number and time per pass so other work is not starved: text
   * takes a moment, but recognising a scan can take a minute.
   */
  private async readAgreements(): Promise<void> {
    const until = Date.now() + AGREEMENT_PASS_MS;
    for (let read = 0; read < AGREEMENTS_PER_PASS && Date.now() < until; read += 1) {
      if (!(await this.agreements.processNext()) && !(await this.agreements.rereadNext())) return;
    }
  }

  /** Fills new columns on older orders. Capped per pass and never fatal: a failure is retried. */
  private async fillOrderStatuses(): Promise<void> {
    try {
      const changed = await backfillOrderStatuses(this.prisma);
      if (changed > 0) this.logger.log(`Gave ${changed} orders the default status of their stage`);
      const typed = await backfillOrderTypes(this.prisma);
      if (typed > 0) this.logger.log(`Inferred the order type of ${typed} orders`);
      await this.importRowOrders.step();
    } catch (error) {
      this.logger.error(
        'Could not fill order statuses, order types or import row orders',
        error instanceof Error ? error.stack : error,
      );
    }
  }

  /** Whether a daily job has finished for the current business date. */
  private async doneToday(job: string): Promise<boolean> {
    const runDate = toDate(businessToday(this.config.businessTimeZone));
    const run = await this.prisma.jobRun.findUnique({
      where: { job_runDate: { job, runDate } },
      select: { finishedAt: true },
    });
    return Boolean(run?.finishedAt);
  }

  /** Runs a job once per business date, with up to five attempts. */
  async daily(job: string, run: () => Promise<void>): Promise<boolean> {
    const runDate = toDate(businessToday(this.config.businessTimeZone));
    const now = new Date();
    const lock = { lockedUntil: new Date(now.getTime() + LOCK_MS) };
    const existing = await this.prisma.jobRun.findUnique({
      where: { job_runDate: { job, runDate } },
    });
    if (existing?.finishedAt) return false;
    if (!existing) {
      try {
        await this.prisma.jobRun.create({ data: { job, runDate, attempts: 1, ...lock } });
      } catch (error) {
        if (isUniqueViolation(error)) return false;
        throw error;
      }
    } else {
      const { count } = await this.prisma.jobRun.updateMany({
        where: {
          job,
          runDate,
          finishedAt: null,
          attempts: { lt: MAX_ATTEMPTS },
          lockedUntil: { lt: now },
        },
        data: { attempts: { increment: 1 }, ...lock },
      });
      if (count === 0) return false;
    }
    const where = { job_runDate: { job, runDate } };
    const attempt = (existing?.attempts ?? 0) + 1;
    try {
      await run();
      await this.prisma.jobRun.update({ where, data: { finishedAt: new Date(), error: null } });
      return true;
    } catch (error) {
      this.logger.error(
        `Job ${job} failed on attempt ${attempt} of ${MAX_ATTEMPTS}`,
        error instanceof Error ? error.stack : error,
      );
      await this.prisma.jobRun.update({
        where,
        data: {
          error: error instanceof Error ? error.message.slice(0, 2000) : 'Unknown error',
          // Waits 1, 2, 4, then 8 minutes before the next attempt.
          lockedUntil: new Date(Date.now() + 2 ** (attempt - 1) * 60_000),
        },
      });
      return false;
    }
  }
}
