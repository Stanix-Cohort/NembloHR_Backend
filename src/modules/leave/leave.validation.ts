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
