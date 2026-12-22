import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { OUTCOMES, ReportsService } from './reports.service.js';
import type { SessionOutcome } from './session-log.entity.js';

class ReportQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;

  @IsOptional()
  @IsUUID()
  flowId?: string;

  @IsOptional()
  @IsIn(OUTCOMES)
  outcome?: SessionOutcome;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  summary(@Query() q: ReportQuery) {
    return this.reports.summary({ days: q.days ?? 30, flowId: q.flowId });
  }

  @Get('sessions')
  sessions(@Query() q: ReportQuery) {
    return this.reports.sessions({ days: q.days ?? 30, flowId: q.flowId, outcome: q.outcome, page: q.page });
  }
}
