import { randomUUID } from "node:crypto";
import { prisma } from "../../database/prisma.js";
import { authConfig } from "../../config/auth.js";
import { acquireUserSessionLock } from "./session-lock.js";
import {
  TEST_ADMIN_USER_ID,
  TEST_EMPLOYEE_WORK_EMAIL,
} from "./admin-access-policy.js";

import { hashPassword, verifyPassword } from "../../utils/password.js";

import { generateAccessToken } from "../../utils/token.js";

import {
  generateRefreshToken,
  hashRefreshToken,
} from "../../utils/refresh-token.js";

import type { LoginInput, ChangePasswordInput } from "./auth.validation.js";

/**
 * Authenticates an existing Admin or Employee.
 *
 * Coordinates login operations with other authentication
 * operations using the shared user-level advisory lock.
 */
type LoginResult =
  | {
      kind: "authenticated";
      accessToken: string;
      refreshToken: string;
      user: {
        id: string;
        username: string;
        role: "ADMIN" | "EMPLOYEE";
        mustChangePassword: boolean;
      };
    }
  | {
      kind: "invalid";
    }
  | {
      kind: "locked";
      lockedUntil: Date;
    };

export async function login(input: LoginInput): Promise<LoginResult> {
  const username = input.username.trim().toLowerCase();

  const initialUser = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });

  if (!initialUser) {
    return { kind: "invalid" };
  }

  const sessionId = randomUUID();
  const refreshToken = generateRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);

  const expiresAt = new Date(
    Date.now() + authConfig.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
  );

  const authenticationResult = await prisma.$transaction(
    async (tx) => {
      await acquireUserSessionLock(tx, initialUser.id);

      const user = await tx.user.findUnique({
        where: { id: initialUser.id },
      });

      if (!user || !user.isActive || user.username !== username) {
        return { kind: "invalid" as const };
      }

      const now = new Date();

      // Reject attempts while the temporary lock is active.
      if (user.lockedUntil && user.lockedUntil > now) {
        return {
          kind: "locked" as const,
          lockedUntil: user.lockedUntil,
        };
      }

      // Start a fresh attempt cycle after an expired lock.
      // Also handles old accumulated counters from before lockout
      // was implemented.
      let failedAttempts = user.failedLoginAttempts;

      if (
        (user.lockedUntil && user.lockedUntil <= now) ||
        (!user.lockedUntil && failedAttempts >= 3)
      ) {
        failedAttempts = 0;

        await tx.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });
      }

      const passwordIsValid = await verifyPassword(
        input.password,
        user.passwordHash,
      );

      if (!passwordIsValid) {
        const nextFailedAttempts = failedAttempts + 1;

        if (nextFailedAttempts >= 3) {
          const lockedUntil = new Date(now.getTime() + 2 * 60 * 1000);

          await tx.user.update({
            where: { id: user.id },
            data: {
              failedLoginAttempts: nextFailedAttempts,
              lockedUntil,
            },
          });

          return {
            kind: "locked" as const,
            lockedUntil,
          };
        }

        await tx.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: nextFailedAttempts,
          },
        });

        return { kind: "invalid" as const };
      }

      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
      });

      await tx.refreshSession.create({
        data: {
          userId: user.id,
          sessionId,
          tokenHash,
          expiresAt,
        },
      });

      return {
        kind: "authenticated" as const,
        user: {
          id: user.id,
          username: user.username,
          role: user.role,
          mustChangePassword: user.mustChangePassword,
        },
      };
    },
    {
      maxWait: 10_000,
      timeout: 10_000,
    },
  );

  if (authenticationResult.kind !== "authenticated") {
    return authenticationResult;
  }

  const accessToken = await generateAccessToken({
    userId: authenticationResult.user.id,
    username: authenticationResult.user.username,
    role: authenticationResult.user.role,
    sessionId,
  });

  return {
    kind: "authenticated",
    accessToken,
    refreshToken,
    user: authenticationResult.user,
  };
}

// Possible outcomes of a password-change operation.
type ChangePasswordResult =
  | {
      success: true;
    }
  | {
      success: false;
      reason:
        | "USER_NOT_FOUND"
        | "INVALID_CURRENT_PASSWORD"
        | "ACCOUNT_UNAVAILABLE"
        | "PASSWORD_CHANGE_NOT_ALLOWED";
    };

/**
 * Changes the authenticated user's password.
 *
 * Security measures:
 * 1. Verifies the current password.
 * 2. Hashes the new password using Argon2id.
 * 3. Prevents concurrent password changes from overwriting one another.
 * 4. Clears the temporary-password requirement.
 * 5. Resets failed login attempts and account lockout.
 * 6. Revokes other active refresh sessions.
 * 7. Preserves the current valid refresh session when supplied.
 *
 * All database changes happen within one transaction.
 */

export async function changePassword(
  userId: string,
  input: ChangePasswordInput,
  currentRefreshToken?: string,
): Promise<ChangePasswordResult> {
  // The designated Test Admin cannot change their own password.
  if (userId === TEST_ADMIN_USER_ID) {
    return {
      success: false,
      reason: "PASSWORD_CHANGE_NOT_ALLOWED",
    };
  }
  // Retrieve the authenticated user's current account information.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      passwordHash: true,
      isActive: true,
    },
  });

  if (!user) {
    return {
      success: false,
      reason: "USER_NOT_FOUND",
    };
  }

  if (!user.isActive) {
    return {
      success: false,
      reason: "ACCOUNT_UNAVAILABLE",
    };
  }

  // Verify the supplied current password.
  const currentPasswordIsValid = await verifyPassword(
    input.currentPassword,
    user.passwordHash,
  );

  if (!currentPasswordIsValid) {
    return {
      success: false,
      reason: "INVALID_CURRENT_PASSWORD",
    };
  }

  // Hash the new password before saving it.
  const newPasswordHash = await hashPassword(input.newPassword);

  // Hash the current refresh token if supplied.
  const currentTokenHash = currentRefreshToken
    ? hashRefreshToken(currentRefreshToken)
    : null;

  return prisma.$transaction(
    async (tx): Promise<ChangePasswordResult> => {
      // Coordinate password changes with other authentication operations.
      await acquireUserSessionLock(tx, userId);

      // Re-check the account state after acquiring the session lock.
      const currentUser = await tx.user.findUnique({
        where: { id: userId },
        select: {
          mustChangePassword: true,
          employee: {
            select: {
              workEmail: true,
            },
          },
        },
      });

      // The designated Test Employee may complete a compulsory
      // first-login password change, but cannot change it afterwards.
      if (
        currentUser?.employee?.workEmail.trim().toLowerCase() ===
          TEST_EMPLOYEE_WORK_EMAIL.toLowerCase() &&
        !currentUser.mustChangePassword
      ) {
        return {
          success: false,
          reason: "PASSWORD_CHANGE_NOT_ALLOWED",
        };
      }

      const now = new Date();

      // Update only if the account is still active and its password
      // has not changed since the initial verification.
      const updateResult = await tx.user.updateMany({
        where: {
          id: userId,
          isActive: true,
          passwordHash: user.passwordHash,
        },
        data: {
          passwordHash: newPasswordHash,
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });

      // Protect against account deactivation or concurrent password changes.
      if (updateResult.count !== 1) {
        return {
          success: false,
          reason: "ACCOUNT_UNAVAILABLE",
        };
      }

      // Find the current valid refresh session, if one was supplied.
      const currentSession = currentTokenHash
        ? await tx.refreshSession.findFirst({
            where: {
              userId,
              tokenHash: currentTokenHash,
              revokedAt: null,
              expiresAt: {
                gt: now,
              },
            },
            select: {
              sessionId: true,
            },
          })
        : null;

      // Revoke every other active session.
      // If no valid current session exists, revoke all sessions.
      await tx.refreshSession.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(currentSession
            ? {
                sessionId: {
                  not: currentSession.sessionId,
                },
              }
            : {}),
        },
        data: {
          revokedAt: now,
        },
      });

      return {
        success: true,
      };
    },
    {
      maxWait: 10_000,
      timeout: 10_000,
    },
  );
}
