import { getGame } from './polymarket';
import { pickKey, type Pick, type PickReference } from '../types';

/** Always re-resolve references against the provider. Never trust labels/prices from a shared URL. */
export async function resolvePicks(references: PickReference[]): Promise<{ picks: Pick[]; unavailable: number }> {
  const ids = [...new Set(references.map((pick) => pick.eventId))];
  const results = await Promise.allSettled(ids.map(getGame));
  const games = results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
  const picks = references.flatMap((reference) => {
    const pick = games.find((game) => game.id === reference.eventId)?.picks.find((pick) => pickKey(pick) === pickKey(reference));
    return pick ? [pick] : [];
  });
  return { picks, unavailable: references.length - picks.length };
}
