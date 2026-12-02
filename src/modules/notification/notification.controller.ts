import type { Request, Response } from "express";

import {
  listNotifications,
  getUnreadNotificationCount,
  getNotificationById,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "./notification.service.js";

import {
  listNotificationsSchema,
  notificationIdSchema,
} from "./notification.validation.js";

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
 * GET /notifications
 *
 * Lists notifications for the authenticated user.
 */
export async function listNotificationsController(req: Request, res: Response) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view notifications.",
    });
  }

  const validation = listNotificationsSchema.safeParse(req.query);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid notification filters.",
      details: validation.error.issues,
    });
  }

  try {
    const result = await listNotifications(req.user.id, validation.data);

    return sendResponse(res, 200, true, result);
  } catch (error) {
    console.error("List notifications error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve notifications.",
    });
  }
}

/**
 * GET /notifications/unread-count
 *
 * Retrieves the unread count for the authenticated user.
 */
export async function getUnreadNotificationCountController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view notifications.",
    });
  }

  try {
    const unreadCount = await getUnreadNotificationCount(req.user.id);

    return sendResponse(res, 200, true, { unreadCount });
  } catch (error) {
    console.error("Get unread notification count error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve unread notification count.",
    });
  }
}

/**
 * GET /notifications/:id
 *
 * Retrieves one notification belonging to the authenticated user.
 */
export async function getNotificationByIdController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to view notifications.",
    });
  }

  const validation = notificationIdSchema.safeParse(req.params);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid notification ID.",
      details: validation.error.issues,
    });
  }

  try {
    const notification = await getNotificationById(
      req.user.id,
      validation.data.id,
    );

    if (!notification) {
      return sendResponse(res, 404, false, null, {
        message: "Notification not found.",
      });
    }

    return sendResponse(res, 200, true, notification);
  } catch (error) {
    console.error("Get notification error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to retrieve notification.",
    });
  }
}

/**
 * PATCH /notifications/:id/read
 *
 * Marks one notification as read.
 */
export async function markNotificationAsReadController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to update notifications.",
    });
  }

  const validation = notificationIdSchema.safeParse(req.params);

  if (!validation.success) {
    return sendResponse(res, 400, false, null, {
      message: "Invalid notification ID.",
      details: validation.error.issues,
    });
  }

  try {
    const notification = await markNotificationAsRead(
      req.user.id,
      validation.data.id,
    );

    if (!notification) {
      return sendResponse(res, 404, false, null, {
        message: "Notification not found.",
      });
    }

    return sendResponse(res, 200, true, notification);
  } catch (error) {
    console.error("Mark notification as read error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to update notification.",
    });
  }
}

/**
 * PATCH /notifications/read-all
 *
 * Marks all notifications belonging to the authenticated user as read.
 */
export async function markAllNotificationsAsReadController(
  req: Request,
  res: Response,
) {
  if (!req.user) {
    return sendResponse(res, 401, false, null, {
      message: "Authentication is required to update notifications.",
    });
  }

  try {
    const result = await markAllNotificationsAsRead(req.user.id);

    return sendResponse(res, 200, true, result);
  } catch (error) {
    console.error("Mark all notifications as read error:", error);

    return sendResponse(res, 500, false, null, {
      message: "Unable to mark notifications as read.",
    });
  }
}
