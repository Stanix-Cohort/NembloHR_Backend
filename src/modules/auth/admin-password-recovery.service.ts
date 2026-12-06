import { createHash, timingSafeEqual } from "node:crypto";

import { prisma } from "../../database/prisma.js";
import { hashPassword } from "../../utils/password.js";
import { acquireUserSessionLock } from "./session-lock.js";
import { ADMIN_RECOVERY_DISABLED_USER_IDS } from "./admin-recovery-policy.js";

/**
 * Recovers an Admin account using its one-time recovery code.
 *
 * The recovery code is consumed in the same transaction as the
 * password update, preventing successful reuse.
 */
export async function recoverAdminPassword(
  username: string,
  recoveryCode: string,
  newPassword: string,
): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      // Find the account first so we can acquire its user-level lock.
      const existingUser = await tx.user.findUnique({
        where: { username },
        select: { id: true },
      });

      // Return the same result for unknown accounts and invalid codes.
      if (!existingUser) {
        return false;
      }

      // Serialise recovery with other authentication operations.
      await acquireUserSessionLock(tx, existingUser.id);

      // Re-read the account after acquiring the lock.
      const user = await tx.user.findUnique({
        where: { id: existingUser.id },
        select: {
          id: true,
          role: true,
          isActive: true,
          adminRecoveryCodeHash: true,
        },
      });

      if (
        !user ||
        user.role !== "ADMIN" ||
        !user.isActive ||
        ADMIN_RECOVERY_DISABLED_USER_IDS.has(user.id) ||
        !user.adminRecoveryCodeHash
      ) {
        return false;
      }

      // Hash the submitted recovery code for comparison.
      const submittedCodeHash = createHash("sha256")
        .update(recoveryCode)
        .digest("hex");

      const storedHash = Buffer.from(user.adminRecoveryCodeHash, "hex");
      const submittedHash = Buffer.from(submittedCodeHash, "hex");

      // Compare fixed-length hashes in constant time.
      if (
        storedHash.length !== submittedHash.length ||
        !timingSafeEqual(storedHash, submittedHash)
      ) {
        return false;
      }

      // Hash the new password using the existing Argon2id utility.
      const passwordHash = await hashPassword(newPassword);

      // Update the password and consume the recovery code.
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          adminRecoveryCodeHash: null,
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });

      // Revoke every active refresh session.
      await tx.refreshSession.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      return true;
    },
    {
      maxWait: 10_000,
      timeout: 20_000,
    },
  );
}
