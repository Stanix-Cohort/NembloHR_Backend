import { z } from "zod";

/**
 * Validates leave type creation requests.
 */
export const createLeaveTypeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Leave type name must contain at least 2 characters.")
    .max(100, "Leave type name must not exceed 100 characters."),

  description: z
    .string()
    .trim()
    .max(500, "Description must not exceed 500 characters.")
    .nullable()
    .optional(),

  entitlementDays: z
    .number()
    .int("Entitlement days must be a whole number.")
    .positive("Entitlement days must be greater than zero."),
});

export type CreateLeaveTypeInput = z.infer<typeof createLeaveTypeSchema>;

/**
 * Validates leave type update requests.
 */
export const updateLeaveTypeSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Leave type name must contain at least 2 characters.")
      .max(100, "Leave type name must not exceed 100 characters.")
      .optional(),

    description: z
      .string()
      .trim()
      .max(500, "Description must not exceed 500 characters.")
      .nullable()
      .optional(),

    entitlementDays: z
      .number()
      .int("Entitlement days must be a whole number.")
      .positive("Entitlement days must be greater than zero.")
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });

export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;

/**
 * Validates leave type ID route parameters.
 */
export const leaveTypeIdSchema = z.object({
  id: z.string().trim().min(1, "Leave type ID is required."),
});

/**
 * Validates leave type directory filters.
 */
export const listLeaveTypesSchema = z.object({
  search: z.string().trim().max(100).optional(),

  status: z.enum(["all", "active", "inactive"]).default("all"),
});

export type ListLeaveTypesInput = z.infer<typeof listLeaveTypesSchema>;

/**
 * Validates leave type activation status updates.
 */
export const updateLeaveTypeStatusSchema = z.object({
  isActive: z.boolean({
    error: "Leave type status must be a boolean.",
  }),
});

export type UpdateLeaveTypeStatusInput = z.infer<
  typeof updateLeaveTypeStatusSchema
>;

/**
 * Validates YYYY-MM-DD calendar dates.
 *
 * Regex alone is insufficient because it would accept
 * impossible dates such as 2026-02-31.
 */
function isValidCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));

  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Validates Admin Leave Request listing filters.
 *
 * Supports employee search, status, leave type,
 * leave-period date range and pagination.
 */
export const listLeaveRequestsSchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(100, "Search must not exceed 100 characters.")
      .optional(),

    status: z
      .enum(["all", "pending", "approved", "declined", "cancelled"])
      .default("all"),

    leaveTypeId: z
      .string()
      .trim()
      .min(1, "Leave type ID cannot be empty.")
      .optional(),

    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Start date must use YYYY-MM-DD format.")
      .refine(isValidCalendarDate, "Please provide a valid start date.")
      .optional(),

    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "End date must use YYYY-MM-DD format.")
      .refine(isValidCalendarDate, "Please provide a valid end date.")
      .optional(),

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
  })
  .superRefine((data, ctx) => {
    // Date filters must be supplied as a complete range.
    if (
      (data.startDate && !data.endDate) ||
      (!data.startDate && data.endDate)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Both startDate and endDate must be provided together.",
        path: [data.startDate ? "endDate" : "startDate"],
      });
    }

    if (data.startDate && data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: "custom",
        message: "End date cannot be before start date.",
        path: ["endDate"],
      });
    }
  });

export type ListLeaveRequestsInput = z.infer<typeof listLeaveRequestsSchema>;

/**
 * Validates Admin-wide annual leave balance filters.
 */
export const listLeaveBalancesSchema = z.object({
  year: z.coerce
    .number()
    .int("Year must be a whole number.")
    .min(2000, "Year must be 2000 or later.")
    .max(2100, "Year cannot be later than 2100.")
    .default(new Date().getUTCFullYear()),

  search: z
    .string()
    .trim()
    .max(100, "Search must not exceed 100 characters.")
    .optional(),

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

export type ListLeaveBalancesInput = z.infer<typeof listLeaveBalancesSchema>;

/**
 * Validates employee leave request submissions.
 *
 * Employee identity is deliberately excluded.
 * The backend derives it from the authenticated user.
 */
export const createLeaveRequestSchema = z
  .object({
    leaveTypeId: z.string().trim().min(1, "Leave type is required."),

    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Start date must use YYYY-MM-DD format.")
      .refine(isValidCalendarDate, "Please provide a valid start date."),

    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "End date must use YYYY-MM-DD format.")
      .refine(isValidCalendarDate, "Please provide a valid end date."),

    reason: z
      .string()
      .trim()
      .min(1, "Please provide a reason for your leave.")
      .max(1000, "Leave reason must not exceed 1000 characters."),
  })
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: "custom",
        message: "End date cannot be before start date.",
        path: ["endDate"],
      });
    }
  });

export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;

/**
 * Validates Admin decisions on employee leave requests.
 *
 * Only APPROVED and DECLINED are permitted.
 * Admin comments are optional.
 */
export const decideLeaveRequestSchema = z.object({
  status: z.enum(["APPROVED", "DECLINED"], {
    error: "Decision must be APPROVED or DECLINED.",
  }),

  adminComment: z
    .string()
    .trim()
    .max(1000, "Admin comment must not exceed 1000 characters.")
    .optional()
    .transform((value) => value || null),
});

export type DecideLeaveRequestInput = z.infer<typeof decideLeaveRequestSchema>;

/**
 * Validates leave request ID route parameters.
 */
export const leaveRequestIdSchema = z.object({
  id: z.string().trim().min(1, "Leave request ID is required."),
});
