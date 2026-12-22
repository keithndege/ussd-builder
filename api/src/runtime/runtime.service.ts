import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { DataSource, LessThan, MoreThan, Not, Repository } from 'typeorm';
import { FlowEntity, FlowVersionEntity } from '../flows/flow.entities.js';
import { FlowGraph } from '../engine/types.js';
import { ReportsService } from '../reports/reports.service.js';
import { AGENT_MESSAGES, agentNumber, checkAgent } from './agent-check.js';
import { backendIo, BackendTarget, callBackend, targetFor } from './backend-client.js';
import { ApiConnection, DEFAULT_CONNECTION, loadConnections } from './connections.js';
import { RUNTIME_MESSAGES, RuntimeReply, SESSION_TTL_MS, SessionRecord, SessionStore, UssdRequest, UssdRuntime } from './runtime.core.js';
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

  async findDropped(phoneKey: string, flowId: string, since: Date, exceptSessionId: string) {
    if (!phoneKey) return null;
    const row = await this.dataSource.getRepository(UssdSessionEntity).findOne({
      where: { phoneKey, flowId, ended: false, updatedAt: MoreThan(since), sessionId: Not(exceptSessionId) },
      order: { updatedAt: 'DESC' },
    });
    // Only sessions where the agent had answered something, and that are not themselves asking to resume.
    return row && row.state && row.lastText !== '' && !row.resumeFrom ? { ...row } : null;
  }

  async take(sessionId: string) {
    const repo = this.dataSource.getRepository(UssdSessionEntity);
    const row = await repo.findOne({ where: { sessionId } });
    if (row) await repo.delete({ sessionId });
    return row ? { ...row } : null;
  }
}

@Injectable()
export class RuntimeService implements OnModuleDestroy {
  private readonly logger = new Logger('UssdRuntime');
  private readonly runtime: UssdRuntime;
  private readonly versionCache = new Map<string, FlowGraph>();
  private readonly flowNames = new Map<string, string>();
  private readonly timings: number[] = [];
  private readonly sweepTimer: NodeJS.Timeout;
  private readonly warned = new Set<string>();
  private readonly connections: Map<string, ApiConnection>;

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(FlowEntity) private readonly flows: Repository<FlowEntity>,
    @InjectRepository(FlowVersionEntity) private readonly versions: Repository<FlowVersionEntity>,
    @InjectRepository(ServiceCodeEntity) private readonly codes: Repository<ServiceCodeEntity>,
    @InjectRepository(UssdSessionEntity) private readonly sessions: Repository<UssdSessionEntity>,
    private readonly reports: ReportsService,
  ) {
    this.connections = loadConnections((key) => config.get<string>(key));
    this.runtime = new UssdRuntime({
      store: new PgSessionStore(dataSource),
      flowForCode: (code) => this.flowForCode(code),
      flowVersion: (flowId, version) => this.flowVersion(flowId, version),
      phoneKey: (phone254) => this.phoneKey(phone254),
      checkAgent: async (phone) => {
        const target = this.backendTarget(DEFAULT_CONNECTION);
        return target ? checkAgent(target, phone, this.logger) : { kind: 'refused', message: AGENT_MESSAGES.unavailable };
      },
      io: () =>
        backendIo(async (method, path, body, options) => {
          const target = this.backendTarget(options.connection ?? DEFAULT_CONNECTION);
          if (!target) return { outcome: 'error', message: 'This service is not set up on the server.' };
          return callBackend(target, method, path, body, options, this.logger);
        }),
    });
    this.sweepTimer = setInterval(() => void this.sweep(), 60_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer);
  }

  /** A keyed hash of the agent's number. Without the secret it cannot be turned back into the number. */
  private phoneKey(phone254: string): string {
    const key = this.config.get<string>('USSD_CALLBACK_SECRET') || 'ussd-builder-local';
    return createHmac('sha256', key).update(phone254).digest('hex');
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
   * Where the runtime sends a connection's calls: its TEST address when USSD_ENV=test, its
   * PRODUCTION address only when USSD_ENV=production. (The simulator never uses this; it is test-only.)
   */
  private backendTarget(name: string): BackendTarget | null {
    const side = this.config.get('USSD_ENV') === 'production' ? 'production' : 'test';
    const target = targetFor(this.connections.get(name), side);
    if (!target && !this.warned.has(name)) {
      this.warned.add(name);
      this.logger.error(`The "${name}" API connection has no ${side} address or key in .env.`);
    }
    return target;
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
      // The session log is written after the reply goes out, so it never slows the agent down.
      void this.log(body, reply).catch((error: Error) => this.logger.warn(`Could not write the session log: ${error.name}`));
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

  private async log(body: Partial<UssdRequest>, reply: RuntimeReply) {
    const flowId = reply.flowId;
    await this.reports.record({
      sessionId: (body.sessionId ?? '').trim(),
      serviceCode: body.serviceCode ?? '',
      phone254: agentNumber(body.phoneNumber ?? ''),
      reply,
      flowName: flowId ? await this.flowName(flowId) : '',
      labelOf: async (nodeId) => {
        const graph = flowId && reply.flowVersion ? await this.flowVersion(flowId, reply.flowVersion) : null;
        const node = graph?.nodes.find((n) => n.id === nodeId);
        return node ? node.data?.label || node.type : nodeId;
      },
      at: new Date(),
    });
  }

  private async flowName(flowId: string): Promise<string> {
    const known = this.flowNames.get(flowId);
    if (known) return known;
    const flow = await this.flows.findOne({ where: { id: flowId }, select: { id: true, name: true } });
    if (flow) this.flowNames.set(flowId, flow.name);
    return flow?.name ?? '';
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
    this.flowNames.set(flow.id, flow.name);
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
      await this.reports.sweep();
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
      updatedBy: l.updatedBy,
    }));
  }

  async setCode(serviceCode: string, flowId: string, confirmName: string, by: string) {
    const flow = await this.flows.findOne({ where: { id: flowId, environment: 'live' } });
    if (!flow) throw new NotFoundException('That Live flow was not found.');
    if (confirmName.trim() !== flow.name) throw new BadRequestException('Type the flow name to link it to this code.');
    await this.codes.save(this.codes.create({ serviceCode, flowId, updatedBy: by }));
    this.logger.log(`Code ${serviceCode} now runs Live flow "${flow.name}"`);
    return this.listCodes();
  }

  async removeCode(serviceCode: string) {
    await this.codes.delete({ serviceCode });
    this.logger.log(`Code ${serviceCode} is no longer linked to a flow`);
    return this.listCodes();
  }
}
