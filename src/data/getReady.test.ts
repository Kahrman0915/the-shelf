import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sectionIdFor } from '@/domain/sections';
import { FakeBackend } from '@/test/fakeBackend';
import type { FoundRecord, PriceSet } from './backend';
import { ShelfDB } from './db';
import { getReady, readyTargets, type GetReadyDeps } from './getReady';
import type { ShelfRecord } from './schema';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';
const T = '2026-01-01T00:00:00.000Z';
const T0 = Date.parse('2026-11-29T10:00:00.000Z');
const MINUTE = 60_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function record(n: number, p: Partial<ShelfRecord> = {}): ShelfRecord {
  return {
    id: id(n), shelfId: SHELF, status: 'wanted', wantsUpgrade: false, upgradeNote: null, artist: `Artist ${n}`, title: `Title ${n}`, label: null, catalog: null,
    year: null, format: null, sectionId: sectionIdFor(SHELF, 'jazz'), discGrade: null, sleeveGrade: null, pricePaid: null, nmEstimateLow: null, nmEstimateHigh: null,
    valueNote: null, notes: null, discogsReleaseId: null, coverPath: null, backPath: null, funFact: null, funFactSource: null, coverImageUrl: null, boughtAt: null,
    addedBy: ME, createdAt: T, updatedAt: T, deletedAt: null, importKey: null, ...p,
  };
}

const pressing = (releaseId: number): FoundRecord => ({
  releaseId, artist: 'A', title: 'T', label: 'Riverside', catalog: `RLP ${releaseId}`, year: 1961, format: 'Vinyl, LP', country: 'US', genres: [], styles: [],
  thumb: `https://img/${releaseId}.jpg`,
});
const priceSet: PriceSet = { currency: 'USD', grades: { 'VG+': 22 }, fetchedAt: new Date(T0).toISOString() };
const wants = (n: number) => Array.from({ length: n }, (_, i) => record(i + 1));

let db: ShelfDB;
let backend: FakeBackend;
let clock: number;
let sleeps: number[];
/** When each Discogs request left this phone, one entry per request (a prices call for 7 ids is 7). */
let sent: number[];

function deps(p: Partial<GetReadyDeps> = {}): GetReadyDeps {
  return {
    db, backend, now: () => clock, whenVisible: async () => {}, stopped: () => false,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    ...p,
  };
}

beforeEach(() => {
  db = new ShelfDB(`get-ready-${crypto.randomUUID()}`);
  backend = new FakeBackend({});
  backend.discogsResults = [101, 102, 103, 104, 105, 106].map(pressing);
  backend.priceSets.set(101, priceSet);
  clock = T0;
  sleeps = [];
  sent = [];
  const search = backend.searchDiscogs.bind(backend);
  backend.searchDiscogs = async (q, o) => {
    sent.push(clock);
    return search(q, o);
  };
  const prices = backend.discogsPrices.bind(backend);
  backend.discogsPrices = async (ids) => {
    for (const _ of ids) sent.push(clock);
    return prices(ids);
  };
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('getReady', () => {
  it('searches and prices every record, filling both stores without thumbnails', async () => {
    const progress: [number, number][] = [];
    const result = await getReady(deps(), wants(5), (done, total) => progress.push([done, total]));
    expect(result).toEqual({ done: 5, total: 5, stopMessage: null });
    expect(backend.discogsCalls).toEqual(wants(5).map((r) => ({ artist: r.artist, title: r.title })));
    expect(backend.discogsPerPages).toEqual([6, 6, 6, 6, 6]);
    expect(backend.priceCalls).toEqual(Array(5).fill([101, 102, 103, 104, 105, 106]));
    expect(progress).toEqual([[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
    const prepared = await db.prepared.toArray();
    expect(prepared.map((p) => p.recordId).sort()).toEqual(wants(5).map((r) => r.id));
    expect(prepared[0]!.pressings.map((p) => p.releaseId)).toEqual([101, 102, 103, 104, 105, 106]);
    expect(prepared.every((p) => p.pressings.every((x) => x.thumb === null))).toBe(true);
    expect(prepared[0]!.fetchedAt).toBe(new Date(T0).toISOString());
    expect(await db.prices.get(101)).toEqual({ releaseId: 101, set: priceSet, fetchedAt: new Date(T0).toISOString() });
    expect(await db.prices.get(102)).toEqual({ releaseId: 102, set: null, fetchedAt: new Date(T0).toISOString() });
    expect(sleeps).toEqual([]);
  });

  it('never sends more than 50 requests in any 60 s, for 8 records of 7 ids', async () => {
    const targets = Array.from({ length: 8 }, (_, i) => record(i + 1, { discogsReleaseId: 900 + i }));
    const result = await getReady(deps(), targets, () => {});
    expect(result.done).toBe(8);
    expect(backend.priceCalls.every((ids) => ids.length === 7)).toBe(true);
    expect(sent).toHaveLength(64);
    for (const start of sent) expect(sent.filter((t) => t >= start && t < start + MINUTE).length).toBeLessThanOrEqual(50);
    // It waited for room rather than giving up.
    expect(sleeps.length).toBeGreaterThan(0);
  });

  it('waits 60 s before the next record when Discogs has fewer than 10 requests left', async () => {
    backend.remaining = 5;
    const result = await getReady(deps(), wants(2), () => {});
    expect(result.done).toBe(2);
    expect(sleeps).toEqual([MINUTE]);
  });

  it('when Discogs is busy, waits 60 s and tries the same record again', async () => {
    backend.beforePrices = (call) => {
      backend.pricesFail = call < 2 ? 'rate-limited' : null;
    };
    const result = await getReady(deps(), wants(1), () => {});
    expect(result).toEqual({ done: 1, total: 1, stopMessage: null });
    expect(sleeps).toEqual([MINUTE, MINUTE]);
    expect(backend.discogsCalls).toHaveLength(3);
    expect(await db.prepared.get(id(1))).toBeDefined();
  });

  it('stops when Discogs is still busy after 3 tries again', async () => {
    backend.pricesFail = 'rate-limited';
    const result = await getReady(deps(), wants(2), () => {});
    expect(result).toEqual({ done: 0, total: 2, stopMessage: 'Got 0 of 2 ready. Try again with signal.' });
    expect(backend.priceCalls).toHaveLength(4);
    expect(sleeps).toEqual([MINUTE, MINUTE, MINUTE]);
  });

  it('a busy search (429) waits 60 s and tries again too', async () => {
    backend.discogsFails = 'rate-limited';
    const search = backend.searchDiscogs.bind(backend);
    backend.searchDiscogs = async (q, o) => {
      try {
        return await search(q, o);
      } finally {
        backend.discogsFails = null;
      }
    };
    const result = await getReady(deps(), wants(1), () => {});
    expect(result.done).toBe(1);
    expect(sleeps).toEqual([MINUTE]);
  });

  it('stops without signal, keeping what it already fetched', async () => {
    // The signal goes as the second record's prices arrive, so the third record's search finds none.
    backend.beforePrices = (call) => {
      if (call === 1) backend.online = false;
    };
    const result = await getReady(deps(), wants(5), () => {});
    expect(result).toEqual({ done: 2, total: 5, stopMessage: 'Got 2 of 5 ready. Try again with signal.' });
    expect((await db.prepared.toArray()).map((p) => p.recordId).sort()).toEqual([id(1), id(2)]);
    expect(backend.priceCalls).toHaveLength(2);
  });

  it('stops on any other Discogs failure', async () => {
    backend.pricesFail = 'seller-settings';
    const result = await getReady(deps(), wants(3), () => {});
    expect(result).toEqual({ done: 0, total: 3, stopMessage: 'Got 0 of 3 ready. Try again with signal.' });
    expect(backend.priceCalls).toHaveLength(1);
  });

  it('prices the linked pressing too, once, first', async () => {
    backend.discogsResults = [101, 102, 103, 104, 105, 106, 107, 108].map(pressing);
    await getReady(deps(), [record(1, { discogsReleaseId: 104 }), record(2, { discogsReleaseId: 999 })], () => {});
    expect(backend.priceCalls).toEqual([
      [104, 101, 102, 103, 105, 106],
      [999, 101, 102, 103, 104, 105, 106],
    ]);
    // The prepared list is the top 6 pressings only.
    expect((await db.prepared.get(id(2)))?.pressings.map((p) => p.releaseId)).toEqual([101, 102, 103, 104, 105, 106]);
  });

  it('a record Discogs finds nothing for counts as done, with nothing saved', async () => {
    backend.discogsResults = [];
    const result = await getReady(deps(), wants(2), () => {});
    expect(result).toEqual({ done: 2, total: 2, stopMessage: null });
    expect(backend.priceCalls).toEqual([]);
    expect(await db.prepared.count()).toBe(0);
  });

  it('a linked record Discogs finds nothing for still prices its linked pressing, and counts as ready', async () => {
    backend.discogsResults = [];
    backend.priceSets.set(777, priceSet);
    const result = await getReady(deps(), [record(1, { discogsReleaseId: 777 })], () => {});
    expect(result).toEqual({ done: 1, total: 1, stopMessage: null });
    expect(backend.priceCalls).toEqual([[777]]);
    expect(await db.prices.get(777)).toEqual({ releaseId: 777, set: priceSet, fetchedAt: new Date(T0).toISOString() });
    expect(await db.prepared.get(id(1))).toEqual({ recordId: id(1), pressings: [], fetchedAt: new Date(T0).toISOString() });
    // The search and the one id.
    expect(sent).toHaveLength(2);
  });

  it('ends quietly once stopped (signed out), with no more requests', async () => {
    let out = false;
    backend.beforePrices = () => {
      out = true;
    };
    const result = await getReady(deps({ stopped: () => out }), wants(3), () => {});
    expect(result).toEqual({ done: 0, total: 3, stopMessage: null });
    expect(backend.discogsCalls).toHaveLength(1);
    expect(backend.priceCalls).toHaveLength(1);
    expect(await db.prepared.count()).toBe(0);
    expect(await db.prices.count()).toBe(0);
  });

  it('waits until the app is in front before each record', async () => {
    let release: () => void = () => {};
    let visible = false;
    const whenVisible = () => (visible ? Promise.resolve() : new Promise<void>((r) => (release = r)));
    const running = getReady(deps({ whenVisible }), wants(1), () => {});
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.discogsCalls).toHaveLength(0);
    visible = true;
    release();
    expect((await running).done).toBe(1);
  });
});

describe('readyTargets', () => {
  it('is the wants, then the upgrades, each by artist then title', () => {
    const records = [
      record(1, { artist: 'Zoot Sims', title: 'Quartet' }),
      record(2, { status: 'owned', wantsUpgrade: true, artist: 'Bill Evans', title: 'Portrait' }),
      record(3, { artist: 'bill evans', title: 'Explorations' }),
      record(4, { status: 'owned', artist: 'Not', title: 'Wanted' }),
      record(5, { deletedAt: T }),
      record(6, { status: 'new_arrival' }),
      record(7, { status: 'owned', wantsUpgrade: true, artist: 'Art Blakey', title: 'Moanin' }),
    ];
    expect(readyTargets(records).map((r) => r.id)).toEqual([id(3), id(1), id(7), id(2)]);
  });
});
