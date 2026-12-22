import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { AdminOnly, CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.entities.js';
import { RemoveServiceCodeDto, SetServiceCodeDto, UssdCallbackDto } from './runtime.dto.js';
import { RuntimeService } from './runtime.service.js';

@Controller()
export class RuntimeController {
  constructor(private readonly runtime: RuntimeService) {}

  /**
   * The address Africa's Talking calls: POST /api/ussd/callback/<USSD_CALLBACK_SECRET>
   * with form fields sessionId, phoneNumber, serviceCode and text. It answers in plain text,
   * starting with CON (wait for an answer) or END (close the session).
   * A wrong or missing secret gets 404, as if the address did not exist.
   */
  @Public() // Africa's Talking cannot sign in; the secret in the address protects this route.
  @Post('ussd/callback/:secret')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async callback(@Param('secret') secret: string, @Body() body: UssdCallbackDto): Promise<string> {
    if (!this.runtime.secretMatches(secret)) throw new NotFoundException();
    return this.runtime.handle(body);
  }

  @Get('live/service-codes')
  listCodes() {
    return this.runtime.listCodes();
  }

  @AdminOnly()
  @Put('live/service-codes')
  setCode(@Body() dto: SetServiceCodeDto, @CurrentUser() user: AuthUser) {
    return this.runtime.setCode(dto.serviceCode, dto.flowId, dto.confirmName, user.email);
  }

  @AdminOnly()
  @Post('live/service-codes/remove')
  @HttpCode(200)
  removeCode(@Body() dto: RemoveServiceCodeDto) {
    return this.runtime.removeCode(dto.serviceCode);
  }

  /** How fast the runtime has been answering. No personal data. */
  @Get('runtime/stats')
  stats() {
    return this.runtime.stats();
  }
}
