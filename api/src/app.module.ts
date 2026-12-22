import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthSessionEntity, UserEntity } from './auth/auth.entities.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { FlowEntity, FlowVersionEntity } from './flows/flow.entities.js';
import { FlowsController } from './flows/flows.controller.js';
import { FlowsService } from './flows/flows.service.js';
import { ReportsController } from './reports/reports.controller.js';
import { ReportsService } from './reports/reports.service.js';
import { SessionLogEntity } from './reports/session-log.entity.js';
import { RuntimeController } from './runtime/runtime.controller.js';
import { ServiceCodeEntity, UssdSessionEntity } from './runtime/runtime.entities.js';
import { RuntimeService } from './runtime/runtime.service.js';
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
        entities: [FlowEntity, FlowVersionEntity, ServiceCodeEntity, UssdSessionEntity, SessionLogEntity, UserEntity, AuthSessionEntity],
        // Creates tables automatically. Fine for local learning; use migrations before production.
        synchronize: config.get('USSD_ENV') !== 'production',
      }),
    }),
    TypeOrmModule.forFeature([FlowEntity, FlowVersionEntity, ServiceCodeEntity, UssdSessionEntity, SessionLogEntity, UserEntity, AuthSessionEntity]),
  ],
  controllers: [AppController, FlowsController, SimulatorController, RuntimeController, ReportsController, AuthController],
  providers: [FlowsService, SimulatorService, AgentApiService, RuntimeService, ReportsService, AuthService,
    // Every route needs a signed-in user unless it is marked @Public().
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
