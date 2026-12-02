import { Router } from "express";

import {
  authenticate,
  requirePasswordChangeComplete,
} from "../../middleware/auth.middleware.js";

import {
  listNotificationsController,
  getUnreadNotificationCountController,
  getNotificationByIdController,
  markNotificationAsReadController,
  markAllNotificationsAsReadController,
} from "./notification.controller.js";

const router = Router();

// Both Admin and Employee users can access their own notifications.
router.use(authenticate, requirePasswordChangeComplete);

router.get("/", listNotificationsController);

router.get("/unread-count", getUnreadNotificationCountController);

// Register this before /:id to avoid route ambiguity.
router.patch("/read-all", markAllNotificationsAsReadController);

router.get("/:id", getNotificationByIdController);

router.patch("/:id/read", markNotificationAsReadController);

export default router;
