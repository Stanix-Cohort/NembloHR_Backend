import { prisma } from "../../database/prisma.js";
import { createNotification } from "../notification/notification.service.js";

import type {
  CreateLeaveTypeInput,
  UpdateLeaveTypeInput,
  UpdateLeaveTypeStatusInput,
  ListLeaveTypesInput,
  ListLeaveRequestsInput,
  CreateLeaveRequestInput,
  DecideLeaveRequestInput,
  ListLeaveBalancesInput,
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
 * Calculates chargeable leave days between two dates.
 *
 * Counts Monday to Friday inclusively.
 * Saturdays and Sundays are excluded.
 *
 * Dates are parsed using UTC to avoid timezone-related
 * inconsistencies.
 */
function calculateLeaveDays(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);

  let totalDays = 0;

  const current = new Date(start);

  while (current <= end) {
    const dayOfWeek = current.getUTCDay();

    // Sunday = 0, Saturday = 6.
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      totalDays++;
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return totalDays;
}

/**
 * Calculates approved leave days that fall within a calendar year.
 *
 * Requests crossing calendar years are clipped to the
 * selected year's boundaries before calculating working days.
 */
function calculateLeaveDaysForYear(
  startDate: Date,
  endDate: Date,
  year: number,
): number {
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year, 11, 31));

  const clippedStart = startDate > yearStart ? startDate : yearStart;
  const clippedEnd = endDate < yearEnd ? endDate : yearEnd;

  if (clippedStart > clippedEnd) {
    return 0;
  }

  return calculateLeaveDays(
    clippedStart.toISOString().slice(0, 10),
    clippedEnd.toISOString().slice(0, 10),
  );
}

export class LeaveRequestError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "LeaveRequestError";
  }
}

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
export async function listLeaveRequests(filters: ListLeaveRequestsInput) {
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
            in: ["APPROVED", "DECLINED", "CANCELLED"] as (
              | "APPROVED"
              | "DECLINED"
              | "CANCELLED"
            )[],
          },
        }
      : status === "pending"
        ? null
        : {
            ...where,
            status: status.toUpperCase() as
              | "APPROVED"
              | "DECLINED"
              | "CANCELLED",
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

/**
 * Creates a leave request for the authenticated employee.
 *
 * Employee identity is resolved from the authenticated user's ID.
 * Only active employees with active user accounts can submit requests.
 *
 * Overlapping PENDING and APPROVED requests are rejected.
 * Weekends are excluded from the leave duration.
 */
export async function createEmployeeLeaveRequest(
  userId: string,
  input: CreateLeaveRequestInput,
) {
  // Resolve the employee through the authenticated user.
  const employee = await prisma.employee.findUnique({
    where: {
      userId,
    },
    select: {
      id: true,
    },
  });

  if (!employee) {
    throw new LeaveRequestError("Employee profile not found.", 404);
  }

  const leaveDays = calculateLeaveDays(input.startDate, input.endDate);

  if (leaveDays === 0) {
    throw new LeaveRequestError(
      "The selected dates contain no chargeable working days.",
      400,
    );
  }

  return prisma.$transaction(async (tx) => {
    // Lock this employee's row to serialise simultaneous submissions.
    // This prevents concurrent requests from both passing the overlap check.
    await tx.$queryRaw`
      SELECT "id"
      FROM "employees"
      WHERE "id" = ${employee.id}
      FOR UPDATE
    `;

    // Recheck account and employment status inside the transaction.
    const currentEmployee = await tx.employee.findUnique({
      where: {
        id: employee.id,
      },
      select: {
        fullName: true,
        employmentStatus: true,
        user: {
          select: {
            isActive: true,
          },
        },
      },
    });

    if (
      !currentEmployee ||
      currentEmployee.employmentStatus !== "ACTIVE" ||
      !currentEmployee.user.isActive
    ) {
      throw new LeaveRequestError(
        "Your employee account is not active and cannot submit leave requests.",
        403,
      );
    }

    // Confirm that the requested leave type exists and is active.
    const leaveType = await tx.leaveType.findFirst({
      where: {
        id: input.leaveTypeId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
      },
    });

    if (!leaveType) {
      throw new LeaveRequestError(
        "The selected leave type does not exist or is inactive.",
        400,
      );
    }

    const startDate = new Date(`${input.startDate}T00:00:00.000Z`);

    const endDate = new Date(`${input.endDate}T00:00:00.000Z`);

    // Reject overlapping pending or approved requests.
    const overlappingRequest = await tx.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: {
          in: ["PENDING", "APPROVED"],
        },
        startDate: {
          lte: endDate,
        },
        endDate: {
          gte: startDate,
        },
      },
      select: {
        id: true,
      },
    });

    if (overlappingRequest) {
      throw new LeaveRequestError(
        "You already have a pending or approved leave request covering some or all of these dates.",
        409,
      );
    }

    const leaveRequest = await tx.leaveRequest.create({
      data: {
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        startDate,
        endDate,
        reason: input.reason,
      },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        reason: true,
        status: true,
        createdAt: true,
        leaveType: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    // Notify all active Admin users about the new leave request.
    const admins = await tx.user.findMany({
      where: {
        role: "ADMIN",
        isActive: true,
      },
      select: {
        id: true,
      },
    });

    await Promise.all(
      admins.map((admin) =>
        createNotification(tx, {
          recipientId: admin.id,
          type: "LEAVE_REQUEST_SUBMITTED",
          title: "New leave request",
          message: `${currentEmployee.fullName} submitted a ${leaveType.name} request.`,
          metadata: {
            leaveRequestId: leaveRequest.id,
            employeeId: employee.id,
            leaveTypeId: leaveType.id,
          },
        }),
      ),
    );

    return {
      ...leaveRequest,
      leaveDays,
    };
  });
}

/**
 * Approves or declines an employee leave request.
 *
 * Only PENDING requests can be decided.
 * The decision is atomic to prevent multiple Admins
 * from deciding the same request concurrently.
 */
export async function decideLeaveRequest(
  id: string,
  adminUserId: string,
  input: DecideLeaveRequestInput,
) {
  return prisma.$transaction(async (tx) => {
    // Atomically update only a request that is still pending.
    const updateResult = await tx.leaveRequest.updateMany({
      where: {
        id,
        status: "PENDING",
      },
      data: {
        status: input.status,
        adminComment: input.adminComment,
        decidedAt: new Date(),
        decidedById: adminUserId,
      },
    });

    // No row was updated: determine whether it is missing
    // or has already been decided.
    if (updateResult.count === 0) {
      const existingRequest = await tx.leaveRequest.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
        },
      });

      if (!existingRequest) {
        throw new LeaveRequestError("Leave request not found.", 404);
      }

      throw new LeaveRequestError(
        "This leave request has already been decided.",
        409,
      );
    }

    // Retrieve the updated request, including the employee's
    // authenticated User ID for notification delivery.
    const updatedRequest = await tx.leaveRequest.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        reason: true,
        status: true,
        adminComment: true,
        decidedAt: true,
        decidedById: true,
        createdAt: true,
        updatedAt: true,
        employee: {
          select: {
            id: true,
            userId: true,
            fullName: true,
            workEmail: true,
          },
        },
        leaveType: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    // Build the notification according to the Admin's decision.
    const isApproved = input.status === "APPROVED";

    const title = isApproved
      ? "Leave request approved"
      : "Leave request declined";

    const decisionMessage = isApproved
      ? `Your ${updatedRequest.leaveType.name} request has been approved.`
      : `Your ${updatedRequest.leaveType.name} request has been declined.`;

    const message = input.adminComment?.trim()
      ? `${decisionMessage} Admin comment: ${input.adminComment.trim()}`
      : decisionMessage;

    await createNotification(tx, {
      recipientId: updatedRequest.employee.userId,
      type: isApproved ? "LEAVE_REQUEST_APPROVED" : "LEAVE_REQUEST_DECLINED",
      title,
      message,
      metadata: {
        leaveRequestId: updatedRequest.id,
        leaveTypeId: updatedRequest.leaveType.id,
        status: updatedRequest.status,
        decidedAt: updatedRequest.decidedAt?.toISOString() ?? null,
      },
    });

    // Keep the public response shape unchanged.
    // The employee's internal User ID is only used for notification delivery.
    const { userId: _userId, ...employeeDetails } = updatedRequest.employee;

    return {
      ...updatedRequest,
      employee: employeeDetails,
    };
  });
}

/**
 * Cancels a pending leave request belonging to the
 * authenticated employee.
 *
 * Only PENDING requests can be cancelled.
 * The cancellation, audit log and Admin notifications
 * are committed atomically.
 */
export async function cancelEmployeeLeaveRequest(
  userId: string,
  requestId: string,
) {
  return prisma.$transaction(async (tx) => {
    // Resolve the employee through the authenticated user.
    const employee = await tx.employee.findUnique({
      where: { userId },
      select: {
        id: true,
        fullName: true,
        employmentStatus: true,
        user: {
          select: {
            isActive: true,
          },
        },
      },
    });

    if (!employee) {
      throw new LeaveRequestError("Employee profile not found.", 404);
    }

    if (employee.employmentStatus !== "ACTIVE" || !employee.user.isActive) {
      throw new LeaveRequestError(
        "Your employee account is not active and cannot cancel leave requests.",
        403,
      );
    }

    // Atomically cancel only this employee's pending request.
    const updateResult = await tx.leaveRequest.updateMany({
      where: {
        id: requestId,
        employeeId: employee.id,
        status: "PENDING",
      },
      data: {
        status: "CANCELLED",
      },
    });

    // Determine why no request was updated.
    if (updateResult.count === 0) {
      const existingRequest = await tx.leaveRequest.findFirst({
        where: {
          id: requestId,
          employeeId: employee.id,
        },
        select: {
          status: true,
        },
      });

      if (!existingRequest) {
        throw new LeaveRequestError("Leave request not found.", 404);
      }

      throw new LeaveRequestError(
        "Only pending leave requests can be cancelled.",
        409,
      );
    }

    // Retrieve the cancelled request for auditing and notifications.
    const cancelledRequest = await tx.leaveRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        reason: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        employeeId: true,
        leaveType: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const cancelledAt = new Date();

    // Record the cancellation in the audit log.
    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        action: "LEAVE_REQUEST_CANCELLED",
        entity: "LeaveRequest",
        entityId: cancelledRequest.id,
        metadata: {
          previousStatus: "PENDING",
          newStatus: "CANCELLED",
          employeeId: employee.id,
          leaveTypeId: cancelledRequest.leaveType.id,
          cancelledAt: cancelledAt.toISOString(),
        },
      },
    });

    // Find all active Admin accounts.
    const admins = await tx.user.findMany({
      where: {
        role: "ADMIN",
        isActive: true,
      },
      select: {
        id: true,
      },
    });

    // Notify all active Admins.
    await Promise.all(
      admins.map((admin) =>
        createNotification(tx, {
          recipientId: admin.id,
          type: "LEAVE_REQUEST_CANCELLED",
          title: "Leave request cancelled",
          message: `${employee.fullName} cancelled their ${cancelledRequest.leaveType.name} request.`,
          metadata: {
            leaveRequestId: cancelledRequest.id,
            employeeId: employee.id,
            leaveTypeId: cancelledRequest.leaveType.id,
            status: "CANCELLED",
          },
        }),
      ),
    );

    const leaveDays = calculateLeaveDays(
      cancelledRequest.startDate.toISOString().slice(0, 10),
      cancelledRequest.endDate.toISOString().slice(0, 10),
    );

    return {
      ...cancelledRequest,
      leaveDays,
      cancelledAt: cancelledAt.toISOString(),
    };
  });
}

/**
 * Lists active leave types available to employees.
 *
 * Inactive leave types are excluded so employees
 * cannot select them when submitting leave requests.
 */
export async function listAvailableLeaveTypes() {
  return prisma.leaveType.findMany({
    where: {
      isActive: true,
    },
    orderBy: {
      name: "asc",
    },
    select: {
      id: true,
      name: true,
      description: true,
      entitlementDays: true,
    },
  });
}

/**
 * Lists leave requests belonging to the authenticated employee.
 *
 * Employee identity is resolved through the authenticated user's ID.
 * Requests are returned newest first.
 *
 * GET /leave/my
 */
export async function listEmployeeLeaveRequests(userId: string) {
  const employee = await prisma.employee.findUnique({
    where: {
      userId,
    },
    select: {
      id: true,
    },
  });

  if (!employee) {
    throw new LeaveRequestError("Employee profile not found.", 404);
  }

  return prisma.leaveRequest.findMany({
    where: {
      employeeId: employee.id,
    },
    orderBy: [
      {
        createdAt: "desc",
      },
      {
        id: "asc",
      },
    ],
    select: {
      id: true,
      startDate: true,
      endDate: true,
      reason: true,
      status: true,
      adminComment: true,
      decidedAt: true,
      createdAt: true,
      leaveType: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });
}

/**
 * Retrieves an individual leave request belonging to
 * the authenticated employee.
 *
 * The employee ID is resolved from the authenticated user's ID.
 * Requests belonging to other employees are never exposed.
 *
 * GET /leave/my/:id
 */
export async function getEmployeeLeaveRequestById(
  userId: string,
  requestId: string,
) {
  const employee = await prisma.employee.findUnique({
    where: {
      userId,
    },
    select: {
      id: true,
    },
  });

  if (!employee) {
    throw new LeaveRequestError("Employee profile not found.", 404);
  }

  const leaveRequest = await prisma.leaveRequest.findFirst({
    where: {
      id: requestId,
      employeeId: employee.id,
    },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      reason: true,
      status: true,
      adminComment: true,
      decidedAt: true,
      createdAt: true,
      updatedAt: true,
      leaveType: {
        select: {
          id: true,
          name: true,
          entitlementDays: true,
        },
      },
    },
  });

  if (!leaveRequest) {
    throw new LeaveRequestError("Leave request not found.", 404);
  }

  const leaveDays = calculateLeaveDays(
    leaveRequest.startDate.toISOString().slice(0, 10),
    leaveRequest.endDate.toISOString().slice(0, 10),
  );

  return {
    ...leaveRequest,
    leaveDays,
  };
}

/**
 * Retrieves the authenticated employee's leave summary.
 *
 * Approved leave requests consume entitlement.
 * Pending, declined and cancelled requests do not consume entitlement.
 * Weekends are excluded from leave-day calculations.
 *
 * Entitlements are configured by Admin at LeaveType level.
 *
 * GET /leave/my/summary
 */
export async function getEmployeeLeaveSummary(userId: string) {
  const currentYear = new Date().getUTCFullYear();
  const yearStart = new Date(Date.UTC(currentYear, 0, 1));
  const yearEnd = new Date(Date.UTC(currentYear, 11, 31));

  const employee = await prisma.employee.findUnique({
    where: {
      userId,
    },
    select: {
      id: true,
    },
  });

  if (!employee) {
    throw new LeaveRequestError("Employee profile not found.", 404);
  }

  const [leaveTypes, latestRequest] = await Promise.all([
    prisma.leaveType.findMany({
      orderBy: {
        name: "asc",
      },
      select: {
        id: true,
        name: true,
        entitlementDays: true,
        isActive: true,
        leaveRequests: {
          where: {
            employeeId: employee.id,
            status: "APPROVED",
            startDate: {
              lte: yearEnd,
            },
            endDate: {
              gte: yearStart,
            },
          },
          select: {
            startDate: true,
            endDate: true,
          },
        },
      },
    }),

    prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
      },
      orderBy: [
        {
          createdAt: "desc",
        },
        {
          id: "asc",
        },
      ],
      select: {
        id: true,
        status: true,
        startDate: true,
        endDate: true,
        createdAt: true,
        decidedAt: true,
        leaveType: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    }),
  ]);

  const leaveBalances = leaveTypes.map((leaveType) => {
    const usedDays = leaveType.leaveRequests.reduce(
      (total, request) =>
        total +
        calculateLeaveDaysForYear(
          request.startDate,
          request.endDate,
          currentYear,
        ),
      0,
    );

    return {
      leaveTypeId: leaveType.id,
      leaveTypeName: leaveType.name,
      isActive: leaveType.isActive,
      entitlementDays: leaveType.entitlementDays,
      usedDays,
      remainingDays: leaveType.entitlementDays - usedDays,
    };
  });

  return {
    year: currentYear,
    leaveBalances,
    latestRequest,
  };
}

/**
 * Retrieves annual leave balances for all employees.
 *
 * Includes employees with no leave usage.
 * Only approved leave days within the selected calendar year
 * consume entitlement.
 * Requests crossing calendar years are clipped to the year.
 *
 * GET /leave/balances
 */
export async function listLeaveBalances(filters: ListLeaveBalancesInput) {
  const { year, search, page, limit } = filters;

  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year, 11, 31));

  const where = {
    ...(search && {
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
    }),
  };

  const skip = (page - 1) * limit;

  const [employees, total, leaveTypes] = await Promise.all([
    prisma.employee.findMany({
      where,
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip,
      take: limit,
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
        leaveRequests: {
          where: {
            status: "APPROVED",
            startDate: {
              lte: yearEnd,
            },
            endDate: {
              gte: yearStart,
            },
          },
          select: {
            leaveTypeId: true,
            startDate: true,
            endDate: true,
          },
        },
      },
    }),

    prisma.employee.count({ where }),

    prisma.leaveType.findMany({
      orderBy: {
        name: "asc",
      },
      select: {
        id: true,
        name: true,
        entitlementDays: true,
        isActive: true,
      },
    }),
  ]);

  const items = employees.map((employee) => {
    const leaveBalances = leaveTypes.map((leaveType) => {
      const usedDays = employee.leaveRequests
        .filter((request) => request.leaveTypeId === leaveType.id)
        .reduce(
          (totalDays, request) =>
            totalDays +
            calculateLeaveDaysForYear(request.startDate, request.endDate, year),
          0,
        );

      return {
        leaveTypeId: leaveType.id,
        leaveTypeName: leaveType.name,
        isActive: leaveType.isActive,
        entitlementDays: leaveType.entitlementDays,
        usedDays,
        remainingDays: leaveType.entitlementDays - usedDays,
      };
    });

    const { leaveRequests: _leaveRequests, ...employeeDetails } = employee;

    return {
      employee: employeeDetails,
      leaveBalances,
    };
  });

  return {
    year,
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1,
    },
  };
}
