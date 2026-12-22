import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type Role = 'editor' | 'admin';
export const ROLES: Role[] = ['editor', 'admin'];

/**
 * A person who can use the builder. Editors build and test in Sandbox; admins can also promote,
 * roll back, link service codes and manage users. When Google sign-in is added, it will match
 * the same email, so roles carry over.
 */
@Entity('users')
export class UserEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Always stored in lower case. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 254 })
  email: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 10, default: 'editor' })
  role: Role;

  /** Switched-off accounts cannot sign in. */
  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** scrypt hash, never the password. Null for accounts that will only use Google sign-in. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  passwordHash: string | null;

  /** True after an admin sets a temporary password: it must be changed at the next sign-in. */
  @Column({ type: 'boolean', default: false })
  mustChangePassword: boolean;

  @Column({ type: 'int', default: 0 })
  failedLogins: number;

  @Column({ type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

/** A signed-in browser. Only a hash of the token is stored, so a copy of this table cannot sign anyone in. */
@Entity('auth_sessions')
export class AuthSessionEntity {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  tokenHash: string;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Index()
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

/** What the rest of the API knows about the person making a request. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}
