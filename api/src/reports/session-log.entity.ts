import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

export type SessionOutcome = 'in-progress' | 'completed' | 'dropped' | 'refused' | 'error' | 'resumed';

/**
 * One row per USSD session, for reports. It never holds typed answers or full phone numbers:
 * only the last 3 digits of the agent's number, the steps walked and how the session ended.
 * Rows are deleted after LOG_RETENTION_DAYS (90 by default).
 */
@Entity('session_logs')
export class SessionLogEntity {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  sessionId: string;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  flowId: string | null;

  @Column({ type: 'varchar', length: 120, default: '' })
  flowName: string;

  @Column({ type: 'int', nullable: true })
  flowVersion: number | null;

  @Column({ type: 'varchar', length: 40, default: '' })
  serviceCode: string;

  /** Last 3 digits of the agent's number, to tell sessions apart. Never the full number. */
  @Column({ type: 'varchar', length: 3, default: '' })
  phoneLast3: string;

  @Index()
  @Column({ type: 'timestamptz' })
  startedAt: Date;

  @Column({ type: 'timestamptz' })
  lastAt: Date;

  @Column({ type: 'int', default: 0 })
  durationMs: number;

  /** How many requests (screens) the session had. */
  @Column({ type: 'int', default: 0 })
  requests: number;

  /** Step ids walked, in order (at most 300). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  path: string[];

  /** The step the session was on last: where it ended, or where the agent dropped off. */
  @Column({ type: 'varchar', length: 100, default: '' })
  lastNodeId: string;

  @Column({ type: 'varchar', length: 160, default: '' })
  lastNodeLabel: string;

  @Index()
  @Column({ type: 'varchar', length: 20 })
  outcome: SessionOutcome;

  /** A fixed system message for refused or failed sessions (never anything the agent typed). */
  @Column({ type: 'varchar', length: 200, default: '' })
  note: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  resumedFrom: string | null;
}
