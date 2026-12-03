import type { Request, Response } from "express";

import {
  createLeaveType,
  listLeaveTypes,
  getLeaveTypeById,
  updateLeaveType,
  updateLeaveTypeStatus,
  listLeaveRequests,
  createEmployeeLeaveRequest,
  LeaveRequestError,
  decideLeaveRequest,
  listAvailableLeaveTypes,
  listEmployeeLeaveRequests,
  getEmployeeLeaveRequestById,
  getEmployeeLeaveSummary,
  listLeaveBalances,
  cancelEmployeeLeaveRequest,
} from "./leave.service.js";

import {
  createLeaveTypeSchema,
  updateLeaveTypeSchema,
  leaveTypeIdSchema,
  listLeaveTypesSchema,
  updateLeaveTypeStatusSchema,
  listLeaveRequestsSchema,
  createLeaveRequestSchema,
  decideLeaveRequestSchema,
  leaveRequestIdSchema,
  listLeaveBalancesSchema,
} from "./leave.validation.js";

/**
 * Sends a consistent API response.
 */
function sendResponse(
  res: Response,
  statusCode: number,
  success: boolean,
  data: unknown = null,
  error: { message: string; details?: unknown } | null = null,
) {
  return res.status(statusCode).json({
    success,
    data,
    error,
    meta: {
      timestamp: new Date().toISOString(),
    },
  });
}

/**
 * Checks for Prisma unique constraint violations.
 */
function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * Creates a leave type.
 * POST /leave/types
 */
export async function createLeaveTypeController(req: Request, res: Response) {
  const validation = createLeaveTypeSchema.safeParse(req.body);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type information.",
      details: validation.error.issues,
    });
  }

  try {
    const leaveType = await createLeaveType(validation.data);

    return sendResponse(res, 201, true, leaveType);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return sendResponse(res, 409, false, null, {
        message: "A leave type with this name already exists.",
      });
    }

    console.error("Create leave type error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to create leave type.",
    });
  }
}

/**
 * Lists leave types.
 * GET /leave/types
 */
export async function listLeaveTypesController(req: Request, res: Response) {
  const validation = listLeaveTypesSchema.safeParse(req.query);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type filters.",
      details: validation.error.issues,
    });
  }

  try {
    const leaveTypes = await listLeaveTypes(validation.data);

    return sendResponse(res, 200, true, leaveTypes);
  } catch (error) {
    console.error("List leave types error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve leave types.",
    });
  }
}

/**
 * Retrieves one leave type.
 * GET /leave/types/:id
 */
export async function getLeaveTypeController(req: Request, res: Response) {
  const validation = leaveTypeIdSchema.safeParse(req.params);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type ID.",
      details: validation.error.issues,
    });
  }

  try {
    const leaveType = await getLeaveTypeById(validation.data.id);

    if (!leaveType) {
      return sendResponse(res, 404, false, null, {
        message: "Leave type not found.",
      });
    }

    return sendResponse(res, 200, true, leaveType);
  } catch (error) {
    console.error("Get leave type error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve leave type.",
    });
  }
}

/**
 * Updates leave type information.
 * PATCH /leave/types/:id
 */
export async function updateLeaveTypeController(req: Request, res: Response) {
  const idValidation = leaveTypeIdSchema.safeParse(req.params);

  if (!idValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type ID.",
      details: idValidation.error.issues,
    });
  }

  const bodyValidation = updateLeaveTypeSchema.safeParse(req.body);

  if (!bodyValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type information.",
      details: bodyValidation.error.issues,
    });
  }

  try {
    const leaveType = await updateLeaveType(
      idValidation.data.id,
      bodyValidation.data,
    );

    if (!leaveType) {
      return sendResponse(res, 404, false, null, {
        message: "Leave type not found.",
      });
    }

    return sendResponse(res, 200, true, leaveType);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return sendResponse(res, 409, false, null, {
        message: "A leave type with this name already exists.",
      });
    }

    console.error("Update leave type error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to update leave type.",
    });
  }
}

/**
 * Activates or deactivates a leave type.
 * PATCH /leave/types/:id/status
 */
export async function updateLeaveTypeStatusController(
  req: Request,
  res: Response,
) {
  const idValidation = leaveTypeIdSchema.safeParse(req.params);

  if (!idValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type ID.",
      details: idValidation.error.issues,
    });
  }

  const bodyValidation = updateLeaveTypeStatusSchema.safeParse(req.body);

  if (!bodyValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave type status.",
      details: bodyValidation.error.issues,
    });
  }

  try {
    const leaveType = await updateLeaveTypeStatus(
      idValidation.data.id,
      bodyValidation.data,
    );

    if (!leaveType) {
      return sendResponse(res, 404, false, null, {
        message: "Leave type not found.",
      });
    }

    return sendResponse(res, 200, true, leaveType);
  } catch (error) {
    console.error("Update leave type status error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to update leave type status.",
    });
  }
}

/**
 * Lists leave requests for Admin review.
 *
 * Supports employee search, status filtering, leave type,
 * leave-period date range and pagination.
 *
 * GET /leave/requests
 */
export async function listLeaveRequestsController(req: Request, res: Response) {
  const validation = listLeaveRequestsSchema.safeParse(req.query);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave request filters.",
      details: validation.error.issues,
    });
  }

  try {
    const result = await listLeaveRequests(validation.data);

    return sendResponse(res, 200, true, result);
  } catch (error) {
    console.error("List leave requests error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve leave requests.",
    });
  }
}

/**
 * Creates a leave request for the authenticated employee.
 *
 * Employee identity is obtained from req.user.
 * The client cannot specify another employee's ID.
 *
 * POST /leave/my
 */
export async function createEmployeeLeaveRequestController(
  req: Request,
  res: Response,
) {
  // Ensure the request is authenticated.
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to submit a leave request.",
    });
  }

  // Validate the submitted leave information.
  const validation = createLeaveRequestSchema.safeParse(req.body);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave request information.",
      details: validation.error.issues,
    });
  }

  try {
    const leaveRequest = await createEmployeeLeaveRequest(
      req.user.id,
      validation.data,
    );

    return sendResponse(res, 201, true, leaveRequest);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("Create employee leave request error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to submit leave request.",
    });
  }
}

/**
 * Cancels a pending leave request belonging to
 * the authenticated employee.
 *
 * Only the owner of a pending request can cancel it.
 *
 * PATCH /leave/my/:id/cancel
 */
export async function cancelEmployeeLeaveRequestController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to cancel a leave request.",
    });
  }

  const validation = leaveRequestIdSchema.safeParse(req.params);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave request ID.",
      details: validation.error.issues,
    });
  }

  try {
    const result = await cancelEmployeeLeaveRequest(
      req.user.id,
      validation.data.id,
    );

    return sendResponse(res, 200, true, result);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("Cancel employee leave request error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to cancel leave request.",
    });
  }
}

/**
 * Approves or declines an employee leave request.
 *
 * The Admin identity is obtained from the authenticated session.
 * Only pending requests can be decided.
 *
 * PATCH /leave/requests/:id/decision
 */
export async function decideLeaveRequestController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to decide a leave request.",
    });
  }

  const idValidation = leaveRequestIdSchema.safeParse(req.params);

  if (!idValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave request ID.",
      details: idValidation.error.issues,
    });
  }

  const bodyValidation = decideLeaveRequestSchema.safeParse(req.body);

  if (!bodyValidation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave decision information.",
      details: bodyValidation.error.issues,
    });
  }

  try {
    const result = await decideLeaveRequest(
      idValidation.data.id,
      req.user.id,
      bodyValidation.data,
    );

    return sendResponse(res, 200, true, result);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("Decide leave request error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to process the leave decision.",
    });
  }
}

/**
 * Lists active leave types available to employees.
 *
 * Only active leave types are returned for the
 * employee's leave request form.
 *
 * GET /leave/available-types
 */
export async function listAvailableLeaveTypesController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view available leave types.",
    });
  }

  try {
    const leaveTypes = await listAvailableLeaveTypes();

    return sendResponse(res, 200, true, leaveTypes);
  } catch (error) {
    console.error("List available leave types error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve available leave types.",
    });
  }
}

/**
 * Lists leave requests belonging to the authenticated employee.
 *
 * Employee identity is obtained from req.user.
 *
 * GET /leave/my
 */
export async function listEmployeeLeaveRequestsController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view your leave requests.",
    });
  }

  try {
    const leaveRequests = await listEmployeeLeaveRequests(req.user.id);

    return sendResponse(res, 200, true, leaveRequests);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("List employee leave requests error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve your leave requests.",
    });
  }
}

/**
 * Retrieves an individual leave request belonging to
 * the authenticated employee.
 *
 * GET /leave/my/:id
 */
export async function getEmployeeLeaveRequestByIdController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view leave request details.",
    });
  }

  const validation = leaveRequestIdSchema.safeParse(req.params);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave request ID.",
      details: validation.error.issues,
    });
  }

  try {
    const leaveRequest = await getEmployeeLeaveRequestById(
      req.user.id,
      validation.data.id,
    );

    return sendResponse(res, 200, true, leaveRequest);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("Get employee leave request error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve leave request details.",
    });
  }
}

/**
 * Retrieves the authenticated employee's leave summary
 * and available leave balances.
 *
 * GET /leave/my/summary
 */
export async function getEmployeeLeaveSummaryController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view your leave summary.",
    });
  }

  try {
    const summary = await getEmployeeLeaveSummary(req.user.id);

    return sendResponse(res, 200, true, summary);
  } catch (error) {
    if (error instanceof LeaveRequestError) {
      return sendResponse(res, error.statusCode, false, null, {
        message: error.message,
      });
    }

    console.error("Get employee leave summary error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve your leave summary.",
    });
  }
}

/**
 * Retrieves annual leave balances for all employees.
 *
 * Admin access only.
 *
 * GET /leave/balances
 */
export async function listLeaveBalancesController(req: Request, res: Response) {
  const validation = listLeaveBalancesSchema.safeParse(req.query);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid leave balance filters.",
      details: validation.error.issues,
    });
  }

  try {
    const result = await listLeaveBalances(validation.data);

    return sendResponse(res, 200, true, result);
  } catch (error) {
    console.error("List leave balances error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve employee leave balances.",
    });
  }
}
