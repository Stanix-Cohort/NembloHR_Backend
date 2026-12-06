import "dotenv/config";

import { prisma } from "../src/database/prisma.js";
import { hashPassword } from "../src/utils/password.js";
import { acquireUserSessionLock } from "../src/modules/auth/session-lock.js";

const TARGETS = [
  {
    id: "cmwbuo9pt0000uktnzbndqn77",
    oldUsername: "admin",
    usernameEnv: "INITIAL_ADMIN_USERNAME",
    passwordEnv: "INITIAL_ADMIN_PASSWORD",
    label: "Original Admin",
  },
  {
    id: "cmx6es6xm00004stn0vggip7q",
    oldUsername: "uzoworkadmin",
    usernameEnv: "TEST_ADMIN_USERNAME",
    passwordEnv: "TEST_ADMIN_PASSWORD",
    label: "Test Admin",
  },
] as const;

type PreparedAccount = {
  id: string;
  oldUsername: string;
  newUsername: string;
  passwordHash: string;
  label: string;
};

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Required environment variable ${name} is missing.`);
  }

  return value;
}

function validateUsername(username: string, label: string): string {
  const normalized = username.trim().toLowerCase();

  if (normalized.length < 1 || normalized.length > 100) {
    throw new Error(`${label}: username must contain 1–100 characters.`);
  }

  return normalized;
}

function validatePassword(password: string, label: string): void {
  if (
    password.length < 8 ||
    password.length > 128 ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new Error(
      `${label}: password does not satisfy the existing password policy.`,
    );
  }
}

function verifyDatabaseTarget(): {
  databaseName: string;
  schemaName: string;
} {
  const poolUrl = requiredEnv("DATABASE_POOL_URL");
  const expectedHost = requiredEnv("EXPECTED_PRODUCTION_DB_HOST").toLowerCase();
  const expectedDatabase = requiredEnv("EXPECTED_PRODUCTION_DB_NAME");

  let actualHost: string;

  try {
    actualHost = new URL(poolUrl).hostname.toLowerCase();
  } catch {
    throw new Error("DATABASE_POOL_URL is not a valid connection URL.");
  }

  if (!actualHost.endsWith(".neon.tech")) {
    throw new Error("The configured database host is not a Neon host.");
  }

  if (actualHost !== expectedHost) {
    throw new Error("Database host mismatch. Refusing to continue.");
  }

  return {
    databaseName: expectedDatabase,
    schemaName: "public",
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const productionConfirmed = process.argv.includes("--confirm-production");

  if (apply && !productionConfirmed) {
    throw new Error(
      "Applying changes requires both --apply and --confirm-production.",
    );
  }

  if (!apply && productionConfirmed) {
    throw new Error("Use --confirm-production only together with --apply.");
  }

  const expectedTarget = verifyDatabaseTarget();

  // Confirm the actual database identity through PostgreSQL.
    const databaseInfo = await prisma.$queryRaw<
      Array<{
        database_name: string;
        schema_name: string;
      }>
    >`
    SELECT
      current_database()::text AS database_name,
      current_schema()::text AS schema_name
  `;

  const actualDatabase = databaseInfo[0];

  if (
    !actualDatabase ||
    actualDatabase.database_name !== expectedTarget.databaseName ||
    actualDatabase.schema_name !== expectedTarget.schemaName
  ) {
    throw new Error("Database identity mismatch. Refusing to continue.");
  }

  console.log("\nDatabase identity verified.");
  console.log(`Database: ${actualDatabase.database_name}`);
  console.log(`Schema: ${actualDatabase.schema_name}`);

  // Prepare and validate both new credentials.
  const prepared: PreparedAccount[] = [];

  for (const target of TARGETS) {
    const newUsername = validateUsername(
      requiredEnv(target.usernameEnv),
      target.label,
    );

    const password = requiredEnv(target.passwordEnv);

    validatePassword(password, target.label);

    if (
      newUsername === target.oldUsername ||
      TARGETS.some((other) => other.oldUsername === newUsername)
    ) {
      throw new Error(
        `${target.label}: new username must differ from the existing Admin usernames.`,
      );
    }

    prepared.push({
      id: target.id,
      oldUsername: target.oldUsername,
      newUsername,
      passwordHash: "",
      label: target.label,
    });
  }

  if (prepared[0].newUsername === prepared[1].newUsername) {
    throw new Error("The two new Admin usernames must be different.");
  }

  if (process.env.INITIAL_ADMIN_PASSWORD === process.env.TEST_ADMIN_PASSWORD) {
    throw new Error("The two temporary passwords must be different.");
  }

  // Verify the exact existing accounts before hashing or writing.
  for (const account of prepared) {
    const user = await prisma.user.findUnique({
      where: { id: account.id },
      select: {
        id: true,
        username: true,
        role: true,
        isActive: true,
      },
    });

    if (
      !user ||
      user.username !== account.oldUsername ||
      user.role !== "ADMIN" ||
      !user.isActive
    ) {
      throw new Error(
        `${account.label}: existing account verification failed. Refusing to continue.`,
      );
    }

    const usernameOwner = await prisma.user.findUnique({
      where: { username: account.newUsername },
      select: { id: true },
    });

    if (usernameOwner && usernameOwner.id !== account.id) {
      throw new Error(
        `${account.label}: the proposed username is already in use.`,
      );
    }

    console.log(
      `${account.label}: verified existing account and proposed username.`,
    );
  }

  if (!apply) {
    console.log("\nDRY RUN PASSED.");
    console.log("No database records were changed.");
    console.log("Both existing Admin accounts passed validation.");
    console.log(
      "Run with the explicit apply flags only after reviewing this result.",
    );
    return;
  }

  // Hash passwords before opening the transaction.
  // Password values and hashes are never printed.
  for (let index = 0; index < prepared.length; index++) {
    const target = TARGETS[index];
    const password = requiredEnv(target.passwordEnv);

    prepared[index].passwordHash = await hashPassword(password);
  }

  const now = new Date();

  // One transaction: both accounts change together or neither changes.
  await prisma.$transaction(
    async (tx) => {
      // Acquire locks in deterministic order to avoid lock-order conflicts.
      const orderedIds = prepared.map((account) => account.id).sort();

      for (const userId of orderedIds) {
        await acquireUserSessionLock(tx, userId);
      }

      // Recheck account identity and username availability inside the transaction.
      for (const account of prepared) {
        const user = await tx.user.findUnique({
          where: { id: account.id },
          select: {
            id: true,
            username: true,
            role: true,
            isActive: true,
          },
        });

        if (
          !user ||
          user.username !== account.oldUsername ||
          user.role !== "ADMIN" ||
          !user.isActive
        ) {
          throw new Error(
            `${account.label}: account changed during preparation.`,
          );
        }

        const usernameOwner = await tx.user.findUnique({
          where: { username: account.newUsername },
          select: { id: true },
        });

        if (usernameOwner && usernameOwner.id !== account.id) {
          throw new Error(`${account.label}: username became unavailable.`);
        }
      }

      // Update both existing Admin records.
      for (const account of prepared) {
        const result = await tx.user.updateMany({
          where: {
            id: account.id,
            username: account.oldUsername,
            role: "ADMIN",
            isActive: true,
          },
          data: {
            username: account.newUsername,
            passwordHash: account.passwordHash,
            mustChangePassword: true,
            adminRecoveryCodeHash: null,
            failedLoginAttempts: 0,
            lockedUntil: null,
            lastLoginAt: null,
          },
        });

        if (result.count !== 1) {
          throw new Error(
            `${account.label}: account update failed. Transaction aborted.`,
          );
        }

        // Revoke active sessions without deleting historical session records.
        await tx.refreshSession.updateMany({
          where: {
            userId: account.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });
      }
    },
    {
      maxWait: 10_000,
      timeout: 20_000,
    },
  );

  console.log("\nADMIN CREDENTIAL REPLACEMENT COMPLETED.");
  console.log("Both existing Admin records were updated.");
  console.log("All active refresh sessions were revoked.");
  console.log("Both accounts now require a password change.");
  console.log("Previous recovery codes were invalidated.");
  console.log("Historical user records and IDs were preserved.");
}

main()
  .catch((error: unknown) => {
    console.error("\nOperation stopped.");

    if (error instanceof Error) {
      console.error("Error type:", error.name);
      console.error("Reason:", error.message);
    } else {
      console.error("An unknown error occurred.");
    }

    console.error(
      "No success should be assumed; inspect the database before retrying.",
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
