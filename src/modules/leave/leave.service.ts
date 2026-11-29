import { prisma } from "../../database/prisma.js";

import type {
  CreateLeaveTypeInput,
  UpdateLeaveTypeInput,
  UpdateLeaveTypeStatusInput,
  ListLeaveTypesInput,
} from "./leave.validation.js";

/**
 * Normalises leave type names for consistent duplicate detection.
 *
 * Example:
 * " Annual   Leave " -> "annual leave"
 */
function normaliseLeaveTypeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Shared fields returned for leave type operations.
 */
const leaveTypeSelect = {
  id: true,
  name: true,
  description: true,
  entitlementDays: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      leaveRequests: true,
    },
  },
} as const;

/**
 * Creates a leave type.
 *
 * The display name is preserved, while normalizedName
 * enforces case- and whitespace-insensitive uniqueness.
 */
export async function createLeaveType(input: CreateLeaveTypeInput) {
  const name = input.name.trim().replace(/\s+/g, " ");

  return prisma.leaveType.create({
    data: {
      name,
      normalizedName: normaliseLeaveTypeName(name),
      description: input.description?.trim() || null,
      entitlementDays: input.entitlementDays,
    },
    select: leaveTypeSelect,
  });
}

/**
 * Lists leave types for Admin configuration.
 *
 * Includes active and inactive types by default.
 */
export async function listLeaveTypes(filters: ListLeaveTypesInput) {
  const { search, status = "all" } = filters;

  return prisma.leaveType.findMany({
    where: {
      ...(status !== "all" && {
        isActive: status === "active",
      }),

      ...(search && {
        name: {
          contains: search,
          mode: "insensitive",
        },
      }),
    },

    orderBy: {
      name: "asc",
    },

    select: leaveTypeSelect,
  });
}

/**
 * Retrieves one leave type by ID.
 */
export async function getLeaveTypeById(id: string) {
  return prisma.leaveType.findUnique({
    where: { id },
    select: leaveTypeSelect,
  });
}

/**
 * Updates leave type information.
 *
 * Existing leave requests retain their historical relationship
 * with the leave type.
 */
export async function updateLeaveType(id: string, input: UpdateLeaveTypeInput) {
  const existingLeaveType = await prisma.leaveType.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existingLeaveType) {
    return null;
  }

  const name = input.name?.trim().replace(/\s+/g, " ");

  return prisma.leaveType.update({
    where: { id },

    data: {
      ...(name !== undefined && {
        name,
        normalizedName: normaliseLeaveTypeName(name),
      }),

      ...(input.description !== undefined && {
        description: input.description?.trim() || null,
      }),

      ...(input.entitlementDays !== undefined && {
        entitlementDays: input.entitlementDays,
      }),
    },

    select: leaveTypeSelect,
  });
}

/**
 * Activates or deactivates a leave type.
 *
 * Deactivation does not delete the leave type or
 * affect existing leave requests.
 */
export async function updateLeaveTypeStatus(
  id: string,
  input: UpdateLeaveTypeStatusInput,
) {
  const existingLeaveType = await prisma.leaveType.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existingLeaveType) {
    return null;
  }

  return prisma.leaveType.update({
    where: { id },

    data: {
      isActive: input.isActive,
    },

    select: leaveTypeSelect,
  });
}
