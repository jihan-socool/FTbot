// Checks shared by the customer routes and the bots' submissions.
import { z } from "zod";

const CLOCK_SKEW_MS = 5 * 60_000;
/** Milliseconds since 1970, not in the future. */
export const pastTime = z.number().int().positive().refine((at) => at <= Date.now() + CLOCK_SKEW_MS, "That time is in the future.");
/** The same as a bot writes it: ISO 8601 with its zone. */
export const pastIsoTime = z.string().datetime({ offset: true, message: "Use a time with its zone, such as 2026-01-31T09:30:00+08:00." })
  .transform((at) => Date.parse(at)).pipe(pastTime);

export const problem = (error: z.ZodError) => error.issues[0] ? `${error.issues[0].path.join(".") || "body"}: ${error.issues[0].message}` : "Invalid request.";
