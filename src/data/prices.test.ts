import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FoundRecord } from './backend';
import { ShelfDB } from './db';
import { freshPrepared, freshPrice, getPriceGrade, purgeStale, savePrepared, savePrices, setPriceGrade } from './prices';

const T0 = Date.parse('2026-11-29T10:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const at = (ms: number) => new Date(ms).toISOString();
const set = { currency: 'USD', grades: { 'VG+': 22 }, fetchedAt: at(T0) };
const pressing: FoundRecord = { releaseId: 5, artist: 'Sade', title: 'Diamond Life', label: null, catalog: null, year: 1984, format: 'LP', country: null, genres: [], styles: [], thumb: 'https://img/x.jpg' };

let db: ShelfDB;
beforeEach(() => {
  db = new ShelfDB(`prices-${crypto.randomUUID()}`);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('price cache', () => {
  it('finds a price until 6 hours old, then not', async () => {
    await savePrices(db, { 1: set, 2: null }, at(T0));
    expect(await freshPrice(db, 1, T0 + 5 * HOUR + 59 * 60_000)).toEqual({ releaseId: 1, set, fetchedAt: at(T0) });
    expect(await freshPrice(db, 2, T0 + HOUR)).toEqual({ releaseId: 2, set: null, fetchedAt: at(T0) });
    expect(await freshPrice(db, 1, T0 + 6 * HOUR)).toBeUndefined();
    expect(await freshPrice(db, 99, T0)).toBeUndefined();
  });

  it('keeps prepared pressings with no thumbnails, fresh for 6 hours', async () => {
    await savePrepared(db, { recordId: 'r1', pressings: [pressing], fetchedAt: at(T0) });
    const got = await freshPrepared(db, 'r1', T0 + 5 * HOUR + 59 * 60_000);
    expect(got?.pressings).toEqual([{ ...pressing, thumb: null }]);
    expect((await db.prepared.get('r1'))?.pressings[0].thumb).toBeNull();
    expect(await freshPrepared(db, 'r1', T0 + 6 * HOUR)).toBeUndefined();
  });

  it('purgeStale removes only the stale rows of both stores', async () => {
    await savePrices(db, { 1: set }, at(T0 - 7 * HOUR));
    await savePrices(db, { 2: set }, at(T0));
    await savePrepared(db, { recordId: 'old', pressings: [], fetchedAt: at(T0 - 6 * HOUR) });
    await savePrepared(db, { recordId: 'new', pressings: [], fetchedAt: at(T0) });
    await purgeStale(db, T0 + HOUR);
    expect((await db.prices.toArray()).map((p) => p.releaseId)).toEqual([2]);
    expect((await db.prepared.toArray()).map((p) => p.recordId)).toEqual(['new']);
  });
});

describe('price grade', () => {
  it('is VG+ when unset or invalid, else what was set', async () => {
    expect(await getPriceGrade(db)).toBe('VG+');
    await db.meta.put({ key: 'priceGrade', value: 'nonsense' });
    expect(await getPriceGrade(db)).toBe('VG+');
    await setPriceGrade(db, 'Sealed');
    expect(await getPriceGrade(db)).toBe('Sealed');
    await setPriceGrade(db, 'G');
    expect(await getPriceGrade(db)).toBe('G');
  });
});
