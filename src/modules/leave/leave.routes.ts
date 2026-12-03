import { Router } from "express";

import {
  createLeaveTypeController,
  listLeaveTypesController,
  getLeaveTypeController,
  updateLeaveTypeController,
  updateLeaveTypeStatusController,
  listLeaveRequestsController,
  createEmployeeLeaveRequestController,
  decideLeaveRequestController,
  listAvailableLeaveTypesController,
  listEmployeeLeaveRequestsController,
  getEmployeeLeaveRequestByIdController,
  getEmployeeLeaveSummaryController,
  listLeaveBalancesController,
  cancelEmployeeLeaveRequestController,
} from "./leave.controller.js";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../../middleware/auth.middleware.js";

import { authorize } from "../../middleware/authorize.middleware.js";

const router = Router();

// All leave management routes require authentication
// and completion of the mandatory password change.
router.use(authenticate, requirePasswordChangeComplete);

// Employee available leave types.
router.get(
  "/available-types",
  authorize("EMPLOYEE"),
  listAvailableLeaveTypesController,
);

// Employee leave request history.
router.get("/my", authorize("EMPLOYEE"), listEmployeeLeaveRequestsController);

// Employee leave summary and balance.
router.get(
  "/my/summary",
  authorize("EMPLOYEE"),
  getEmployeeLeaveSummaryController,
);

// Employee individual leave request details.
router.get(
  "/my/:id",
  authorize("EMPLOYEE"),
  getEmployeeLeaveRequestByIdController,
);

// Employee leave request cancellation.
router.patch(
  "/my/:id/cancel",
  authorize("EMPLOYEE"),
  cancelEmployeeLeaveRequestController,
);

// Employee leave request submission.
router.post("/my", authorize("EMPLOYEE"), createEmployeeLeaveRequestController);

// Admin leave request review.
router.get("/requests", authorize("ADMIN"), listLeaveRequestsController);

// Admin annual leave balances for all employees.
router.get("/balances", authorize("ADMIN"), listLeaveBalancesController);

// Admin leave type configuration.
router.post("/types", authorize("ADMIN"), createLeaveTypeController);

router.get("/types", authorize("ADMIN"), listLeaveTypesController);

router.get("/types/:id", authorize("ADMIN"), getLeaveTypeController);

router.patch("/types/:id", authorize("ADMIN"), updateLeaveTypeController);

router.patch(
  "/types/:id/status",
  authorize("ADMIN"),
  updateLeaveTypeStatusController,
);

// Admin approves or declines an employee leave request.
router.patch(
  "/requests/:id/decision",
  authorize("ADMIN"),
  decideLeaveRequestController,
);

export default router;
