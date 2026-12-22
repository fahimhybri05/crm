import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { OutboxMessage, PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';

const { outbox } = api;
type MessageView = ResponseOf<typeof outbox.retry>;

const view = (message: OutboxMessage): MessageView => ({
  id: message.id,
  topic: message.topic,
  status: message.status,
  attempts: message.attempts,
  lastError: message.lastError,
  createdAt: message.createdAt.toISOString(),
  nextAttemptAt: message.nextAttemptAt.toISOString(),
});

/** Makes failed side effects visible and retryable (CLAUDE.md: no failed job is dropped silently). */
@Controller()
export class OutboxController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(outbox.summary)
  async summary(): Promise<ResponseOf<typeof outbox.summary>> {
    const [pending, failed, skipped, failedItems] = await Promise.all([
      this.prisma.outboxMessage.count({ where: { status: 'pending' } }),
      this.prisma.outboxMessage.count({ where: { status: 'failed' } }),
      this.prisma.outboxMessage.count({ where: { status: 'skipped' } }),
      this.prisma.outboxMessage.findMany({
        where: { status: 'failed' },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return { pending, failed, skipped, failedItems: failedItems.map(view) };
  }

  @Route(outbox.retry)
  retry(
    @Input() { params }: RequestOf<typeof outbox.retry>,
    @CurrentActor() actor: Actor,
  ): Promise<MessageView> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.outboxMessage.updateMany({
        where: { id: params.id, status: 'failed' },
        data: { status: 'pending', attempts: 0, nextAttemptAt: new Date() },
      });
      if (count === 0) throw new ApiError('not_found', 'No failed message has this id.');
      await audit(tx, actor, 'outbox.retried', 'outbox', params.id);
      return view(await tx.outboxMessage.findUniqueOrThrow({ where: { id: params.id } }));
    });
  }
}
