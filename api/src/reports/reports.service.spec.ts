import { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { RuntimeReply } from '../runtime/runtime.core.js';
import { LogEvent, ReportsService } from './reports.service.js';
import type { SessionLogEntity } from './session-log.entity.js';

/** A stand-in for the database table: just the four calls record() uses. */
function setup(settings: Record<string, string> = {}) {
  const rows = new Map<string, SessionLogEntity>();
  const repo = {
    findOne: async ({ where }: { where: { sessionId: string } }) => rows.get(where.sessionId) ?? null,
    create: (row: SessionLogEntity) => ({ ...row }),
    save: async (row: SessionLogEntity) => rows.set(row.sessionId, row),
    update: async (where: { sessionId: string }, patch: Partial<SessionLogEntity>) => {
      const row = rows.get(where.sessionId);
      if (row) Object.assign(row, patch);
    },
  } as unknown as Repository<SessionLogEntity>;
  const service = new ReportsService(repo, new ConfigService(settings));
  return { rows, service };
}

const reply = (r: Partial<RuntimeReply>): RuntimeReply => ({
  text: 'CON x',
  kind: 'step',
  ended: false,
  flowId: 'f',
  flowVersion: 1,
  trace: [],
  ...r,
});

const event = (sessionId: string, r: Partial<RuntimeReply>, at = new Date('2026-12-01T10:00:00Z')): LogEvent => ({
  sessionId,
  serviceCode: '*384*1#',
  phone254: '254700000123',
  reply: reply(r),
  flowName: 'Journey',
  labelOf: async (id) => `Step ${id}`,
  at,
});

describe('session logs', () => {
  it('keeps only the last 3 digits of the number, and follows the steps to the end', async () => {
    const { rows, service } = setup();
    await service.record(event('s', { kind: 'new', trace: ['start', 'menu'] }));
    await service.record(event('s', { kind: 'step', trace: ['done'], ended: true, text: 'END Bye' }, new Date('2026-12-01T10:00:30Z')));
    const row = rows.get('s')!;
    expect(row.phoneLast3).toBe('123');
    expect(JSON.stringify(row)).not.toContain('254700000123');
    expect(row).toMatchObject({ outcome: 'completed', requests: 2, path: ['start', 'menu', 'done'], lastNodeLabel: 'Step done', durationMs: 30000 });
  });

  it('does not count a repeated request as a new screen', async () => {
    const { rows, service } = setup();
    await service.record(event('s', { kind: 'new', trace: ['menu'] }));
    await service.record(event('s', { kind: 'repeat' }));
    expect(rows.get('s')!.requests).toBe(1);
  });

  it('keeps the fixed message for refused sessions', async () => {
    const { rows, service } = setup();
    await service.record(event('s', { kind: 'refused', ended: true, text: 'END Not an agent.' }));
    expect(rows.get('s')).toMatchObject({ outcome: 'refused', note: 'Not an agent.' });
  });

  it('marks the dropped session as resumed when it is continued', async () => {
    const { rows, service } = setup();
    await service.record(event('old', { kind: 'new', trace: ['menu'] }));
    await service.record(event('new', { kind: 'resumed', trace: ['menu'], resumedFrom: 'old' }));
    expect(rows.get('old')!.outcome).toBe('resumed');
    expect(rows.get('new')!.resumedFrom).toBe('old');
  });

  it('keeps logs 90 days unless LOG_RETENTION_DAYS says otherwise', () => {
    expect(setup().service.retentionDays).toBe(90);
    expect(setup({ LOG_RETENTION_DAYS: '30' }).service.retentionDays).toBe(30);
    expect(setup({ LOG_RETENTION_DAYS: 'nonsense' }).service.retentionDays).toBe(90);
  });
});
