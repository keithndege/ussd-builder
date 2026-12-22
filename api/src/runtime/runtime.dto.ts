import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

/** The form fields Africa's Talking posts for every USSD request. Others are ignored. */
export class UssdCallbackDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sessionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;
}

export class SetServiceCodeDto {
  @IsString()
  @Matches(/^\*[0-9*]{1,30}#$/, { message: 'A USSD code looks like *384*123#' })
  serviceCode: string;

  @IsUUID()
  flowId: string;

  /** The Live flow's name, typed to confirm, like promote and roll back. */
  @IsString()
  confirmName: string;
}

export class RemoveServiceCodeDto {
  @IsString()
  @Matches(/^\*[0-9*]{1,30}#$/, { message: 'A USSD code looks like *384*123#' })
  serviceCode: string;
}
