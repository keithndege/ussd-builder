import { Body, Controller, Delete, Param, Post } from '@nestjs/common';
import { SimulatorService } from './simulator.service.js';
import { FlowsService } from '../flows/flows.service.js';
import { sanitizeGraph } from '../flows/sanitize.js';
import { SimulatorInputDto, SimulatorStartDto } from '../flows/flows.dto.js';

@Controller('simulator')
export class SimulatorController {
  constructor(
    private readonly simulator: SimulatorService,
    private readonly flows: FlowsService,
  ) {}

  /**
   * Only Sandbox flows can be simulated. Looking the flow up under "sandbox"
   * means a Live flow id is simply not found here.
   */
  @Post('start')
  async start(@Body() dto: SimulatorStartDto) {
    this.simulator.assertEnabled();
    const flow = await this.flows.get('sandbox', dto.flowId);
    const graph = dto.graph ? sanitizeGraph(dto.graph) : flow.draft;
    return this.simulator.start(graph, dto.mode, dto.agent ?? {});
  }

  @Post(':sessionId/input')
  input(@Param('sessionId') sessionId: string, @Body() dto: SimulatorInputDto) {
    return this.simulator.input(sessionId, dto.input);
  }

  @Delete(':sessionId')
  end(@Param('sessionId') sessionId: string) {
    return this.simulator.end(sessionId);
  }
}
