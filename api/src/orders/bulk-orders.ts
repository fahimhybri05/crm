import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import type { PrismaClient } from '@crm/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { can, type Actor } from '../common/actor.js';
import { ApiError, toApiError } from '../common/api-error.js';
import { runOnce } from '../common/idempotent.js';
import { scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';
import { OrderReader } from './order-reader.js';
import { OrderWriter } from './order-writer.js';

type BulkInput = RequestOf<typeof api.orders.bulk>['body'];
type BulkResult = ResponseOf<typeof api.orders.bulk>;
type Change = BulkInput['change'];

const NEEDS: Readonly<Record<Change['kind'], Permission>> = {
  status: 'orders.transition',
  installDate: 'orders.edit',
  assign: 'orders.assign',
};

/**
 * Applies one change to many orders through the single-order paths, one transaction per order, so
 * every rule, scope check and audit entry is the same as for one order.
 */
@Injectable()
export class BulkOrders {
  private readonly logger = new Logger(BulkOrders.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(OrderReader) private readonly reader: OrderReader,
    @Inject(OrderWriter) private readonly writer: OrderWriter,
  ) {}

  async apply(input: BulkInput, actor: Actor, key: string): Promise<BulkResult> {
    const permission = NEEDS[input.change.kind];
    if (!can(actor, permission)) {
      throw new ApiError('forbidden', `This change needs the permission "${permission}".`);
    }
    return runOnce(this.prisma, 'bulk', actor, key, input, () => this.applyAll(input, actor, key));
  }

  private async applyAll(input: BulkInput, actor: Actor, key: string): Promise<BulkResult> {
    const results: BulkResult['results'] = [];
    for (const orderId of new Set(input.orderIds)) {
      try {
        await this.applyOne(orderId, input.change, actor, `${key}:${orderId}`);
        results.push({ orderId, ok: true, code: null, message: null });
      } catch (error) {
        const known = toApiError(error);
        if (!known) {
          this.logger.error(
            `Bulk change failed on order ${orderId}`,
            error instanceof Error ? error.stack : error,
          );
        }
        results.push({
          orderId,
          ok: false,
          code: known?.code ?? 'internal_error',
          message: known?.message ?? 'Something failed on the server.',
        });
      }
    }
    const succeeded = results.filter((result) => result.ok).length;
    return { succeeded, failed: results.length - succeeded, results };
  }

  private async applyOne(orderId: string, change: Change, actor: Actor, key: string) {
    if (change.kind === 'status') {
      const { toStatusId, installDate, reason } = change;
      // The per-order key makes a repeated request skip orders it already moved. A bulk change
      // emails nobody, or one action would send an email per order (ADR 0011 item 4).
      await this.writer.transition(
        orderId,
        { toStatusId, installDate, reason, force: false },
        actor,
        key,
        { notify: false },
      );
      return;
    }
    const order = await this.reader.get(orderId, scopedOrders(actor));
    if (change.kind === 'installDate') {
      // Nothing to do is a success, so a repeated request changes and audits nothing.
      if (order.installDate === change.installDate) return;
      await this.writer.update(orderId, { installDate: change.installDate }, order.version, actor);
      return;
    }
    if ((order.assignedEmployee?.id ?? null) === change.assignedEmployeeId) return;
    await this.writer.update(
      orderId,
      { assignedEmployeeId: change.assignedEmployeeId },
      order.version,
      actor,
    );
  }
}
