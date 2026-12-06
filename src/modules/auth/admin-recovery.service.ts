import { createHash, randomBytes } from "node:crypto";

import { prisma } from "../../database/prisma.js";
import { verifyPassword } from "../../utils/password.js";
import { acquireUserSessionLock } from "./session-lock.js";
import { ADMIN_RECOVERY_DISABLED_USER_IDS } from "./admin-recovery-policy.js";

/**
 * Generates a high-entropy, one-time Admin recovery code.
 *
 * The plaintext code is returned once. Only its SHA-256 hash
 * is persisted in the database.
 */
function generateAdminRecoveryCode(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Creates or rotates the authenticated Admin's recovery code.
 *
 * The current password must be verified before a new code is stored.
 * The previous code, if any, is replaced.
 */
export async function generateAdminRecoveryCodeForUser(
  userId: string,
  currentPassword: string,
) {
  // Generate the code and hash before opening the transaction.
  const recoveryCode = generateAdminRecoveryCode();

  const recoveryCodeHash = createHash("sha256")
    .update(recoveryCode)
    .digest("hex");

  return prisma.$transaction(
    async (tx) => {
      // Serialise this operation with other authentication changes.
      await acquireUserSessionLock(tx, userId);

      // Re-read the account after acquiring the lock.
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          role: true,
          isActive: true,
          passwordHash: true,
          mustChangePassword: true,
        },
      });

      if (!user || user.role !== "ADMIN" || !user.isActive) {
        return {
          success: false as const,
          reason: "ADMIN_ACCOUNT_UNAVAILABLE" as const,
        };
      }

      if (ADMIN_RECOVERY_DISABLED_USER_IDS.has(user.id)) {
        return {
          success: false as const,
          reason: "ADMIN_ACCOUNT_UNAVAILABLE" as const,
        };
      }

      // Admins must complete their first-login password change first.
      if (user.mustChangePassword) {
        return {
          success: false as const,
          reason: "PASSWORD_CHANGE_REQUIRED" as const,
        };
      }

      const passwordIsValid = await verifyPassword(
        currentPassword,
        user.passwordHash,
      );

      if (!passwordIsValid) {
        return {
          success: false as const,
          reason: "INVALID_CURRENT_PASSWORD" as const,
        };
      }

      // Store only the hash. Never persist the plaintext recovery code.
      await tx.user.update({
        where: { id: user.id },
        data: {
          adminRecoveryCodeHash: recoveryCodeHash,
        },
      });

      return {
        success: true as const,
        recoveryCode,
      };
    },
    {
      maxWait: 10_000,
      timeout: 10_000,
    },
  );
}
