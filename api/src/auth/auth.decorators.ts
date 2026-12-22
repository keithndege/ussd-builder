import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthUser } from './auth.entities.js';

export const PUBLIC_KEY = 'auth:public';
export const ADMIN_KEY = 'auth:admin';
export const PASSWORD_CHANGE_OK_KEY = 'auth:password-change-ok';

/** Anyone can call this route without signing in. Use sparingly. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Only admins can call this route. */
export const AdminOnly = () => SetMetadata(ADMIN_KEY, true);

/** Allowed even while the user still has to change a temporary password. */
export const AllowedBeforePasswordChange = () => SetMetadata(PASSWORD_CHANGE_OK_KEY, true);

/** The signed-in user, set by the AuthGuard. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<{ user: AuthUser }>().user;
});
