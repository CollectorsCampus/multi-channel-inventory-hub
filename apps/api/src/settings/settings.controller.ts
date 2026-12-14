import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireRole } from '../auth/decorators';
import { SyslogService } from '../sync/syslog.service';
import { EmailService } from '../sync/email.service';
import { SalesSummaryService } from '../sync/sales-summary.service';
import { SettingsService } from './settings.service';
import {
  UpdateEmailSettingsDto,
  UpdateOidcSettingsDto,
  UpdateSyslogSettingsDto,
} from './settings.dto';

/**
 * Instance settings an admin may change without a shell.
 *
 * Admin-only throughout, and that is the whole access story: these decide who
 * can sign in and with what role, so there is no read-only view for anyone
 * else. The deployment facts the settings screen already showed — the query
 * console, the channel count — stay where they are; this adds only the part
 * that was genuinely unreachable from a browser.
 */
@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly syslog: SyslogService,
    private readonly email: EmailService,
    private readonly summary: SalesSummaryService,
  ) {}

  @Get('email')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Email alerting configuration.',
    description:
      'SMTP settings for alert notifications. The password is never returned; `passwordSet` ' +
      'says only whether one is stored.',
  })
  emailSettings() {
    return this.email.view();
  }

  @Put('email')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Change email alerting configuration. Applies immediately — no restart.',
  })
  updateEmail(@Body() body: UpdateEmailSettingsDto) {
    return this.email.update(body);
  }

  @Post('email/test')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Send one test email with the saved settings and report what SMTP said.',
  })
  testEmail() {
    return this.email.test();
  }

  @Get('email/summary/preview')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Yesterday’s sales summary as it would be sent, without sending it.' })
  previewSummary() {
    return this.summary.preview();
  }

  @Post('email/summary/send')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Send yesterday’s sales summary now, whatever the schedule says.',
    description:
      'Uses the saved email settings and time zone. Does not mark the day as sent, so the ' +
      'scheduled one still goes out.',
  })
  sendSummary() {
    return this.summary.sendNow();
  }

  @Get('syslog')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Remote syslog configuration.',
    description:
      'Where alerts and sync activity are shipped as RFC 5424 messages. Container logs are a ' +
      'different stream — Docker’s own syslog logging driver covers those with no hub involvement.',
  })
  syslogSettings() {
    return this.syslog.view();
  }

  @Put('syslog')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Change remote syslog configuration. Applies immediately — no restart.',
  })
  updateSyslog(@Body() body: UpdateSyslogSettingsDto) {
    return this.syslog.update(body);
  }

  @Post('syslog/test')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Send one test message to the configured collector.',
    description:
      'TCP reports whether the collector accepted the connection. UDP is connectionless, so ' +
      '"sent" is all it can truthfully claim — check the collector for arrival.',
  })
  testSyslog() {
    return this.syslog.test();
  }

  @Get('oidc')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Single sign-on configuration, and which fields the environment owns.',
    description:
      'Each field carries `managedByEnv`. Where that is true the environment declared it, the ' +
      'value cannot be changed here, and the form disables the input — so what is editable is ' +
      'exactly what this endpoint controls. The client secret is never returned; ' +
      '`clientSecretSet` says only whether one is stored.',
  })
  oidc() {
    return this.settings.view();
  }

  @Post('oidc/test')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Fetch the issuer’s discovery document, without saving anything.',
    description:
      'Proves the issuer resolves, that its endpoints satisfy the origin-pinning rule, and ' +
      'what they are. It does **not** prove the client secret: discovery is unauthenticated, ' +
      'and only a real code exchange exercises the secret.',
  })
  test(@Body() body: UpdateOidcSettingsDto) {
    return this.settings.test(body);
  }

  @Put('oidc')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Change single sign-on configuration.',
    description:
      'Applies immediately — no restart. Switching SSO **on** first fetches the discovery ' +
      'document and refuses if it cannot be reached, which is what replaces the boot-time ' +
      'check that environment-only configuration used to get. Turning password login off is ' +
      'refused until an SSO user has actually signed in.',
  })
  update(@Body() body: UpdateOidcSettingsDto) {
    return this.settings.update(body);
  }
}
