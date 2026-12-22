import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ADMIN_KEY, PASSWORD_CHANGE_OK_KEY, PUBLIC_KEY } from './auth.decorators.js';
import type { AuthUser } from './auth.entities.js';
import { AuthService } from './auth.service.js';

/**
 * Runs before every route. Routes are closed by default: a request needs a valid sign-in token
 * in "Authorization: Bearer <token>", unless the route is marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flag = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]);
    if (flag(PUBLIC_KEY)) return true;

    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: AuthUser }>();
    const match = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.authorization ?? '');
    const user = match ? await this.auth.userForToken(match[1]) : null;
    if (!user) throw new UnauthorizedException('Please sign in.');
    request.user = user;

    if (user.mustChangePassword && !flag(PASSWORD_CHANGE_OK_KEY)) {
      throw new ForbiddenException('Change your temporary password first.');
    }
    if (flag(ADMIN_KEY) && user.role !== 'admin') {
      throw new ForbiddenException('Only admins can do this.');
    }
    return true;
  }
}
