import { readFileSync } from 'node:fs';
import { api, type ResponseOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import { Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';

const { system } = api;
const version = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

@Controller()
export class SystemController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(system.live)
  live(): ResponseOf<typeof system.live> {
    return { status: 'ok', version };
  }

  @Route(system.ready)
  async ready(): Promise<ResponseOf<typeof system.ready>> {
    await this.prisma.policyVersion.count();
    return { status: 'ok' };
  }
}
