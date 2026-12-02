import { z } from "zod";

/**
 * Validates notification listing filters.
 *
 * Supports read status and pagination.
 */
export const listNotificationsSchema = z.object({
  status: z.enum(["all", "read", "unread"]).default("all"),

  page: z.coerce
    .number()
    .int("Page must be a whole number.")
    .min(1, "Page must be at least 1.")
    .default(1),

  limit: z.coerce
    .number()
    .int("Limit must be a whole number.")
    .min(1, "Limit must be at least 1.")
    .max(100, "Limit cannot exceed 100.")
    .default(10),
});

export type ListNotificationsInput = z.infer<typeof listNotificationsSchema>;

/**
 * Validates notification ID route parameters.
 */
export const notificationIdSchema = z.object({
  id: z.string().trim().min(1, "Notification ID is required."),
});
