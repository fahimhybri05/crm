import { api, type RequestOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { Controller, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { scopedItems } from '../agreements/agreement-view.js';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { FILE_STORAGE, PRISMA } from '../common/tokens.js';
import type { FileStorage } from './storage.js';

const { files } = api;

/** Keeps the name readable in the download dialog without letting it break the header. */
const headerName = (name: string): string =>
  name.replace(/[^\w .()-]/g, '_').slice(0, 150) || 'file';

@Controller()
export class FilesController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  @Route(files.download)
  async download(
    @Input() { params }: RequestOf<typeof files.download>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const file = await this.prisma.storedFile.findFirst({
      where: {
        id: params.id,
        deletedAt: null,
        OR: [
          // A signed agreement shows contact details unmasked: only roles that may see them open
          // one from its order. Anyone may open a file they uploaded, while it is in their scope.
          ...(can(actor, 'customers.unmask')
            ? [{ order: { AND: [scopedOrders(actor), { deletedAt: null }] } }]
            : []),
          { agreementItems: { some: scopedItems(actor) } },
        ],
      },
      select: { id: true, storageKey: true, mimeType: true, originalName: true, purgedAt: true },
    });
    // A purged file is gone from storage; only its row stays.
    if (!file || file.purgedAt) throw new ApiError('not_found');
    const bytes = await this.storage.read(file.storageKey);
    await this.prisma.$transaction((tx) => audit(tx, actor, 'file.downloaded', 'file', file.id));
    void reply
      .header('content-type', file.mimeType)
      .header('content-disposition', `inline; filename="${headerName(file.originalName)}"`)
      // The admin shows the PDF in a frame of its own pages. A stricter policy would also block
      // the browser's PDF viewer; PDFs with scripts are refused at upload instead.
      .header('x-frame-options', 'SAMEORIGIN')
      .header('content-security-policy', "frame-ancestors 'self'");
    return bytes;
  }
}
