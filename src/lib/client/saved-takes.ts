'use client';

import { useSyncExternalStore } from 'react';
import { z } from '@gambo/core/validation';
import { decodeTake } from '../takes';
import type { SavedTake } from '../types';

const KEY = 'gambo:takes:v1';
const EVENT = 'gambo:takes-changed';
const EMPTY: SavedTake[] = [];
const metadataSchema = z.object({
  code: z.string().max(4_000),
  savedAt: z.iso.datetime(),
  labels: z.array(z.string().max(160)).min(1).max(3),
});
let cachedRaw: string | null | undefined;
let cachedSnapshot = EMPTY;

function snapshot(): SavedTake[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cachedRaw) return cachedSnapshot;
    cachedRaw = raw;
    const parsed: unknown = raw && raw.length < 150_000 ? JSON.parse(raw) : [];
    cachedSnapshot = !Array.isArray(parsed) ? EMPTY : parsed.slice(0, 20).flatMap((item) => {
      const metadata = metadataSchema.safeParse(item);
      if (!metadata.success) return [];
      const take = decodeTake(metadata.data.code);
      return take ? [{ ...take, ...metadata.data }] : [];
    });
    return cachedSnapshot;
  } catch { return EMPTY; }
}

function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(EVENT, callback);
  return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(EVENT, callback); };
}

export function useSavedTakes(): SavedTake[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

export function saveTakes(takes: SavedTake[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(takes.slice(0, 20)));
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch { return false; }
}
