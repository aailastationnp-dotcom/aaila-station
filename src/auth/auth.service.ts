import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export const SESSION_COOKIE_NAME = 'aaila_session';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private generateRecoveryKey(): string {
    // Human-readable 24-char recovery key grouped like XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
    const raw = crypto.randomBytes(12).toString('hex').toUpperCase();
    return raw.match(/.{1,4}/g)!.join('-');
  }

  async isSetupDone(): Promise<boolean> {
    const count = await this.prisma.user.count();
    return count > 0;
  }

  async setupOwner(username: string, password: string) {
    const existing = await this.prisma.user.count();
    if (existing > 0) {
      throw new ConflictException('Owner account is already set up. Please log in instead.');
    }

    const cleanUsername = username.trim().toLowerCase();
    if (cleanUsername.length < 3) {
      throw new BadRequestException('Username must be at least 3 characters.');
    }
    if (password.length < 6) {
      throw new BadRequestException('Password must be at least 6 characters.');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const recoveryKey = this.generateRecoveryKey();
    const recoveryKeyHash = await bcrypt.hash(recoveryKey, 12);

    const user = await this.prisma.user.create({
      data: {
        username: cleanUsername,
        passwordHash,
        recoveryKeyHash,
      },
    });

    const token = await this.createSession(user.id, 'First setup');
    return {
      user: { id: user.id, username: user.username },
      token,
      recoveryKey,
    };
  }

  async login(username: string, password: string, label = '') {
    const cleanUsername = username.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { username: cleanUsername },
    });
    if (!user) {
      throw new UnauthorizedException('Wrong username or password.');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Wrong username or password.');
    }

    const token = await this.createSession(user.id, label.slice(0, 80));
    return {
      user: { id: user.id, username: user.username },
      token,
    };
  }

  async createSession(userId: number, label = ''): Promise<string> {
    const token = crypto.randomBytes(32).toString('base64url');
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: this.hashToken(token),
        label,
      },
    });
    return token;
  }

  async validateSession(token: string) {
    const tokenHash = this.hashToken(token);
    return this.prisma.session.findFirst({
      where: {
        tokenHash,
        revokedAt: null,
      },
      include: {
        user: {
          select: { id: true, username: true },
        },
      },
    });
  }

  async logout(token?: string) {
    if (!token) return;
    await this.prisma.session.updateMany({
      where: { tokenHash: this.hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(userId: number, currentPassword: string, newPassword: string) {
    if (newPassword.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters.');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Current password is wrong.');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const newRecoveryKey = this.generateRecoveryKey();
    const recoveryKeyHash = await bcrypt.hash(newRecoveryKey, 12);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash, recoveryKeyHash },
      }),
      // Changing password signs out all old devices so sessions stay safe.
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    const token = await this.createSession(userId, 'After password change');
    return {
      message: 'Password changed. Save your new recovery key safely.',
      token,
      recoveryKey: newRecoveryKey,
    };
  }

  async resetPasswordWithRecoveryKey(
    username: string,
    recoveryKey: string,
    newPassword: string,
  ) {
    if (newPassword.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters.');
    }
    const cleanUsername = username.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { username: cleanUsername },
    });
    if (!user) {
      throw new UnauthorizedException('Invalid username or recovery key.');
    }

    const normalizedKey = recoveryKey.trim().toUpperCase();
    const ok = await bcrypt.compare(normalizedKey, user.recoveryKeyHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid username or recovery key.');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const newRecoveryKey = this.generateRecoveryKey();
    const recoveryKeyHash = await bcrypt.hash(newRecoveryKey, 12);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, recoveryKeyHash },
      }),
      this.prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    const token = await this.createSession(user.id, 'After recovery reset');
    return {
      message: 'Password reset! Save your new recovery key safely.',
      token,
      recoveryKey: newRecoveryKey,
    };
  }
}
