import { z } from "zod";

export const signupSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(2, "Enter your full name")
    .max(60, "Name is too long"),
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

export const loginSchema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

export const resetPasswordSchema = z.object({
  email: z.email("Enter a valid email address"),
});

export const newPasswordSchema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

export const submissionSchema = z.object({
  reviewer_name: z
    .string()
    .trim()
    .min(2, "Reviewer name is required")
    .max(60, "Name is too long"),
  reviewer_gmail: z
    .string()
    .trim()
    .max(100, "Email is too long")
    .refine(
      (value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      { message: "Enter a valid Gmail address" }
    ),
});

export const withdrawSchema = z.object({
  method: z.literal("bkash"),
  bkash_number: z
    .string()
    .regex(/^01[3-9]\d{8}$/, "Enter a valid bKash number (01XXXXXXXXX)"),
  amount: z.coerce
    .number({ error: "Enter an amount" })
    .positive("Enter an amount"),
});

export const generateReviewSchema = z.object({
  task_id: z.uuid("Invalid task"),
});

const optionalPositiveInt = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return null;
  return typeof value === "string" ? Number(value) : value;
}, z.number().int().positive().nullable());

const nonNegativeNumber = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return 0;
  return typeof value === "string" ? Number(value) : value;
}, z.number().min(0, "Must be 0 or greater"));

const optionalDateTime = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : value),
  z.string().nullable()
);

export function endAfterStart(data: { start_at?: string | null; end_at?: string | null }) {
  return !data.start_at || !data.end_at || new Date(data.end_at) > new Date(data.start_at);
}

const optionalTime = z.preprocess(
  (value) => (value === "" || value === null || value === undefined ? null : value),
  z.string().regex(/^\d{2}:\d{2}$/, "Pick a time (e.g. 14:00)").nullable()
);

export function dailyEndAfterStart(data: {
  start_time?: string | null;
  end_time?: string | null;
}) {
  return !data.start_time || !data.end_time || data.end_time > data.start_time;
}

// Parse an admin-entered numbered review list ("1. good app", "2) best app",
// "3 - nice") into clean review lines with the numbering stripped. Blank
// lines are dropped. A number only counts as numbering when followed by a
// delimiter (., ), -, —, :), so a review like "5 stars, loved it" is kept.
// Exact duplicates are removed: task_text_reviews has a (task_id, review)
// primary key, so repeated lines would otherwise break the sync.
export function parseTextReviews(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const reviews: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const review = line
      .replace(/^\s*\d+\s*[.)\-–—:]\s*/, "")
      .trim();
    if (review.length > 0 && !seen.has(review)) {
      seen.add(review);
      reviews.push(review);
    }
  }
  return reviews;
}

const taskFormObject = z.object({
  app_name: z.string().trim().min(1, "App name is required").max(80),
  app_link: z.url("Enter a valid store URL"),
  package_name: z.string().trim().min(1, "Package name is required"),
  platform: z.enum(["android", "ios"]),
  description: z.string().trim().max(500).optional().default(""),
  banner_url: z.string().trim().max(500).optional().default(""),
  reward: nonNegativeNumber,
  daily_limit: optionalPositiveInt,
  per_user_limit: optionalPositiveInt,
  generation_mode: z.enum(["prompt", "text"]).optional().default("prompt"),
  ai_prompt: z.string().trim().max(20000).optional().default(""),
  text_reviews: z.string().trim().max(300000).optional().default(""),
  fixed_user_mode: z.boolean().optional().default(false),
  fixed_users: z
    .array(
      z.object({
        user_id: z.uuid("Invalid user"),
        daily_limit: z.coerce
          .number({ error: "Enter a daily limit" })
          .int("Enter a whole number")
          .positive("Must be at least 1"),
      })
    )
    .optional()
    .default([]),
  cron_time: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time (e.g. 21:00)"),
  fail_action: z.enum(["pending", "rejected"]),
  start_at: optionalDateTime,
  end_at: optionalDateTime,
  start_time: optionalTime,
  end_time: optionalTime,
  status: z.enum(["active", "inactive"]),
});

export const taskFormSchema = taskFormObject
  .refine(endAfterStart, {
    message: "End time must be after start time",
    path: ["end_at"],
  })
  .refine(dailyEndAfterStart, {
    message: "Close time must be after open time",
    path: ["end_time"],
  })
  .superRefine((data, ctx) => {
    if (data.generation_mode === "text") {
      if (parseTextReviews(data.text_reviews).length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Add at least one review line",
          path: ["text_reviews"],
        });
      }
    } else if (!data.ai_prompt) {
      ctx.addIssue({
        code: "custom",
        message: "AI prompt is required",
        path: ["ai_prompt"],
      });
    }
    if (data.fixed_user_mode) {
      if (data.fixed_users.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Add at least one user",
          path: ["fixed_users"],
        });
      }
    }
  });

export const taskFormPatchSchema = taskFormObject.partial();

export const adminAdjustSchema = z.object({
  amount: z.coerce
    .number({ error: "Enter an amount" })
    .positive("Amount must be greater than 0")
    .max(1_000_000),
  direction: z.enum(["add", "deduct"]),
  reason: z.string().trim().max(200).optional().default(""),
});

export const adminStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
});

export const bulkActionSchema = z.object({
  ids: z.array(z.uuid()).min(1, "Select at least one submission"),
  action: z.enum(["approve", "reject", "reverse"]),
  reason: z.string().trim().max(200).optional().default(""),
});

export const singleActionSchema = z.object({
  action: z.enum(["approve", "reject", "reverse"]),
  reason: z.string().trim().max(200).optional().default(""),
});

export const withdrawalActionSchema = z.object({
  status: z.enum(["paid", "cancelled"]),
});

const accessTestAnswer = z.string().trim().min(1, "Answer is required").max(1500);

export const accessTestSchema = z.object({
  answers: z.object({
    watched: accessTestAnswer,
    part2: accessTestAnswer,
    parts: accessTestAnswer,
    method: accessTestAnswer,
    min_withdraw: accessTestAnswer,
  }),
});

export type SignupInput = z.input<typeof signupSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;
export type NewPasswordInput = z.input<typeof newPasswordSchema>;
export type SubmissionInput = z.input<typeof submissionSchema>;
export type WithdrawInput = z.input<typeof withdrawSchema>;
export type TaskFormInput = z.input<typeof taskFormSchema>;
export type AccessTestInput = z.input<typeof accessTestSchema>;
