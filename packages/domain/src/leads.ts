import type { IsoDate } from './dates.js';
import { err, ok, type Result } from './result.js';

/**
 * What a lead status means. The statuses the team sees are configurable; code reads only the stage.
 * new: not handled yet. working: in contact. converted: sold, linked to an order. closed: no sale.
 */
export const LEAD_STAGES = ['new', 'working', 'converted', 'closed'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/** Where a lead came from. */
export const LEAD_CHANNELS = ['website', 'manual'] as const;
export type LeadChannel = (typeof LEAD_CHANNELS)[number];

/** Canadian postal code, written A1A 1A1. D, F, I, O, Q and U are never used. */
const POSTAL_CODE = /^([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s*-?\s*(\d[ABCEGHJ-NPRSTV-Z]\d)$/;

export function normalizePostalCode(input: string): Result<string, 'invalid_postal_code'> {
  const match = POSTAL_CODE.exec(input.trim().toUpperCase());
  return match ? ok(`${match[1]} ${match[2]}`) : err('invalid_postal_code');
}

/** Emails compare without case; the part before @ keeps its dots and plus tags. */
export const normalizeEmail = (input: string): string => input.trim().toLowerCase();

const MS_PER_DAY = 86_400_000;

/**
 * The earliest moment whose leads count as earlier copies of a new lead: N whole days back. A
 * window of 0 days turns duplicate detection off (null).
 */
export function duplicateWindowStart(now: Date, windowDays: number): Date | null {
  return windowDays > 0 ? new Date(now.getTime() - windowDays * MS_PER_DAY) : null;
}

/** Whether a lead in this stage can still be changed by hand: converted leads are final. */
export const leadIsFinal = (stage: LeadStage): boolean => stage === 'converted';

/**
 * Checks a hand-made status change. Converting happens only when an order is created from the
 * lead, so the converted stage cannot be chosen; a converted lead keeps its status.
 */
export function checkLeadStatusChange(
  from: LeadStage,
  to: LeadStage,
): Result<true, 'lead_converted' | 'convert_with_order'> {
  if (leadIsFinal(from)) return err('lead_converted');
  if (to === 'converted') return err('convert_with_order');
  return ok(true);
}

/** Whether a follow-up date is overdue on the business date "today". */
export const followUpOverdue = (followUpOn: IsoDate | null, today: IsoDate): boolean =>
  followUpOn !== null && followUpOn < today;

/** Starting lead statuses (spec §9.2); the first of each stage is its default. */
export const DEFAULT_LEAD_STATUSES = [
  { code: 'new', name: 'New', stage: 'new', tone: 'warning', isDefault: true },
  { code: 'contacted', name: 'Contacted', stage: 'working', tone: 'neutral', isDefault: true },
  { code: 'follow_up', name: 'Follow up', stage: 'working', tone: 'neutral', isDefault: false },
  { code: 'converted', name: 'Converted', stage: 'converted', tone: 'good', isDefault: true },
  {
    code: 'not_qualified',
    name: 'Not qualified',
    stage: 'closed',
    tone: 'critical',
    isDefault: true,
  },
  {
    code: 'not_interested',
    name: 'Not interested',
    stage: 'closed',
    tone: 'critical',
    isDefault: false,
  },
] as const satisfies readonly {
  code: string;
  name: string;
  stage: LeadStage;
  tone: 'neutral' | 'good' | 'warning' | 'critical';
  isDefault: boolean;
}[];

/** The lead source an order converted from a website lead gets by default. */
export const WEBSITE_SOURCE_CODE = 'WEBSITE';
