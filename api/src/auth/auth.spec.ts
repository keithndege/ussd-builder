import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ADMIN_KEY, PASSWORD_CHANGE_OK_KEY, PUBLIC_KEY } from './auth.decorators.js';
import type { AuthUser } from './auth.entities.js';
import { AuthGuard } from './auth.guard.js';
import type { AuthService } from './auth.service.js';
import { hashPassword, hashToken, newToken, sameSecret, verifyPassword } from './password.js';

describe('passwords', () => {
  it('stores a salted hash that only the right password matches', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).not.toContain('correct');
    expect(a).not.toBe(b); // different salt each time
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('wrong horse battery', a)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it('makes random tokens and stores only their hash', () => {
    const one = newToken();
    expect(one.token).not.toBe(newToken().token);
    expect(one.tokenHash).toBe(hashToken(one.token));
    expect(one.tokenHash).not.toContain(one.token);
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abd')).toBe(false);
  });
});

describe('the sign-in guard', () => {
  const token = 'a'.repeat(43);
  const editor: AuthUser = { id: '1', email: 'e@x.org', name: 'Ed', role: 'editor', mustChangePassword: false };

  function check(flags: string[], user: AuthUser | null, header: string | undefined = `Bearer ${token}`) {
    const reflector = { getAllAndOverride: (key: string) => flags.includes(key) } as unknown as Reflector;
    const auth = { userForToken: async (t: string) => (t === token ? user : null) } as unknown as AuthService;
    const request: { headers: Record<string, string | undefined>; user?: AuthUser } = { headers: { authorization: header } };
    const context = {
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { result: new AuthGuard(reflector, auth).canActivate(context), request };
  }

  it('lets anyone through to a public route', async () => {
    await expect(check([PUBLIC_KEY], null, undefined).result).resolves.toBe(true);
  });

  it('refuses a request with no token, a bad token or a malformed header', async () => {
    await expect(check([], editor, '').result).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(check([], editor, `Bearer ${'b'.repeat(43)}`).result).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(check([], editor, `Basic ${token}`).result).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('lets a signed-in editor in, and remembers who they are', async () => {
    const { result, request } = check([], editor);
    await expect(result).resolves.toBe(true);
    expect(request.user?.email).toBe('e@x.org');
  });

  it('keeps editors out of admin routes', async () => {
    await expect(check([ADMIN_KEY], editor).result).rejects.toBeInstanceOf(ForbiddenException);
    await expect(check([ADMIN_KEY], { ...editor, role: 'admin' }).result).resolves.toBe(true);
  });

  it('allows only the password-change routes until a temporary password is changed', async () => {
    const temp = { ...editor, mustChangePassword: true };
    await expect(check([], temp).result).rejects.toBeInstanceOf(ForbiddenException);
    await expect(check([PASSWORD_CHANGE_OK_KEY], temp).result).resolves.toBe(true);
  });
});
