import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../src/database/prisma.js";
import { hashPassword } from "../src/utils/password.js";

async function bootstrapTestAdmin() {
  try {
    const username = process.env.TEST_ADMIN_USERNAME?.trim().toLowerCase();

    const password = process.env.TEST_ADMIN_PASSWORD;

    if (!username || !password) {
      throw new Error(
        "TEST_ADMIN_USERNAME and TEST_ADMIN_PASSWORD must be configured.",
      );
    }

    if (
      password.length < 8 ||
      password.length > 128 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      throw new Error(
        "TEST_ADMIN_PASSWORD must be 8–128 characters and contain uppercase, lowercase, number, and special character.",
      );
    }

    const existingUser = await prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });

    if (existingUser) {
      throw new Error(
        `The username "${username}" already exists. No account was changed.`,
      );
    }

    const recoveryCode = randomBytes(32).toString("base64url");

    const adminRecoveryCodeHash = createHash("sha256")
      .update(recoveryCode)
      .digest("hex");

    const passwordHash = await hashPassword(password);

    await prisma.user.create({
      data: {
        username,
        passwordHash,
        role: "ADMIN",
        mustChangePassword: true,
        isActive: true,
        adminRecoveryCodeHash,
      },
    });

    console.log("\nSecond Admin account created successfully.");
    console.log("---------------------------------------------");
    console.log(`Username: ${username}`);
    console.log(`Temporary password: ${password}`);
    console.log(`Recovery code: ${recoveryCode}`);
    console.log("---------------------------------------------");
    console.log(
      "Save the recovery code securely. It will not be displayed again.",
    );
    console.log("The Admin must change the temporary password at first login.");
  } catch (error) {
    console.error("Test Admin bootstrap failed:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

bootstrapTestAdmin();
