import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { AdminOnly, CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.entities.js';
import { FlowsService } from './flows.service.js';
import { CreateFlowDto, PromoteDto, PublishVersionDto, RollbackDto, UpdateFlowDto, ValidateDto } from './flows.dto.js';
import { sanitizeGraph } from './sanitize.js';
import { validateGraph } from '../engine/graph.js';
import { SimulatorService } from '../simulator/simulator.service.js';

@Controller()
export class FlowsController {
  constructor(
    private readonly flows: FlowsService,
    private readonly simulator: SimulatorService,
  ) {}

  @Post('validate')
  validate(@Body() dto: ValidateDto) {
    return validateGraph(
      sanitizeGraph(dto.graph),
      this.simulator.connections.map((c) => c.name),
    );
  }

  @Get(':env/flows')
  list(@Param('env') env: string) {
    return this.flows.list(this.flows.parseEnv(env));
  }

  @Post(':env/flows')
  create(@Param('env') env: string, @Body() dto: CreateFlowDto) {
    return this.flows.create(this.flows.parseEnv(env), dto);
  }

  @Get(':env/flows/:id')
  get(@Param('env') env: string, @Param('id') id: string) {
    return this.flows.get(this.flows.parseEnv(env), id);
  }

  @Put(':env/flows/:id')
  update(@Param('env') env: string, @Param('id') id: string, @Body() dto: UpdateFlowDto) {
    return this.flows.update(this.flows.parseEnv(env), id, dto);
  }

  @Delete(':env/flows/:id')
  remove(@Param('env') env: string, @Param('id') id: string) {
    return this.flows.remove(this.flows.parseEnv(env), id);
  }

  @Get(':env/flows/:id/versions')
  versions(@Param('env') env: string, @Param('id') id: string) {
    return this.flows.listVersions(this.flows.parseEnv(env), id);
  }

  @Get(':env/flows/:id/versions/:version')
  version(@Param('env') env: string, @Param('id') id: string, @Param('version', ParseIntPipe) version: number) {
    return this.flows.getVersion(this.flows.parseEnv(env), id, version);
  }

  @Post(':env/flows/:id/versions')
  publish(@Param('env') env: string, @Param('id') id: string, @Body() dto: PublishVersionDto, @CurrentUser() user: AuthUser) {
    return this.flows.publishVersion(this.flows.parseEnv(env), id, dto, user.email);
  }

  /** Always starts from a sandbox flow and writes to Live. */
  @AdminOnly()
  @Post('sandbox/flows/:id/promote')
  promote(@Param('id') id: string, @Body() dto: PromoteDto, @CurrentUser() user: AuthUser) {
    return this.flows.promote(id, dto, user.email);
  }

  @AdminOnly()
  @Post('live/flows/:id/rollback')
  rollback(@Param('id') id: string, @Body() dto: RollbackDto, @CurrentUser() user: AuthUser) {
    return this.flows.rollback(id, dto, user.email);
  }
}
