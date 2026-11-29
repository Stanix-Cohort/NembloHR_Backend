import { prisma } from "../../database/prisma.js";

import type {
  CreateLeaveTypeInput,
  UpdateLeaveTypeInput,
  UpdateLeaveTypeStatusInput,
  ListLeaveTypesInput,
  ListLeaveRequestsInput,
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


/**
 * Lists leave requests for Admin review.
 *
 * Supports:
 * - Employee name and work email search.
 * - Status filtering.
 * - Leave type filtering.
 * - Leave-period date-range filtering.
 * - Pending-first sorting.
 * - Pagination.
 *
 * Pending requests are prioritised globally, not just
 * within the records returned by an individual page.
 */
export async function listLeaveRequests(
  filters: ListLeaveRequestsInput,
) {
  const {
    search,
    status = "all",
    leaveTypeId,
    startDate,
    endDate,
    page,
    limit,
  } = filters;

  // Build the shared filters.
  const where = {
    ...(leaveTypeId && {
      leaveTypeId,
    }),

    ...(startDate &&
      endDate && {
        // Include requests that overlap the selected leave period.
        startDate: {
          lte: new Date(`${endDate}T00:00:00.000Z`),
        },
        endDate: {
          gte: new Date(`${startDate}T00:00:00.000Z`),
        },
      }),

    ...(search && {
      employee: {
        OR: [
          {
            fullName: {
              contains: search,
              mode: "insensitive" as const,
            },
          },
          {
            workEmail: {
              contains: search,
              mode: "insensitive" as const,
            },
          },
        ],
      },
    }),
  };

  // Separate pending requests from decided requests so
  // pending requests always appear first across all pages.
  const pendingWhere =
    status === "all" || status === "pending"
      ? {
          ...where,
          status: "PENDING" as const,
        }
      : null;

  const decidedWhere =
    status === "all"
      ? {
          ...where,
          status: {
            in: ["APPROVED", "DECLINED"] as ("APPROVED" | "DECLINED")[],
          },
        }
      : status === "pending"
        ? null
        : {
            ...where,
            status: status.toUpperCase() as "APPROVED" | "DECLINED",
          };

  return prisma.$transaction(async (tx) => {
    const pendingCount = pendingWhere
      ? await tx.leaveRequest.count({
          where: pendingWhere,
        })
      : 0;

    const decidedCount = decidedWhere
      ? await tx.leaveRequest.count({
          where: decidedWhere,
        })
      : 0;

    const total = pendingCount + decidedCount;
    const skip = (page - 1) * limit;

    const select = {
      id: true,
      startDate: true,
      endDate: true,
      reason: true,
      status: true,
      adminComment: true,
      decidedAt: true,
      createdAt: true,
      updatedAt: true,

      employee: {
        select: {
          id: true,
          fullName: true,
          workEmail: true,
          jobTitle: true,

          department: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },

      leaveType: {
        select: {
          id: true,
          name: true,
        },
      },
    } as const;

    const orderBy = [{ createdAt: "desc" as const }, { id: "asc" as const }];

    const requests = [];

    let remaining = limit;

    // Fetch pending requests first.
    if (pendingWhere && skip < pendingCount && remaining > 0) {
      const pendingRequests = await tx.leaveRequest.findMany({
        where: pendingWhere,
        orderBy,
        skip,
        take: Math.min(remaining, pendingCount - skip),
        select,
      });

      requests.push(...pendingRequests);
      remaining -= pendingRequests.length;
    }

    // Fill the remaining page with decided requests.
    if (decidedWhere && remaining > 0) {
      const decidedSkip = Math.max(0, skip - pendingCount);

      const decidedRequests = await tx.leaveRequest.findMany({
        where: decidedWhere,
        orderBy,
        skip: decidedSkip,
        take: remaining,
        select,
      });

      requests.push(...decidedRequests);
    }

    return {
      items: requests,

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPreviousPage: page > 1,
      },
    };
  });
}
