import { loadPolicy, type ActivePolicy, type Prisma } from '@crm/db';
import type { IsoDate } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import type { Config } from '../config.js';
import { businessToday } from './format.js';
import { CONFIG } from './tokens.js';

export interface Today {
  today: IsoDate;
  policy: ActivePolicy;
}

@Injectable()
export class PolicyService {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  /** The business date and the policy in force on it. */
  async current(tx: Prisma.TransactionClient): Promise<Today> {
    const today = businessToday(this.config.businessTimeZone);
    return { today, policy: await loadPolicy(tx, today) };
  }
}
