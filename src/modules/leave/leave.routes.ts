import { Router } from "express";

import {
  createLeaveTypeController,
  listLeaveTypesController,
  getLeaveTypeController,
  updateLeaveTypeController,
  updateLeaveTypeStatusController,
  listLeaveRequestsController,
} from "./leave.controller.js";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../../middleware/auth.middleware.js";

import { authorize } from "../../middleware/authorize.middleware.js";

const router = Router();

// All leave management routes require an authenticated Admin.
router.use(authenticate, authorize("ADMIN"), requirePasswordChangeComplete);

// Admin leave request review.
router.get("/requests", listLeaveRequestsController);

// Leave type configuration.
router.post("/types", createLeaveTypeController);

router.get("/types", listLeaveTypesController);

router.get("/types/:id", getLeaveTypeController);

router.patch("/types/:id", updateLeaveTypeController);

router.patch("/types/:id/status", updateLeaveTypeStatusController);

export default router;
