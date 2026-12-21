import { describe, expect, it } from 'vitest';
import {
  checkEdge,
  DEFAULT_ORDER_STATUSES,
  nextStatuses,
  SERVICE_STATUSES,
  SERVICE_TRANSITIONS,
  stagesAllow,
  statusFlags,
  transitionStatus,
  type StatusDefinition,
  type StatusEdge,
} from '../src/index.js';

const status = (id: string, stage: StatusDefinition['stage'], active = true) => ({
  id,
  stage,
  active,
});

const scheduled = status('scheduled', 'scheduled');
const rescheduled = status('rescheduled', 'scheduled');
const installed = status('installed', 'installed');
const cancelled = status('cancelled', 'cancelled');
const retired = status('retired', 'installed', false);

const edges: StatusEdge[] = [
  { fromId: 'scheduled', toId: 'rescheduled', needsOverride: false },
  { fromId: 'scheduled', toId: 'installed', needsOverride: false },
  { fromId: 'scheduled', toId: 'retired', needsOverride: false },
  { fromId: 'installed', toId: 'scheduled', needsOverride: true },
];

const admin = { permitted: true, reason: 'Install failed on site' };

describe('status flags', () => {
  it('reads the meaning from the stage only', () => {
    expect(statusFlags('installed')).toEqual({
      isInstalled: true,
      isCancelled: false,
      isOpen: false,
    });
    expect(statusFlags('disconnected').isCancelled).toBe(true);
    expect(statusFlags('cancelled').isCancelled).toBe(true);
    expect(statusFlags('booked').isOpen).toBe(true);
    expect(statusFlags('scheduled').isOpen).toBe(true);
    expect(statusFlags('draft')).toEqual({ isInstalled: false, isCancelled: false, isOpen: false });
  });

  it('gives exactly one flag at most to every stage', () => {
    for (const stage of SERVICE_STATUSES) {
      const set = Object.values(statusFlags(stage)).filter(Boolean);
      expect(set.length).toBeLessThanOrEqual(1);
    }
  });
});

describe('configured steps', () => {
  it('accepts steps within a stage and along the stage line', () => {
    expect(stagesAllow('scheduled', 'scheduled')).toBe(true);
    expect(stagesAllow('scheduled', 'installed')).toBe(true);
    expect(checkEdge(scheduled, rescheduled, false).ok).toBe(true);
    expect(checkEdge(scheduled, installed, false).ok).toBe(true);
  });

  it('requires a step against the stage line to need an override', () => {
    expect(checkEdge(installed, scheduled, false)).toEqual({
      ok: false,
      error: 'override_required',
    });
    expect(checkEdge(installed, scheduled, true).ok).toBe(true);
  });

  it('refuses a step to the same status', () => {
    expect(checkEdge(scheduled, scheduled, false)).toEqual({ ok: false, error: 'same_status' });
  });
});

describe('transitionStatus', () => {
  it('takes a configured step without override', () => {
    expect(transitionStatus(scheduled, installed, edges)).toEqual({
      ok: true,
      value: { from: scheduled, to: installed, forced: false, changesStage: true },
    });
  });

  it('keeps the stage on a step between statuses of one stage', () => {
    const result = transitionStatus(scheduled, rescheduled, edges);
    expect(result.ok && result.value.changesStage).toBe(false);
  });

  it('refuses a step that is not configured', () => {
    expect(transitionStatus(rescheduled, installed, edges)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
  });

  it('treats a step marked as needing override as forced', () => {
    expect(transitionStatus(installed, scheduled, edges)).toEqual({
      ok: false,
      error: 'not_allowed',
    });
    expect(transitionStatus(installed, scheduled, edges, admin)).toEqual({
      ok: true,
      value: { from: installed, to: scheduled, forced: true, changesStage: true },
    });
  });

  it('treats a step to an inactive status as forced', () => {
    expect(transitionStatus(scheduled, retired, edges).ok).toBe(false);
    expect(transitionStatus(scheduled, retired, edges, admin).ok).toBe(true);
  });

  it('refuses a stored step that skips a stage unless forced', () => {
    const booked = status('booked', 'booked');
    const skip: StatusEdge[] = [{ fromId: 'booked', toId: 'installed', needsOverride: false }];
    expect(transitionStatus(booked, installed, skip)).toEqual({ ok: false, error: 'not_allowed' });
    expect(transitionStatus(booked, installed, skip, admin).ok).toBe(true);
  });

  it('needs the permission and a reason to force', () => {
    expect(
      transitionStatus(rescheduled, installed, edges, { permitted: false, reason: 'x' }),
    ).toEqual({ ok: false, error: 'override_not_permitted' });
    expect(
      transitionStatus(rescheduled, installed, edges, { permitted: true, reason: ' ' }),
    ).toEqual({ ok: false, error: 'override_reason_required' });
  });

  it('refuses a step to the same status even when forced', () => {
    expect(transitionStatus(scheduled, scheduled, edges, admin)).toEqual({
      ok: false,
      error: 'same_status',
    });
  });
});

describe('nextStatuses', () => {
  it('lists active targets of the configured steps only', () => {
    const all = [scheduled, rescheduled, installed, cancelled, retired];
    expect(nextStatuses(scheduled, edges, all)).toEqual([
      { status: rescheduled, needsOverride: false },
      { status: installed, needsOverride: false },
    ]);
    expect(nextStatuses(installed, edges, all)).toEqual([
      { status: scheduled, needsOverride: true },
    ]);
    expect(nextStatuses(cancelled, edges, all)).toEqual([]);
  });
});

describe('default statuses', () => {
  it('give every stage one status, so the shipped line keeps working', () => {
    expect(DEFAULT_ORDER_STATUSES.map((s) => s.stage).sort()).toEqual([...SERVICE_STATUSES].sort());
  });

  it('make every step of the stage line a normal configured step', () => {
    const byStage = new Map(
      DEFAULT_ORDER_STATUSES.map((s) => [s.stage, { id: s.code, stage: s.stage, active: true }]),
    );
    for (const from of SERVICE_STATUSES) {
      for (const to of SERVICE_TRANSITIONS[from]) {
        const a = byStage.get(from);
        const b = byStage.get(to);
        if (!a || !b) throw new Error('missing default');
        expect(checkEdge(a, b, false).ok).toBe(true);
      }
    }
  });
});
