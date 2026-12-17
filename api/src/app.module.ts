import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { FlowEntity, FlowVersionEntity } from './flows/flow.entities.js';
import { FlowsController } from './flows/flows.controller.js';
import { FlowsService } from './flows/flows.service.js';
import { AgentApiService } from './simulator/agent-api.service.js';
import { SimulatorController } from './simulator/simulator.controller.js';
import { SimulatorService } from './simulator/simulator.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.getOrThrow<string>('DB_HOST'),
        port: Number(config.getOrThrow<string>('DB_PORT')),
        username: config.getOrThrow<string>('DB_USER'),
        password: config.getOrThrow<string>('DB_PASSWORD'),
        database: config.getOrThrow<string>('DB_NAME'),
        entities: [FlowEntity, FlowVersionEntity],
        // Creates tables automatically. Fine for local learning; use migrations before production.
        synchronize: config.get('USSD_ENV') !== 'production',
      }),
    }),
    TypeOrmModule.forFeature([FlowEntity, FlowVersionEntity]),
  ],
  controllers: [AppController, FlowsController, SimulatorController],
  providers: [FlowsService, SimulatorService, AgentApiService],
})
export class AppModule {}
