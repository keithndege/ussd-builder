import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThan, Repository } from 'typeorm';
import { CreateUserDto, UpdateUserDto } from './auth.dto.js';
import { AuthSessionEntity, AuthUser, UserEntity } from './auth.entities.js';
import { hashPassword, hashToken, newToken, sameSecret, verifyPassword } from './password.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MS = 15 * 60 * 1000;
export const SETUP_CODE_MIN = 16;
const WRONG_LOGIN = 'Email or password is wrong.';
/** Re-check a token's user at most this often per token (keeps each request to one small lookup). */
const TOKEN_CACHE_MS = 30 * 1000;

const toAuthUser = (u: UserEntity): AuthUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  mustChangePassword: u.mustChangePassword,
});

const publicUser = (u: UserEntity) => ({
  ...toAuthUser(u),
  active: u.active,
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
  locked: !!u.lockedUntil && u.lockedUntil > new Date(),
});

const normalEmail = (email: string) => email.trim().toLowerCase();

/**
 * The temporary sign-in: email + password, with sessions kept in the database (so it works the
 * same on one server or many Lambda copies). Google Workspace sign-in can replace the password
 * step later; users, roles and sessions stay as they are.
 * Nothing here logs passwords, tokens or emails.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');
  private readonly tokenCache = new Map<string, { user: AuthUser; until: number }>();

  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(AuthSessionEntity) private readonly sessions: Repository<AuthSessionEntity>,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /** How long a sign-in lasts (AUTH_SESSION_HOURS, 1-72, default 12). */
  get sessionHours(): number {
    const n = Number(this.config.get('AUTH_SESSION_HOURS'));
    return Number.isFinite(n) && n >= 1 ? Math.min(72, Math.round(n)) : 12;
  }

  private get setupCode(): string | null {
    const code = this.config.get<string>('AUTH_SETUP_CODE') ?? '';
    return code.length >= SETUP_CODE_MIN ? code : null;
  }

  /** What the sign-in page needs to know before anyone signs in. */
  async status() {
    const needsSetup = (await this.users.count()) === 0;
    return { needsSetup, setupEnabled: needsSetup && this.setupCode !== null };
  }

  /** Creates the first admin. Only works while there are no users, and only with AUTH_SETUP_CODE. */
  async setup(code: string, name: string, email: string, password: string) {
    const expected = this.setupCode;
    if (!expected) throw new ForbiddenException(`Set AUTH_SETUP_CODE (at least ${SETUP_CODE_MIN} characters) in api/.env first.`);
    if (!sameSecret(code, expected)) throw new ForbiddenException('The setup code is wrong.');

    const passwordHash = await hashPassword(password);
    const user = await this.dataSource.transaction(async (m) => {
      // Lock, so two setups at the same moment cannot both create an admin.
      await m.query(`SELECT pg_advisory_xact_lock(hashtext('ussd-builder-auth-setup'))`);
      if ((await m.count(UserEntity)) > 0) throw new ConflictException('Setup is already done. Please sign in.');
      return m.save(m.create(UserEntity, { email: normalEmail(email), name: name.trim(), role: 'admin', passwordHash }));
    });
    this.logger.log('First admin account created');
    return this.startSession(user);
  }

  async login(email: string, password: string) {
    const now = new Date();
    const user = await this.users.findOne({ where: { email: normalEmail(email) } });
    if (user?.lockedUntil && user.lockedUntil > now) {
      throw new UnauthorizedException('Too many wrong passwords. Try again in 15 minutes, or ask an admin to reset it.');
    }
    // verifyPassword takes the same time whether or not the account exists.
    const ok = await verifyPassword(password, user?.passwordHash ?? null);
    if (!user || !ok || !user.active) {
      if (user && !ok) await this.recordFailure(user);
      throw new UnauthorizedException(WRONG_LOGIN);
    }
    user.failedLogins = 0;
    user.lockedUntil = null;
    user.lastLoginAt = now;
    await this.users.save(user);
    await this.sessions.delete({ expiresAt: LessThan(now) }); // tidy up old sign-ins
    return this.startSession(user);
  }

  private async recordFailure(user: UserEntity) {
    user.failedLogins += 1;
    if (user.failedLogins >= MAX_FAILED_LOGINS) {
      user.failedLogins = 0;
      user.lockedUntil = new Date(Date.now() + LOCK_MS);
      this.logger.warn('An account was locked after repeated wrong passwords');
    }
    await this.users.save(user);
  }

  private async startSession(user: UserEntity) {
    const { token, tokenHash } = newToken();
    const expiresAt = new Date(Date.now() + this.sessionHours * 60 * 60 * 1000);
    await this.sessions.save(this.sessions.create({ tokenHash, userId: user.id, expiresAt }));
    return { token, expiresAt, user: toAuthUser(user) };
  }

  /** The user a token belongs to, or null if it is unknown, expired or the account is off. */
  async userForToken(token: string): Promise<AuthUser | null> {
    const tokenHash = hashToken(token);
    const cached = this.tokenCache.get(tokenHash);
    if (cached && cached.until > Date.now()) return cached.user;

    const session = await this.sessions.findOne({ where: { tokenHash } });
    if (!session || session.expiresAt <= new Date()) return null;
    const user = await this.users.findOne({ where: { id: session.userId } });
    if (!user || !user.active) return null;

    const authUser = toAuthUser(user);
    if (this.tokenCache.size > 1000) this.tokenCache.clear();
    this.tokenCache.set(tokenHash, { user: authUser, until: Math.min(Date.now() + TOKEN_CACHE_MS, session.expiresAt.getTime()) });
    return authUser;
  }

  async logout(token: string) {
    const tokenHash = hashToken(token);
    this.tokenCache.delete(tokenHash);
    await this.sessions.delete({ tokenHash });
    return { ok: true };
  }

  /** Signs a user out everywhere (after a role change, switch-off or password reset). */
  private async endSessions(userId: string) {
    await this.sessions.delete({ userId });
    for (const [key, entry] of this.tokenCache) if (entry.user.id === userId) this.tokenCache.delete(key);
  }

  async changePassword(me: AuthUser, currentToken: string, currentPassword: string, newPassword: string) {
    const user = await this.users.findOneOrFail({ where: { id: me.id } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      await this.recordFailure(user);
      throw new BadRequestException('The current password is wrong.');
    }
    if (currentPassword === newPassword) throw new BadRequestException('Choose a password different from the current one.');
    user.passwordHash = await hashPassword(newPassword);
    user.mustChangePassword = false;
    await this.users.save(user);
    // Sign out other browsers; keep this one, but forget its cached "must change" state.
    await this.sessions
      .createQueryBuilder()
      .delete()
      .where('"userId" = :id AND "tokenHash" <> :keep', { id: user.id, keep: hashToken(currentToken) })
      .execute();
    this.tokenCache.clear();
    return toAuthUser(user);
  }

  // ----- Users page (admins) -----

  async listUsers() {
    const all = await this.users.find({ order: { name: 'ASC' } });
    return all.map(publicUser);
  }

  async createUser(dto: CreateUserDto) {
    const email = normalEmail(dto.email);
    if (await this.users.exists({ where: { email } })) throw new ConflictException('Someone already has that email.');
    const user = await this.users.save(
      this.users.create({
        email,
        name: dto.name.trim(),
        role: dto.role,
        passwordHash: await hashPassword(dto.temporaryPassword),
        mustChangePassword: true,
      }),
    );
    return publicUser(user);
  }

  async updateUser(me: AuthUser, id: string, dto: UpdateUserDto) {
    const user = await this.findUser(id);
    const losesAdmin = user.role === 'admin' && user.active && (dto.role === 'editor' || dto.active === false);
    if (losesAdmin) {
      if (user.id === me.id) throw new BadRequestException('You cannot remove your own admin access or switch yourself off.');
      await this.assertAnotherAdmin(user.id);
    }
    if (dto.active === false && user.id === me.id) throw new BadRequestException('You cannot switch yourself off.');

    const roleChanged = dto.role !== undefined && dto.role !== user.role;
    if (dto.name !== undefined) user.name = dto.name.trim();
    if (dto.role !== undefined) user.role = dto.role;
    if (dto.active !== undefined) user.active = dto.active;
    await this.users.save(user);
    if (roleChanged || dto.active === false) await this.endSessions(user.id);
    return publicUser(user);
  }

  async resetPassword(me: AuthUser, id: string, temporaryPassword: string) {
    const user = await this.findUser(id);
    if (user.id === me.id) throw new BadRequestException('Use "Change password" for your own account.');
    user.passwordHash = await hashPassword(temporaryPassword);
    user.mustChangePassword = true;
    user.failedLogins = 0;
    user.lockedUntil = null;
    await this.users.save(user);
    await this.endSessions(user.id);
    return publicUser(user);
  }

  private async findUser(id: string) {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('That user was not found.');
    return user;
  }

  private async assertAnotherAdmin(exceptId: string) {
    const others = await this.users
      .createQueryBuilder('u')
      .where(`u.role = 'admin' AND u.active = true AND u.id <> :id`, { id: exceptId })
      .getCount();
    if (others === 0) throw new BadRequestException('There must always be at least one active admin.');
  }
}
