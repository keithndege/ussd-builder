import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { FlowEntity, FlowVersionEntity } from './flow.entities.js';
import { CreateFlowDto, PromoteDto, PublishVersionDto, RollbackDto, UpdateFlowDto } from './flows.dto.js';
import { emptyGraph, sanitizeGraph } from './sanitize.js';
import { validateGraph } from '../engine/graph.js';
import { Environment, FlowGraph } from '../engine/types.js';
import { getTemplateGraph } from '../templates/existing-journey.js';

@Injectable()
export class FlowsService {
  constructor(
    @InjectRepository(FlowEntity) private readonly flows: Repository<FlowEntity>,
    @InjectRepository(FlowVersionEntity) private readonly versions: Repository<FlowVersionEntity>,
    private readonly dataSource: DataSource,
  ) {}

  /** Reads the environment from the URL. The server, not the browser, decides what is allowed. */
  parseEnv(value: string): Environment {
    if (value !== 'sandbox' && value !== 'live') {
      throw new BadRequestException('The environment must be "sandbox" or "live".');
    }
    return value;
  }

  private requireSandbox(env: Environment, action: string) {
    if (env !== 'sandbox') {
      throw new ForbiddenException(
        `Live flows are read-only. ${action} in Sandbox, then promote the version to Live.`,
      );
    }
  }

  async list(env: Environment) {
    const flows = await this.flows.find({ where: { environment: env }, order: { updatedAt: 'DESC' } });
    if (flows.length === 0) return [];

    const counts = await this.versions
      .createQueryBuilder('v')
      .select('v.flowId', 'flowId')
      .addSelect('COUNT(*)', 'count')
      .groupBy('v.flowId')
      .getRawMany<{ flowId: string; count: string }>();
    const countById = new Map(counts.map((c) => [c.flowId, Number(c.count)]));

    return flows.map((f) => ({
      id: f.id,
      environment: f.environment,
      name: f.name,
      description: f.description,
      currentVersion: f.currentVersion,
      versionCount: countById.get(f.id) ?? 0,
      nodeCount: f.draft?.nodes?.length ?? 0,
      updatedAt: f.updatedAt,
    }));
  }

  async get(env: Environment, id: string): Promise<FlowEntity> {
    const flow = await this.flows.findOne({ where: { id, environment: env } });
    if (!flow) throw new NotFoundException('That flow was not found in this environment.');
    return flow;
  }

  async create(env: Environment, dto: CreateFlowDto): Promise<FlowEntity> {
    this.requireSandbox(env, 'Create flows');

    let graph: FlowGraph;
    if (dto.templateKey) {
      const template = getTemplateGraph(dto.templateKey);
      if (!template) throw new BadRequestException('Unknown template.');
      graph = template;
    } else {
      graph = dto.graph ? sanitizeGraph(dto.graph) : emptyGraph();
    }

    const name = dto.name.trim();
    await this.assertNameFree(env, name);
    return this.flows.save(
      this.flows.create({ environment: env, name, description: dto.description?.trim() ?? '', draft: graph }),
    );
  }

  async update(env: Environment, id: string, dto: UpdateFlowDto): Promise<FlowEntity> {
    this.requireSandbox(env, 'Edit flows');
    const flow = await this.get(env, id);

    if (dto.name !== undefined && dto.name.trim() !== flow.name) {
      await this.assertNameFree(env, dto.name.trim(), id);
      flow.name = dto.name.trim();
    }
    if (dto.description !== undefined) flow.description = dto.description.trim();
    if (dto.graph !== undefined) flow.draft = sanitizeGraph(dto.graph);
    return this.flows.save(flow);
  }

  async remove(env: Environment, id: string) {
    this.requireSandbox(env, 'Delete flows');
    const flow = await this.get(env, id);
    await this.dataSource.transaction(async (m) => {
      await m.delete(FlowVersionEntity, { flowId: flow.id });
      await m.delete(FlowEntity, { id: flow.id });
    });
    return { ok: true };
  }

  async listVersions(env: Environment, id: string) {
    const flow = await this.get(env, id);
    const versions = await this.versions.find({ where: { flowId: flow.id }, order: { version: 'DESC' } });
    return versions.map((v) => ({
      id: v.id,
      version: v.version,
      note: v.note,
      source: v.source,
      createdBy: v.createdBy,
      createdAt: v.createdAt,
      isCurrent: v.version === flow.currentVersion,
    }));
  }

  async getVersion(env: Environment, id: string, version: number) {
    const flow = await this.get(env, id);
    const found = await this.versions.findOne({ where: { flowId: flow.id, version } });
    if (!found) throw new NotFoundException(`Version ${version} was not found.`);
    return found;
  }

  /** Sandbox: freeze the draft as a new immutable version. */
  async publishVersion(env: Environment, id: string, dto: PublishVersionDto, by: string) {
    this.requireSandbox(env, 'Save versions');
    const flow = await this.get(env, id);
    const issues = validateGraph(flow.draft);
    if (issues.errors.length > 0) {
      throw new BadRequestException({ message: 'Fix these problems before saving a version.', issues });
    }
    return this.dataSource.transaction((m) =>
      this.addVersion(m, flow, flow.draft, dto.note ?? '', `sandbox draft`, by),
    );
  }

  /** Copies a tested sandbox version to Live. The name must be typed to confirm. */
  async promote(sandboxId: string, dto: PromoteDto, by: string) {
    const source = await this.get('sandbox', sandboxId);
    this.assertConfirmed(dto.confirmName, source.name, 'Type the flow name to promote it to Live.');

    const version = await this.versions.findOne({ where: { flowId: source.id, version: dto.version } });
    if (!version) throw new NotFoundException(`Sandbox version ${dto.version} was not found.`);

    const issues = validateGraph(version.graph);
    if (issues.errors.length > 0) {
      throw new BadRequestException({ message: 'This version has problems and cannot go live.', issues });
    }

    return this.dataSource.transaction(async (m) => {
      let live = await m.findOne(FlowEntity, { where: { environment: 'live', name: source.name } });
      if (!live) {
        live = await m.save(
          m.create(FlowEntity, {
            environment: 'live',
            name: source.name,
            description: source.description,
            draft: version.graph,
            currentVersion: 0,
          }),
        );
      }
      live.description = source.description;
      await this.addVersion(m, live, version.graph, dto.note ?? version.note, `promoted from sandbox v${version.version}`, by);
      return m.findOneOrFail(FlowEntity, { where: { id: live.id } });
    });
  }

  /** Live: make an older version current again by copying it as a new version. */
  async rollback(liveId: string, dto: RollbackDto, by: string) {
    const live = await this.get('live', liveId);
    this.assertConfirmed(dto.confirmName, live.name, 'Type the flow name to roll back.');

    const old = await this.versions.findOne({ where: { flowId: live.id, version: dto.version } });
    if (!old) throw new NotFoundException(`Live version ${dto.version} was not found.`);

    return this.dataSource.transaction(async (m) => {
      await this.addVersion(m, live, old.graph, `Rollback to v${old.version}`, `rollback to v${old.version}`, by);
      return m.findOneOrFail(FlowEntity, { where: { id: live.id } });
    });
  }

  private async addVersion(
    m: EntityManager,
    flow: FlowEntity,
    graph: FlowGraph,
    note: string,
    source: string,
    by: string,
  ) {
    const last = await m
      .createQueryBuilder(FlowVersionEntity, 'v')
      .select('MAX(v.version)', 'max')
      .where('v.flowId = :id', { id: flow.id })
      .getRawOne<{ max: number | null }>();
    const next = Number(last?.max ?? 0) + 1;

    const version = await m.save(
      m.create(FlowVersionEntity, { flowId: flow.id, version: next, graph, note: note.trim(), source, createdBy: by }),
    );
    flow.currentVersion = next;
    flow.draft = graph;
    await m.save(flow);
    return version;
  }

  private assertConfirmed(typed: string, expected: string, message: string) {
    if (typed.trim() !== expected) throw new BadRequestException(message);
  }

  private async assertNameFree(env: Environment, name: string, exceptId?: string) {
    const existing = await this.flows.findOne({ where: { environment: env, name } });
    if (existing && existing.id !== exceptId) {
      throw new ConflictException(`A ${env} flow called "${name}" already exists.`);
    }
  }
}
