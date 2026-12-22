import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Role, ROLES } from './auth.entities.js';
import { PASSWORD_MAX, PASSWORD_MIN } from './password.js';

export class LoginDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MaxLength(PASSWORD_MAX)
  password: string;
}

export class SetupDto {
  @IsString()
  @MaxLength(200)
  code: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(PASSWORD_MIN, { message: `Use at least ${PASSWORD_MIN} characters for the password.` })
  @MaxLength(PASSWORD_MAX)
  password: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(PASSWORD_MAX)
  currentPassword: string;

  @IsString()
  @MinLength(PASSWORD_MIN, { message: `Use at least ${PASSWORD_MIN} characters for the new password.` })
  @MaxLength(PASSWORD_MAX)
  newPassword: string;
}

export class CreateUserDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsIn(ROLES)
  role: Role;

  @IsString()
  @MinLength(PASSWORD_MIN, { message: `Use at least ${PASSWORD_MIN} characters for the temporary password.` })
  @MaxLength(PASSWORD_MAX)
  temporaryPassword: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(ROLES)
  role?: Role;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(PASSWORD_MIN, { message: `Use at least ${PASSWORD_MIN} characters for the temporary password.` })
  @MaxLength(PASSWORD_MAX)
  temporaryPassword: string;
}
