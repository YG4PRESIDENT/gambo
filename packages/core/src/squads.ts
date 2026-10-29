import { z } from './validation';
import { draftInputSchema, legSchema, legKey } from './bets';
import { positiveUnitsSchema, unitsSchema } from './money';

export const squadBindingSchema = z.object({ roomId: z.uuid(), revision: z.number().int().positive(),
  stance: z.enum(['ride', 'fade']), sourceReceiptId: z.uuid().nullable() }).strict();
export type SquadBinding = z.infer<typeof squadBindingSchema>;
export const squadPickSchema = z.object({ leg: legSchema, label: z.string().min(1).max(500), addedBy: z.uuid() }).strict();
export const squadDraftSchema = z.object({ input: draftInputSchema, picks: z.array(squadPickSchema).min(1).max(10), source: z.enum(['live', 'practice']), referenceMultiplierPpm: positiveUnitsSchema.optional() }).strict()
  .refine((v) => v.input.legs.length === v.picks.length && v.input.legs.every((leg, i) => legKey(leg) === legKey(v.picks[i]!.leg)), 'Room draft picks changed.');
export type SquadDraft = z.infer<typeof squadDraftSchema>;
export const squadEventSchema = z.object({ id: z.uuid(), sequence: z.number().int().positive(), kind: z.enum(['joined', 'edited', 'locked', 'buy', 'sell', 'redeem', 'marked']),
  memberId: z.uuid(), displayName: z.string().min(1).max(24), createdAt: z.iso.datetime(), revision: z.number().int().positive(),
  receiptId: z.uuid().nullable(), stance: z.enum(['ride', 'fade']).nullable(), stakeUnits: unitsSchema, payoutUnits: unitsSchema,
  mode: z.enum(['single', 'combo', 'basket']).nullable(), legs: z.array(z.object({ leg: legSchema, label: z.string().max(500) }).strict()).max(10),
  positionIds: z.array(z.uuid()).max(10), parentReceiptId: z.uuid().nullable(), executionState: z.enum(['partially_filled','filled']).optional(), positionStatus: z.enum(['ACTIVE','PARTIALLY_EXITED','EXITED','SETTLED']).optional(), proceedsAttributed: z.boolean().optional() }).strict();
export type SquadEvent = z.infer<typeof squadEventSchema>;
export const squadMemberSchema = z.object({ id: z.uuid(), displayName: z.string().min(1).max(24), isCreator: z.boolean(),
  stance: z.enum(['ride', 'fade']).nullable(), openPositions: z.number().int().nonnegative().nullable(), stakeUnits: unitsSchema,
  markUnits: unitsSchema.nullable(), returnedUnits: unitsSchema.nullable(), pnlUnits: z.string().regex(/^-?\d+$/).nullable(), updatedAt: z.iso.datetime(),
  positionStatus: z.enum(['DRAFT','ACTIVE','PARTIALLY_EXITED','EXITED','SETTLED']).optional(), unrealizedPnlUnits: z.string().regex(/^-?\d+$/).nullable().optional(),
  realizedPnlUnits: z.string().regex(/^-?\d+$/).nullable().optional(), markObservedAt: z.iso.datetime().nullable().optional() }).strict();
export const squadRoomSchema = z.object({ realm: z.enum(['sandbox','live']), id: z.uuid(), title: z.string().max(80), revision: z.number().int().positive(),
  locked: z.boolean(), draft: squadDraftSchema, me: z.uuid().nullable(), creatorId: z.uuid(), members: z.array(squadMemberSchema).max(24),
  events: z.array(squadEventSchema).max(100), version: z.number().int().nonnegative(), multiplierPpm: positiveUnitsSchema.nullable(),
  markSource: z.enum(['sandbox-model','venue-indicative','unavailable']), shareUrl: z.url(), streamCursor: z.number().int().nonnegative(),
  memberCount: z.number().int().nonnegative().optional() }).strict();
export type SquadRoom = z.infer<typeof squadRoomSchema>;
/** Legwise opposition is NOT the complement of an all-must-hit Combo. */
export function oppositeLegs(legs: readonly z.infer<typeof legSchema>[]) {
  return legs.map((leg) => {
    if (leg.outcomeIndex !== 0 && leg.outcomeIndex !== 1) throw new Error('Fade needs an exact two-outcome contract.');
    return { ...leg, outcomeIndex: 1 - leg.outcomeIndex };
  });
}
