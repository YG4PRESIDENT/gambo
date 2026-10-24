import { z } from 'zod';

/** New /api/v1 endpoints only; existing catalog/signing wire formats remain unchanged. */
export const apiProblemSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{2,100}$/),
  message: z.string().min(1).max(2000),
}).strict();
export type ApiProblem = z.infer<typeof apiProblemSchema>;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiProblem };
export function apiResultSchema<T extends z.ZodType>(data: T) {
  return z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), data }).strict(),
    z.object({ ok: z.literal(false), error: apiProblemSchema }).strict(),
  ]);
}
