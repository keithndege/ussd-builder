import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, timingSafeEqual } from 'crypto';
import { DataSource, LessThan, Repository } from 'typeorm';
import { FlowEntity, FlowVersionEntity } from '../flows/flow.entities.js';
import { FlowGraph } from '../engine/types.js';
import { AGENT_MESSAGES, checkAgent } from './agent-check.js';
import { BackendTarget, backendIo, callBackend } from './backend-client.js';
import { RUNTIME_MESSAGES, SESSION_TTL_MS, SessionRecord, SessionStore, UssdRequest, UssdRuntime } from './runtime.core.js';
import { ServiceCodeEntity, UssdSessionEntity } from './runtime.entities.js';

/** Shortest callback secret accepted. Shorter (or missing) turns the callback off. */
const MIN_SECRET_LENGTH = 24;
/** How many recent reply times are kept for the timing summary. */
const TIMING_WINDOW = 500;

/** Keeps sessions in PostgreSQL. Each session is locked while one request works on it. */
class PgSessionStore implements SessionStore {
  constructor(private readonly dataSource: DataSource) {}

  withSession<T>(
    sessionId: string,
    work: (current: SessionRecord | null) => Promise<{ save: SessionRecord | null; result: T }>,
  ): Promise<T> {
    return this.dataSource.transaction(async (m) => {
      // A lock just for this session id, released when the transaction ends. A repeated request
      // waits here, then sees the saved reply instead of calling the backend again.
      await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [sessionId]);
      const row = await m.findOne(UssdSessionEntity, { where: { sessionId } });
      const { save, result } = await work(row ? { ...row } : null);
      if (save) await m.save(UssdSessionEntity, m.create(UssdSessionEntity, save));
      else if (row) await m.delete(UssdSessionEntity, { sessionId });
      return result;
    });
  }
}

@Injectable()
export class RuntimeService implements OnModuleDestroy {
  private readonly logger = new Logger('UssdRuntime');
  private readonly runtime: UssdRuntime;
  private readonly versionCache = new Map<string, FlowGraph>();
  private readonly timings: number[] = [];
  private readonly sweepTimer: NodeJS.Timeout;
  private warnedNoBackend = false;

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(FlowEntity) private readonly flows: Repository<FlowEntity>,
    @InjectRepository(FlowVersionEntity) private readonly versions: Repository<FlowVersionEntity>,
    @InjectRepository(ServiceCodeEntity) private readonly codes: Repository<ServiceCodeEntity>,
    @InjectRepository(UssdSessionEntity) private readonly sessions: Repository<UssdSessionEntity>,
  ) {
    this.runtime = new UssdRuntime({
      store: new PgSessionStore(dataSource),
      flowForCode: (code) => this.flowForCode(code),
      flowVersion: (flowId, version) => this.flowVersion(flowId, version),
      checkAgent: async (phone) => {
        const target = this.backendTarget();
        return target ? checkAgent(target, phone, this.logger) : { kind: 'refused', message: AGENT_MESSAGES.unavailable };
      },
      io: () =>
        backendIo(async (method, path, body, options) => {
          const target = this.backendTarget();
          if (!target) return { outcome: 'error', message: 'The backend is not configured.' };
          return callBackend(target, method, path, body, options, this.logger);
        }),
    });
    this.sweepTimer = setInterval(() => void this.sweep(), 60_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer);
  }

  /** True when USSD_CALLBACK_SECRET is set and long enough. */
  get callbackEnabled(): boolean {
    return (this.config.get<string>('USSD_CALLBACK_SECRET') ?? '').length >= MIN_SECRET_LENGTH;
  }

  /** Compares the secret in the callback address with the one in .env, in constant time. */
  secretMatches(given: string): boolean {
    if (!this.callbackEnabled) return false;
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(given ?? ''), digest(this.config.get<string>('USSD_CALLBACK_SECRET')!));
  }

  /**
   * The backend the runtime talks to: the TEST address when USSD_ENV=test, the PRODUCTION
   * address only when USSD_ENV=production. (The simulator never uses this; it is test-only.)
   */
  private backendTarget(): BackendTarget | null {
    const production = this.config.get('USSD_ENV') === 'production';
    const baseUrl = this.config.get<string>(production ? 'AGENT_PROD_URL' : 'AGENT_TEST_URL');
    const apiKey = this.config.get<string>('AGENT_API_KEY');
    if (baseUrl && apiKey) return { baseUrl, apiKey };
    if (!this.warnedNoBackend) {
      this.warnedNoBackend = true;
      this.logger.error(`No backend for the runtime: set ${production ? 'AGENT_PROD_URL' : 'AGENT_TEST_URL'} and AGENT_API_KEY.`);
    }
    return null;
  }

  /** Answers one Africa's Talking request. Never throws: a failure becomes a polite END. */
  async handle(body: Partial<UssdRequest>): Promise<string> {
    const started = performance.now();
    try {
      const reply = await this.runtime.handle({
        sessionId: body.sessionId ?? '',
        phoneNumber: body.phoneNumber ?? '',
        serviceCode: body.serviceCode ?? '',
        text: body.text ?? '',
      });
      const ms = Math.round(performance.now() - started);
      this.recordTiming(ms);
      // No phone numbers, answers or session ids in the log: only what happened and how long it took.
      this.logger.log(`${reply.kind} reply in ${ms} ms${reply.ended ? ', session ended' : ''}${reply.flowVersion ? `, flow v${reply.flowVersion}` : ''}`);
      if (ms > 4000) this.logger.warn(`Slow reply (${ms} ms). Africa's Talking may drop sessions that wait too long.`);
      return reply.text;
    } catch (error) {
      // Only the error type: database messages can repeat the values that were being saved.
      this.logger.error(`Runtime failure: ${(error as Error).name}`);
      return `END ${RUNTIME_MESSAGES.unavailable}`;
    }
  }

  private recordTiming(ms: number) {
    this.timings.push(ms);
    if (this.timings.length > TIMING_WINDOW) this.timings.shift();
  }

  /** Reply times of recent requests, for the Live page. */
  stats() {
    const sorted = [...this.timings].sort((a, b) => a - b);
    const pick = (q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
    return {
      callbackEnabled: this.callbackEnabled,
      backend: this.config.get('USSD_ENV') === 'production' ? 'production' : 'test',
      requests: sorted.length,
      averageMs: sorted.length ? Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length) : 0,
      p95Ms: pick(0.95),
      slowestMs: sorted.at(-1) ?? 0,
    };
  }

  private async flowForCode(serviceCode: string) {
    const link = await this.codes.findOne({ where: { serviceCode } });
    if (!link) return null;
    const flow = await this.flows.findOne({ where: { id: link.flowId, environment: 'live' } });
    if (!flow || flow.currentVersion < 1) return null;
    return { flowId: flow.id, version: flow.currentVersion, graph: flow.draft };
  }

  private async flowVersion(flowId: string, version: number): Promise<FlowGraph | null> {
    const key = `${flowId}:${version}`;
    const cached = this.versionCache.get(key);
    if (cached) return cached;
    const found = await this.versions.findOne({ where: { flowId, version } });
    if (!found) return null;
    // Versions never change, so they can be kept. Keep only a few dozen.
    if (this.versionCache.size > 50) this.versionCache.delete(this.versionCache.keys().next().value!);
    this.versionCache.set(key, found.graph);
    return found.graph;
  }

  private async sweep() {
    try {
      await this.sessions.delete({ updatedAt: LessThan(new Date(Date.now() - SESSION_TTL_MS)) });
    } catch (error) {
      this.logger.warn(`Could not clear old sessions: ${(error as Error).name}`);
    }
  }

  // ---------- Which Live flow answers which code ----------

  async listCodes() {
    const links = await this.codes.find({ order: { serviceCode: 'ASC' } });
    const flows = links.length ? await this.flows.find({ where: { environment: 'live' } }) : [];
    const byId = new Map(flows.map((f) => [f.id, f]));
    return links.map((l) => ({
      serviceCode: l.serviceCode,
      flowId: l.flowId,
      flowName: byId.get(l.flowId)?.name ?? null,
      currentVersion: byId.get(l.flowId)?.currentVersion ?? null,
      updatedAt: l.updatedAt,
    }));
  }

  async setCode(serviceCode: string, flowId: string, confirmName: string) {
    const flow = await this.flows.findOne({ where: { id: flowId, environment: 'live' } });
    if (!flow) throw new NotFoundException('That Live flow was not found.');
    if (confirmName.trim() !== flow.name) throw new BadRequestException('Type the flow name to link it to this code.');
    await this.codes.save(this.codes.create({ serviceCode, flowId }));
    this.logger.log(`Code ${serviceCode} now runs Live flow "${flow.name}"`);
    return this.listCodes();
  }

  async removeCode(serviceCode: string) {
    await this.codes.delete({ serviceCode });
    this.logger.log(`Code ${serviceCode} is no longer linked to a flow`);
    return this.listCodes();
  }
}
