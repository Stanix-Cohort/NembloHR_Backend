import { prisma } from "../../database/prisma.js";
import type {
  NotificationType,
  Prisma,
} from "../../generated/prisma/client.js";

import type { ListNotificationsInput } from "./notification.validation.js";

/**
 * Creates a notification using the supplied Prisma client.
 *
 * Accepting a transaction client allows the caller to create
 * notifications atomically with the event that triggered them.
 */
type NotificationClient = Prisma.TransactionClient;

type CreateNotificationInput = {
  recipientId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata?: Prisma.InputJsonValue;
};

export async function createNotification(
  tx: NotificationClient,
  input: CreateNotificationInput,
) {
  return tx.notification.create({
    data: {
      recipientId: input.recipientId,
      type: input.type,
      title: input.title,
      message: input.message,
      ...(input.metadata !== undefined && {
        metadata: input.metadata,
      }),
    },
    select: {
      id: true,
      recipientId: true,
      type: true,
      title: true,
      message: true,
      metadata: true,
      readAt: true,
      createdAt: true,
    },
  });
}

/**
 * Lists notifications belonging only to the authenticated user.
 */
export async function listNotifications(
  recipientId: string,
  filters: ListNotificationsInput,
) {
  const { status, page, limit } = filters;

  const where: Prisma.NotificationWhereInput = {
    recipientId,
    ...(status === "read" && {
      readAt: { not: null },
    }),
    ...(status === "unread" && {
      readAt: null,
    }),
  };

  const skip = (page - 1) * limit;

  const [items, total, unreadCount] = await prisma.$transaction([
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take: limit,
      select: {
        id: true,
        type: true,
        title: true,
        message: true,
        metadata: true,
        readAt: true,
        createdAt: true,
      },
    }),

    prisma.notification.count({ where }),

    prisma.notification.count({
      where: {
        recipientId,
        readAt: null,
      },
    }),
  ]);

  return {
    items,
    unreadCount,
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

/**
 * Retrieves the unread notification count for one user.
 */
export async function getUnreadNotificationCount(recipientId: string) {
  return prisma.notification.count({
    where: {
      recipientId,
      readAt: null,
    },
  });
}

/**
 * Retrieves one notification belonging to the authenticated user.
 */
export async function getNotificationById(
  recipientId: string,
  notificationId: string,
) {
  return prisma.notification.findFirst({
    where: {
      id: notificationId,
      recipientId,
    },
    select: {
      id: true,
      type: true,
      title: true,
      message: true,
      metadata: true,
      readAt: true,
      createdAt: true,
    },
  });
}

/**
 * Marks one notification as read.
 *
 * Ownership is checked in the update condition.
 * Repeated requests are safe and do not overwrite readAt.
 */
export async function markNotificationAsRead(
  recipientId: string,
  notificationId: string,
) {
  const now = new Date();

  await prisma.notification.updateMany({
    where: {
      id: notificationId,
      recipientId,
      readAt: null,
    },
    data: {
      readAt: now,
    },
  });

  return getNotificationById(recipientId, notificationId);
}

/**
 * Marks all unread notifications belonging to one user as read.
 */
export async function markAllNotificationsAsRead(recipientId: string) {
  const result = await prisma.notification.updateMany({
    where: {
      recipientId,
      readAt: null,
    },
    data: {
      readAt: new Date(),
    },
  });

  return {
    updatedCount: result.count,
  };
}
