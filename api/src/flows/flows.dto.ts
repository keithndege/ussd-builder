import { IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateFlowDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsObject()
  graph?: Record<string, unknown>;

  /** Start from a built-in template instead of a blank flow. */
  @IsOptional()
  @IsString()
  templateKey?: string;
}

export class UpdateFlowDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsObject()
  graph?: Record<string, unknown>;
}

export class PublishVersionDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class PromoteDto {
  @IsInt()
  version: number;

  /** The flow name, typed out to confirm. */
  @IsString()
  confirmName: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class RollbackDto {
  @IsInt()
  version: number;

  @IsString()
  confirmName: string;
}

export class ValidateDto {
  @IsObject()
  graph: Record<string, unknown>;
}

export class SimulatorStartDto {
  @IsString()
  flowId: string;

  /** The unsaved canvas. When omitted, the saved draft is used. */
  @IsOptional()
  @IsObject()
  graph?: Record<string, unknown>;

  @IsIn(['mock', 'test-api'])
  mode: 'mock' | 'test-api';

  @IsOptional()
  @IsObject()
  agent?: { phone?: string; name?: string; id?: string };
}

export class SimulatorInputDto {
  @IsString()
  @MaxLength(200)
  input: string;
}
