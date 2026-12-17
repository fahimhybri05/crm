import 'reflect-metadata';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPrismaClient } from '@crm/db';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { appModule } from './app.js';
import { loadConfig } from './config.js';
import { JobsService } from './modules/jobs.service.js';
import { onShutdown } from './shutdown.js';

const POLL_MS = 2000;

const config = loadConfig();
const prisma = createPrismaClient(config.databaseUrl, { maxConnections: config.databasePoolSize });
const context = await NestFactory.createApplicationContext(appModule(config, prisma));
const jobs = context.get(JobsService);
const logger = new Logger('Worker');
const stopping = new AbortController();

async function loop(): Promise<void> {
  logger.log('Waiting for work');
  while (!stopping.signal.aborted) {
    try {
      await jobs.tick();
    } catch (error) {
      logger.error(
        'The worker could not check for work',
        error instanceof Error ? error.stack : '',
      );
    }
    await sleep(POLL_MS, undefined, { signal: stopping.signal }).catch(() => undefined);
  }
}

const running = loop();
onShutdown(async () => {
  stopping.abort();
  await running;
  await context.close();
  await prisma.$disconnect();
});
