import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedAgents } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';

const { reference } = api;
type AgentView = ResponseOf<typeof reference.createAgent>;
type SourceView = ResponseOf<typeof reference.createSource>;
type ProductView = ResponseOf<typeof reference.createProduct>;
type Versioned<R> = R & { version: number };

const aliases = { aliases: { where: { deletedAt: null }, orderBy: { alias: 'asc' } } } as const;
const live = { deletedAt: null } as const;

const viewProduct = (
  product: Prisma.ProductGetPayload<{ include: typeof aliases }>,
): ProductView => ({ ...product, aliases: product.aliases.map(({ alias }) => alias) });

/** Throws the right error when a versioned update changed nothing. */
function requireUpdated(count: number, exists: unknown): void {
  if (!exists) throw new ApiError('not_found');
  if (count === 0) throw new ApiError('version_conflict');
}

@Controller()
export class ReferenceController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(reference.agents)
  async agents(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof reference.agents>> {
    const items = await this.prisma.agent.findMany({
      // An agent login sees only its own agent, so other agents' names stay private.
      where: { AND: [scopedAgents(actor), live] },
      orderBy: { code: 'asc' },
      include: aliases,
    });
    return { items };
  }

  @Route(reference.createAgent)
  createAgent(
    @Input() { body }: RequestOf<typeof reference.createAgent>,
    @CurrentActor() actor: Actor,
  ): Promise<AgentView> {
    return this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.create({
        data: { ...body, createdById: actor.userId },
        include: aliases,
      });
      await audit(tx, actor, 'agent.created', 'agent', agent.id, { code: agent.code });
      return agent;
    });
  }

  @Route(reference.updateAgent)
  updateAgent(
    @Input() { params, body, version }: Versioned<RequestOf<typeof reference.updateAgent>>,
    @CurrentActor() actor: Actor,
  ): Promise<AgentView> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.agent.updateMany({
        where: { id: params.id, version, ...live },
        data: { ...body, version: { increment: 1 } },
      });
      const agent = await tx.agent.findFirst({
        where: { id: params.id, ...live },
        include: aliases,
      });
      requireUpdated(count, agent);
      await audit(tx, actor, 'agent.updated', 'agent', params.id, { ...body });
      return agent as AgentView;
    });
  }

  @Route(reference.addAgentAlias)
  addAgentAlias(
    @Input() { params, body }: RequestOf<typeof reference.addAgentAlias>,
    @CurrentActor() actor: Actor,
  ): Promise<AgentView> {
    return this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.findFirst({ where: { id: params.id, ...live } });
      if (!agent) throw new ApiError('not_found');
      const alias = body.alias.toLowerCase();
      await tx.agentAlias.create({
        data: { agentId: agent.id, system: body.system, alias, createdById: actor.userId },
      });
      await audit(tx, actor, 'agent.alias_added', 'agent', agent.id, {
        system: body.system,
        alias,
      });
      return tx.agent.findUniqueOrThrow({ where: { id: agent.id }, include: aliases });
    });
  }

  @Route(reference.sources)
  async sources(): Promise<ResponseOf<typeof reference.sources>> {
    return {
      items: await this.prisma.leadSource.findMany({ where: live, orderBy: { name: 'asc' } }),
    };
  }

  @Route(reference.createSource)
  createSource(
    @Input() { body }: RequestOf<typeof reference.createSource>,
    @CurrentActor() actor: Actor,
  ): Promise<SourceView> {
    return this.prisma.$transaction(async (tx) => {
      const source = await tx.leadSource.create({ data: { ...body, createdById: actor.userId } });
      await audit(tx, actor, 'source.created', 'lead_source', source.id, { code: source.code });
      return source;
    });
  }

  @Route(reference.updateSource)
  updateSource(
    @Input() { params, body, version }: Versioned<RequestOf<typeof reference.updateSource>>,
    @CurrentActor() actor: Actor,
  ): Promise<SourceView> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.leadSource.updateMany({
        where: { id: params.id, version, ...live },
        data: { ...body, version: { increment: 1 } },
      });
      const source = await tx.leadSource.findFirst({ where: { id: params.id, ...live } });
      requireUpdated(count, source);
      await audit(tx, actor, 'source.updated', 'lead_source', params.id, { ...body });
      return source as SourceView;
    });
  }

  @Route(reference.products)
  async products(): Promise<ResponseOf<typeof reference.products>> {
    const products = await this.prisma.product.findMany({
      where: live,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      include: aliases,
    });
    return { items: products.map(viewProduct) };
  }

  @Route(reference.createProduct)
  createProduct(
    @Input() { body }: RequestOf<typeof reference.createProduct>,
    @CurrentActor() actor: Actor,
  ): Promise<ProductView> {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: { ...body, createdById: actor.userId },
        include: aliases,
      });
      await audit(tx, actor, 'product.created', 'product', product.id, { code: product.code });
      return viewProduct(product);
    });
  }

  @Route(reference.updateProduct)
  updateProduct(
    @Input() { params, body, version }: Versioned<RequestOf<typeof reference.updateProduct>>,
    @CurrentActor() actor: Actor,
  ): Promise<ProductView> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.product.updateMany({
        where: { id: params.id, version, ...live },
        data: { ...body, version: { increment: 1 } },
      });
      const product = await tx.product.findFirst({
        where: { id: params.id, ...live },
        include: aliases,
      });
      if (!product) throw new ApiError('not_found');
      requireUpdated(count, product);
      await audit(tx, actor, 'product.updated', 'product', params.id, { ...body });
      return viewProduct(product);
    });
  }

  @Route(reference.addProductAlias)
  addProductAlias(
    @Input() { params, body }: RequestOf<typeof reference.addProductAlias>,
    @CurrentActor() actor: Actor,
  ): Promise<ProductView> {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: params.id, ...live } });
      if (!product) throw new ApiError('not_found');
      const alias = body.alias.replace(/\s+/g, ' ').toUpperCase();
      await tx.productAlias.create({
        data: { productId: product.id, alias, createdById: actor.userId },
      });
      await audit(tx, actor, 'product.alias_added', 'product', product.id, { alias });
      return viewProduct(
        await tx.product.findUniqueOrThrow({ where: { id: product.id }, include: aliases }),
      );
    });
  }
}
