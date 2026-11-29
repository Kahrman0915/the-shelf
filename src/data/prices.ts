import { isFresh } from '@/domain/price';
import { GRADE_KEYS, type Grade } from '@/domain/grades';
import type { FoundRecord, PriceSet } from './backend';
import type { ShelfDB } from './db';

/** `set: null` means Discogs has no price for the release. */
export type CachedPrice = { releaseId: number; set: PriceSet | null; fetchedAt: string };
/** The pressings "Get ready" looked up for a record, saved without thumbnails. */
export type Prepared = { recordId: string; pressings: FoundRecord[]; fetchedAt: string };

export const PRICE_GRADE_KEY = 'priceGrade';

export async function savePrices(db: ShelfDB, prices: Record<number, PriceSet | null>, fetchedAt: string): Promise<void> {
  await db.prices.bulkPut(Object.entries(prices).map(([id, set]) => ({ releaseId: Number(id), set, fetchedAt })));
}

export async function freshPrice(db: ShelfDB, releaseId: number, now: number): Promise<CachedPrice | undefined> {
  const row = await db.prices.get(releaseId);
  return row && isFresh(row.fetchedAt, now) ? row : undefined;
}

export async function savePrepared(db: ShelfDB, p: Prepared): Promise<void> {
  await db.prepared.put({ ...p, pressings: p.pressings.map((r) => ({ ...r, thumb: null })) });
}

export async function freshPrepared(db: ShelfDB, recordId: string, now: number): Promise<Prepared | undefined> {
  const row = await db.prepared.get(recordId);
  return row && isFresh(row.fetchedAt, now) ? row : undefined;
}

/** Deletes every cached price and prepared set that is no longer fresh. */
export async function purgeStale(db: ShelfDB, now: number): Promise<void> {
  await db.transaction('rw', [db.prices, db.prepared], async () => {
    const stalePrices = (await db.prices.toArray()).filter((r) => !isFresh(r.fetchedAt, now)).map((r) => r.releaseId);
    const stalePrepared = (await db.prepared.toArray()).filter((r) => !isFresh(r.fetchedAt, now)).map((r) => r.recordId);
    await db.prices.bulkDelete(stalePrices);
    await db.prepared.bulkDelete(stalePrepared);
  });
}

/** The grade the price check starts on: the last one tapped, else VG+. */
export async function getPriceGrade(db: ShelfDB): Promise<Grade> {
  const row = await db.meta.get(PRICE_GRADE_KEY);
  return GRADE_KEYS.find((g) => g === row?.value) ?? 'VG+';
}

export async function setPriceGrade(db: ShelfDB, g: Grade): Promise<void> {
  await db.meta.put({ key: PRICE_GRADE_KEY, value: g });
}
