import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AdminOnly, AllowedBeforePasswordChange, CurrentUser, Public } from './auth.decorators.js';
import { ChangePasswordDto, CreateUserDto, LoginDto, ResetPasswordDto, SetupDto, UpdateUserDto } from './auth.dto.js';
import type { AuthUser } from './auth.entities.js';
import { AuthService } from './auth.service.js';

const bearer = (header?: string) => (header ?? '').replace(/^Bearer /, '');

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Whether the first admin still has to be created. */
  @Public()
  @Get('auth/status')
  status() {
    return this.auth.status();
  }

  @Public()
  @Post('auth/setup')
  setup(@Body() dto: SetupDto) {
    return this.auth.setup(dto.code, dto.name, dto.email, dto.password);
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @AllowedBeforePasswordChange()
  @Get('auth/me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @AllowedBeforePasswordChange()
  @Post('auth/logout')
  @HttpCode(200)
  logout(@Headers('authorization') header?: string) {
    return this.auth.logout(bearer(header));
  }

  @AllowedBeforePasswordChange()
  @Post('auth/change-password')
  @HttpCode(200)
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Headers('authorization') header?: string) {
    return this.auth.changePassword(user, bearer(header), dto.currentPassword, dto.newPassword);
  }

  @AdminOnly()
  @Get('users')
  listUsers() {
    return this.auth.listUsers();
  }

  @AdminOnly()
  @Post('users')
  createUser(@Body() dto: CreateUserDto) {
    return this.auth.createUser(dto);
  }

  @AdminOnly()
  @Patch('users/:id')
  updateUser(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.auth.updateUser(user, id, dto);
  }

  @AdminOnly()
  @Post('users/:id/reset-password')
  @HttpCode(200)
  resetPassword(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(user, id, dto.temporaryPassword);
  }
}
