import 'dotenv/config';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaClient } from '@prisma/client';

async function main() {
  const newPassword = process.argv[2];
  if (!newPassword || newPassword.length < 6) {
    console.error('Usage: npm run reset-password -- <new-password-min-6-chars>');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({ orderBy: { id: 'asc' } });
    if (!user) {
      console.error('No owner account exists yet. Open the app in your browser to complete first setup.');
      process.exit(1);
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const recoveryRaw = crypto.randomBytes(12).toString('hex').toUpperCase();
    const recoveryKey = recoveryRaw.match(/.{1,4}/g)!.join('-');
    const recoveryKeyHash = await bcrypt.hash(recoveryKey, 12);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, recoveryKeyHash },
      }),
      prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    console.log(`Password reset for user "${user.username}". All old sessions were signed out.`);
    console.log(`New recovery key (write this down safely): ${recoveryKey}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
