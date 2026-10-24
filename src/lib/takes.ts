import { z } from '@gambo/core/validation';
import type { Pick, PickReference, SharedTake } from './types';
import { pickKey } from './types';

/** Legacy v1 public-opinion link format only. Phase 1 betting uses domain/bets.ts;
 * these compatibility limits must not become financial-model requirements. */
export const pickReferenceSchema = z.object({
  eventId: z.string().regex(/^\d{1,24}$/),
  marketId: z.string().regex(/^\d{1,24}$/),
  outcomeIndex: z.number().int().min(0).max(1),
}).strict();

export const takeSchema = z.object({
  v: z.literal(1),
  text: z.string().trim().min(1).max(240),
  picks: z.array(pickReferenceSchema).min(1).max(3),
  stakeCents: z.number().int().min(100).max(50_000),
}).strict().refine((take) => new Set(take.picks.map((p) => p.eventId)).size === take.picks.length, {
  message: 'Choose one match-winner pick per game.',
});

// Versioned, bounded, public opinion links. No prices or execution instructions travel in URLs.
export function encodeTake(input: SharedTake): string {
  const take = takeSchema.parse(input);
  const bytes = new TextEncoder().encode(JSON.stringify(take));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeTake(code: string): SharedTake | null {
  if (code.length > 4_000 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed = takeSchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function referenceOf(pick: Pick): PickReference {
  return { eventId: pick.eventId, marketId: pick.marketId, outcomeIndex: pick.outcomeIndex };
}

export function togglePick(current: Pick[], incoming: Pick): Pick[] {
  if (current.some((pick) => pickKey(pick) === pickKey(incoming))) {
    return current.filter((pick) => pickKey(pick) !== pickKey(incoming));
  }
  // Match-winner selections within one event are mutually exclusive; replace, never combine.
  const withoutSameGame = current.filter((pick) => pick.eventId !== incoming.eventId);
  return withoutSameGame.length < 3 ? [...withoutSameGame, incoming] : current;
}

export function parseStake(value: string): number | null {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole = '0', fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return cents >= 100 && cents <= 50_000 ? cents : null;
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
}

export function searchGames<T extends { title: string; picks: { label: string; question: string }[] }>(games: T[], query: string): T[] {
  const normalize = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ');
  if (!query.trim()) return games;
  const stopwords = new Set('the and are this that one with for have has will win wins winning beat beats taking take takes think believe going tonight tomorrow over under they their our your got feeling should would could because just say says by to it is an of on'.split(' '));
  const words = normalize(query).split(/\s+/).filter((word) => word.length > 2 && !stopwords.has(word));
  if (!words.length) return [];
  return games.map((game) => {
    const haystack = normalize([game.title, ...game.picks.map((p) => `${p.label} ${p.question}`)].join(' '));
    return { game, score: words.filter((word) => haystack.split(/\s+/).includes(word)).length };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).map((item) => item.game);
}
