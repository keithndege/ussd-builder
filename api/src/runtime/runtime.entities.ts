import { Column, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { EngineState } from '../engine/engine.js';

/** Which Live flow answers each USSD code. Set by an admin on the Live page. */
@Entity('service_codes')
export class ServiceCodeEntity {
  /** The dialled code exactly as Africa's Talking sends it, e.g. *384*123# */
  @PrimaryColumn({ type: 'varchar', length: 40 })
  serviceCode: string;

  @Column({ type: 'uuid' })
  flowId: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Email of the admin who linked it. */
  @Column({ type: 'varchar', length: 254, nullable: true })
  updatedBy: string | null;
}

/**
 * One USSD session in progress. `state` holds the agent's answers, so it is cleared when the
 * session ends, and every row is deleted 10 minutes after its last request.
 */
@Entity('ussd_sessions')
export class UssdSessionEntity {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  sessionId: string;

  @Column({ type: 'uuid' })
  flowId: string;

  /** The Live version the session started on. A promotion mid-session does not change it. */
  @Column({ type: 'int' })
  flowVersion: number;

  @Column({ type: 'jsonb', nullable: true })
  state: EngineState | null;

  @Column({ type: 'text', default: '' })
  lastText: string;

  @Column({ type: 'text', default: '' })
  lastResponse: string;

  @Column({ type: 'boolean', default: false })
  ended: boolean;

  @Index()
  @Column({ type: 'timestamptz' })
  updatedAt: Date;

  /** Keyed hash of the agent's number, to offer "continue where you left off". Never the number. */
  @Index()
  @Column({ type: 'varchar', length: 64, default: '' })
  phoneKey: string;

  /** While asking "continue or start again": the dropped session it would continue. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  resumeFrom: string | null;
}
