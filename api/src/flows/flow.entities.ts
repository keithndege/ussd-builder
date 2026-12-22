import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Environment, FlowGraph } from '../engine/types.js';

/**
 * A flow lives in exactly one environment. "sandbox" flows are editable.
 * "live" flows are created only by promoting a sandbox version, and are read-only.
 * Only flow designs are stored here, never customer data.
 */
@Entity('flows')
@Index(['environment', 'name'], { unique: true })
export class FlowEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  environment: Environment;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  /** The working copy. In live this always equals the current version. */
  @Column({ type: 'jsonb' })
  draft: FlowGraph;

  @Column({ type: 'int', default: 0 })
  currentVersion: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

/** An immutable snapshot of a flow. */
@Entity('flow_versions')
@Index(['flowId', 'version'], { unique: true })
export class FlowVersionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  flowId: string;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'jsonb' })
  graph: FlowGraph;

  @Column({ type: 'text', default: '' })
  note: string;

  /** Where the version came from, e.g. "sandbox v3" or "rollback to v2". */
  @Column({ type: 'varchar', length: 200, nullable: true })
  source: string | null;

  /** Email of the person who saved, promoted or rolled back to this version. */
  @Column({ type: 'varchar', length: 254, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
