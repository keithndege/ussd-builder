import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Public } from './auth/auth.decorators.js';
import { SimulatorService } from './simulator/simulator.service.js';
import { getTemplateGraph, TEMPLATES } from './templates/existing-journey.js';

@Controller()
export class AppController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly simulator: SimulatorService,
  ) {}

  @Public()
  @Get('health')
  async health() {
    await this.dataSource.query('SELECT 1');
    return { status: 'ok', database: 'connected' };
  }

  /** What the UI needs to know about this server. No secrets. */
  @Get('config')
  appConfig() {
    return {
      ussdEnv: this.config.get('USSD_ENV') ?? 'test',
      simulatorEnabled: this.simulator.isEnabled(),
      testApiConfigured: this.simulator.testApiConfigured,
      /** Names of the API connections and whether each is set up. Never addresses or keys. */
      connections: this.simulator.connections,
    };
  }

  @Get('templates')
  templates() {
    return TEMPLATES;
  }

  @Get('templates/:key')
  template(@Param('key') key: string) {
    const info = TEMPLATES.find((t) => t.key === key);
    const graph = getTemplateGraph(key);
    if (!info || !graph) throw new NotFoundException('Unknown template.');
    return { ...info, graph };
  }
}
