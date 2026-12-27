import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import { IsOptional, IsString, MinLength } from 'class-validator';
import { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE_NAME } from './auth.service';
import { Public } from './public.decorator';

class SetupDto {
  @IsString()
  @MinLength(3)
  username: string;

  @IsString()
  @MinLength(6)
  password: string;
}

class LoginDto {
  @IsString()
  username: string;

  @IsString()
  password: string;

  @IsOptional()
  @IsString()
  label?: string;
}

class ChangePasswordDto {
  @IsString()
  currentPassword: string;

  @IsString()
  @MinLength(6)
  newPassword: string;
}

class ResetPasswordDto {
  @IsString()
  username: string;

  @IsString()
  recoveryKey: string;

  @IsString()
  @MinLength(6)
  newPassword: string;
}

function shouldUseSecureCookie(req: Request): boolean {
  const setting = (process.env.COOKIE_SECURE || 'auto').toLowerCase();
  if (setting === 'true') return true;
  if (setting === 'false') return false;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.includes('https')) return true;
  return req.secure;
}

function setSessionCookie(req: Request, res: Response, token: string) {
  // 400 days is the maximum browser cookie lifetime; sessions in DB never expire until revoked.
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req),
    maxAge: 1000 * 60 * 60 * 24 * 400,
    path: '/',
  });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get('status')
  async status(@Req() req: Request) {
    const setupDone = await this.authService.isSetupDone();
    const token =
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null) || req.cookies?.[SESSION_COOKIE_NAME];

    if (!token) {
      return { setupDone, loggedIn: false, user: null };
    }
    const session = await this.authService.validateSession(token);
    return {
      setupDone,
      loggedIn: Boolean(session),
      user: session ? session.user : null,
    };
  }

  @Public()
  @Post('setup')
  async setup(
    @Body() dto: SetupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.setupOwner(dto.username, dto.password);
    setSessionCookie(req, res, result.token);
    return result;
  }

  @Public()
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto.username, dto.password, dto.label);
    setSessionCookie(req, res, result.token);
    return result;
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = (req as Request & { sessionToken?: string }).sessionToken;
    await this.authService.logout(token);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { message: 'Logged out.' };
  }

  @Post('change-password')
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = (req as Request & { user: { id: number } }).user;
    const result = await this.authService.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
    );
    setSessionCookie(req, res, result.token);
    return result;
  }

  @Public()
  @Post('reset-password')
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.resetPasswordWithRecoveryKey(
      dto.username,
      dto.recoveryKey,
      dto.newPassword,
    );
    setSessionCookie(req, res, result.token);
    return result;
  }
}
