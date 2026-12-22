import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { RuntimeReply, SESSION_TTL_MS } from '../runtime/runtime.core.js';
import { SessionLogEntity, SessionOutcome } from './session-log.entity.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PATH_LIMIT = 300;
const PAGE_SIZE = 50;
export const OUTCOMES: SessionOutcome[] = ['in-progress', 'completed', 'dropped', 'refused', 'error', 'resumed'];

export interface LogEvent {
  sessionId: string;
  serviceCode: string;
  /** 254-format agent number, or null. Only its last 3 digits are kept. */
  phone254: string | null;
  reply: RuntimeReply;
  flowName: string;
  labelOf: (nodeId: string) => Promise<string>;
  at: Date;
}

export interface ReportFilter {
  days: number;
  flowId?: string;
  outcome?: SessionOutcome;
  page?: number;
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger('SessionLogs');

  constructor(
    @InjectRepository(SessionLogEntity) private readonly logs: Repository<SessionLogEntity>,
    private readonly config: ConfigService,
  ) {}

  /** Days to keep logs (LOG_RETENTION_DAYS, default 90). */
  get retentionDays(): number {
    const n = Number(this.config.get('LOG_RETENTION_DAYS'));
    return Number.isFinite(n) && n >= 1 ? Math.min(3650, Math.round(n)) : 90;
  }

  /** Updates the session's log row after a reply. */
  async record(e: LogEvent): Promise<void> {
    const r = e.reply;
    if (r.kind === 'repeat') return; // a repeated request is not a new screen

    let row = await this.logs.findOne({ where: { sessionId: e.sessionId } });
    if (!row) {
      row = this.logs.create({
        sessionId: e.sessionId,
        flowId: r.flowId ?? null,
        flowName: e.flowName,
        flowVersion: r.flowVersion ?? null,
        serviceCode: e.serviceCode.slice(0, 40),
        phoneLast3: e.phone254 ? e.phone254.slice(-3) : '',
        startedAt: e.at,
        lastAt: e.at,
        durationMs: 0,
        requests: 0,
        path: [],
        lastNodeId: '',
        lastNodeLabel: '',
        outcome: 'in-progress',
        note: '',
        resumedFrom: null,
      });
    }
    row.lastAt = e.at;
    row.durationMs = Math.max(0, e.at.getTime() - row.startedAt.getTime());
    row.requests += 1;
    if (r.flowVersion) row.flowVersion = r.flowVersion;
    if (r.trace.length > 0) {
      row.path = [...row.path, ...r.trace].slice(-PATH_LIMIT);
      row.lastNodeId = r.trace.at(-1)!;
      row.lastNodeLabel = (await e.labelOf(row.lastNodeId)).slice(0, 160);
    }
    if (r.kind === 'refused' || r.kind === 'error') {
      row.outcome = r.kind;
      // These are the runtime's own fixed messages, never something the agent typed.
      row.note = r.text.replace(/^END /, '').slice(0, 200);
    } else {
      row.outcome = r.ended ? 'completed' : 'in-progress';
    }
    if (r.resumedFrom) {
      row.resumedFrom = r.resumedFrom;
      await this.logs.update({ sessionId: r.resumedFrom }, { outcome: 'resumed' });
    }
    await this.logs.save(row);
  }

  /** Marks sessions that stopped without an END as dropped, and deletes logs past their keep time. */
  async sweep(now = new Date()): Promise<void> {
    await this.logs.update(
      { outcome: 'in-progress', lastAt: LessThan(new Date(now.getTime() - SESSION_TTL_MS)) },
      { outcome: 'dropped' },
    );
    const removed = await this.logs.delete({ startedAt: LessThan(new Date(now.getTime() - this.retentionDays * DAY_MS)) });
    if (removed.affected) this.logger.log(`Deleted ${removed.affected} session logs older than ${this.retentionDays} days`);
  }

  private base(f: ReportFilter) {
    const since = new Date(Date.now() - f.days * DAY_MS);
    const q = this.logs.createQueryBuilder('l').where('l.startedAt >= :since', { since });
    if (f.flowId) q.andWhere('l.flowId = :flowId', { flowId: f.flowId });
    return q;
  }

  async summary(f: ReportFilter) {
    const perDayRows = await this.base(f)
      .select(`to_char(date_trunc('day', l."startedAt" AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM-DD')`, 'day')
      .addSelect('COUNT(*)', 'sessions')
      .addSelect(`COUNT(*) FILTER (WHERE l.outcome = 'completed')`, 'completed')
      .addSelect(`COUNT(*) FILTER (WHERE l.outcome = 'dropped')`, 'dropped')
      .groupBy('day')
      .getRawMany<{ day: string; sessions: string; completed: string; dropped: string }>();
    const byDay = new Map(perDayRows.map((r) => [r.day, r]));

    // Every day in the range, including days with no sessions, in Nairobi time.
    const perDay: Array<{ day: string; sessions: number; completed: number; dropped: number }> = [];
    for (let i = f.days - 1; i >= 0; i--) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date(Date.now() - i * DAY_MS));
      const r = byDay.get(day);
      perDay.push({ day, sessions: Number(r?.sessions ?? 0), completed: Number(r?.completed ?? 0), dropped: Number(r?.dropped ?? 0) });
    }

    const totals = await this.base(f)
      .select('l.outcome', 'outcome')
      .addSelect('COUNT(*)', 'count')
      .groupBy('l.outcome')
      .getRawMany<{ outcome: SessionOutcome; count: string }>();

    const avg = await this.base(f)
      .andWhere(`l.outcome = 'completed'`)
      .select('AVG(l.durationMs)', 'avg')
      .getRawOne<{ avg: string | null }>();

    const dropOff = await this.base(f)
      .andWhere(`l.outcome = 'dropped'`)
      .select('l.lastNodeLabel', 'label')
      .addSelect('COUNT(*)', 'count')
      .groupBy('l.lastNodeLabel')
      .orderBy('count', 'DESC')
      .limit(10)
      .getRawMany<{ label: string; count: string }>();

    return {
      days: f.days,
      retentionDays: this.retentionDays,
      perDay,
      totals: Object.fromEntries(OUTCOMES.map((o) => [o, Number(totals.find((t) => t.outcome === o)?.count ?? 0)])),
      averageCompletedMs: avg?.avg ? Math.round(Number(avg.avg)) : null,
      dropOff: dropOff.map((d) => ({ label: d.label || '(unknown step)', count: Number(d.count) })),
    };
  }

  async sessions(f: ReportFilter) {
    const q = this.base(f);
    if (f.outcome) q.andWhere('l.outcome = :outcome', { outcome: f.outcome });
    const page = Math.max(1, f.page ?? 1);
    const [rows, total] = await q
      .orderBy('l.startedAt', 'DESC')
      .skip((page - 1) * PAGE_SIZE)
      .take(PAGE_SIZE)
      .getManyAndCount();
    return {
      page,
      pageSize: PAGE_SIZE,
      total,
      rows: rows.map((r) => ({
        sessionId: r.sessionId,
        flowName: r.flowName,
        flowVersion: r.flowVersion,
        serviceCode: r.serviceCode,
        phoneLast3: r.phoneLast3,
        startedAt: r.startedAt,
        durationMs: r.durationMs,
        requests: r.requests,
        steps: r.path.length,
        lastNodeLabel: r.lastNodeLabel,
        outcome: r.outcome,
        note: r.note,
      })),
    };
  }
}
