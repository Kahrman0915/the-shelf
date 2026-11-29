import { normalise } from '@/domain/search';
import { DISCOGS_MESSAGES, type Backend } from './backend';
import type { ShelfDB } from './db';
import { savePrepared, savePrices } from './prices';
import type { ShelfRecord } from './schema';

export type GetReadyDeps = {
  db: ShelfDB;
  backend: Backend;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Resolves when the app is in front: leaving the app pauses the run. */
  whenVisible: () => Promise<void>;
  /** True once the person has signed out: the run ends quietly. */
  stopped: () => boolean;
};

export type GetReadyResult = { done: number; total: number; stopMessage: string | null };

/** Discogs requests this phone may send in any minute while getting ready. */
const LIMIT = 50;
const WINDOW_MS = 60_000;
/** The wait after Discogs says it's busy, or that few requests are left. */
const PAUSE_MS = 60_000;
/** Below this many requests left, Discogs is given a minute before the next record. */
const FEW_LEFT = 10;
/** Tries again after a busy answer, before giving up. */
const BUSY_RETRIES = 3;
const PRESSINGS = 6;
const MAX_IDS = 7;

const byName = (a: ShelfRecord, b: ShelfRecord) =>
  normalise(a.artist).localeCompare(normalise(b.artist)) || normalise(a.title).localeCompare(normalise(b.title));

/** What Get ready fetches for: the wants, then the upgrades, each by artist then title (the Want list's order). */
export function readyTargets(records: ShelfRecord[]): ShelfRecord[] {
  const live = records.filter((r) => r.deletedAt === null);
  return [...live.filter((r) => r.status === 'wanted').sort(byName), ...live.filter((r) => r.status === 'owned' && r.wantsUpgrade).sort(byName)];
}

const isBusy = (e: unknown) => e instanceof Error && (e.message === DISCOGS_MESSAGES.busy || e.message === DISCOGS_MESSAGES.rateLimited);

/**
 * Fetches each record's Discogs pressings and their prices into the phone's 6-hour cache, one record at a time,
 * never sending more than 50 Discogs requests in any minute. Anything fetched before a stop is kept.
 */
export async function getReady(deps: GetReadyDeps, targets: ShelfRecord[], onProgress: (done: number, total: number) => void): Promise<GetReadyResult> {
  const { db, backend, now, sleep, whenVisible, stopped } = deps;
  const total = targets.length;
  let done = 0;
  // When each of this run's requests was sent, oldest first; one entry per request.
  const sent: number[] = [];

  const quiet = (): GetReadyResult => ({ done, total, stopMessage: null });
  const stop = (): GetReadyResult => ({ done, total, stopMessage: `Got ${done} of ${total} ready. Try again with signal.` });

  /** Waits until `n` more requests fit in the last minute's allowance, then counts them as sent. */
  const spend = async (n: number) => {
    for (;;) {
      const t = now();
      while (sent.length > 0 && sent[0]! <= t - WINDOW_MS) sent.shift();
      const over = sent.length + n - LIMIT;
      if (over <= 0) break;
      // Until the oldest `over` requests have left the window.
      await sleep(sent[over - 1]! + WINDOW_MS - t);
      if (stopped()) return false;
    }
    const t = now();
    for (let i = 0; i < n; i++) sent.push(t);
    return true;
  };

  onProgress(0, total);
  for (let i = 0; i < total; i++) {
    const record = targets[i]!;
    let busy = 0;
    let remaining: number | null = null;
    for (;;) {
      await whenVisible();
      if (stopped()) return quiet();
      try {
        if (!(await spend(1))) return quiet();
        const found = (await backend.searchDiscogs({ artist: record.artist, title: record.title }, { perPage: PRESSINGS })).slice(0, PRESSINGS);
        if (stopped()) return quiet();
        const linked = record.discogsReleaseId === null ? [] : [record.discogsReleaseId];
        const ids = [...new Set([...linked, ...found.map((f) => f.releaseId)])].slice(0, MAX_IDS);
        // Nothing to price (no linked pressing and no results): done, with nothing saved.
        if (ids.length > 0) {
          if (!(await spend(ids.length))) return quiet();
          const answer = await backend.discogsPrices(ids);
          if (stopped()) return quiet();
          const fetchedAt = new Date(now()).toISOString();
          await savePrices(db, answer.prices, fetchedAt);
          await savePrepared(db, { recordId: record.id, pressings: found, fetchedAt });
          remaining = answer.remaining;
        }
        break;
      } catch (e) {
        if (stopped()) return quiet();
        if (!isBusy(e) || busy === BUSY_RETRIES) return stop();
        busy++;
        await sleep(PAUSE_MS);
      }
    }
    done++;
    onProgress(done, total);
    if (remaining !== null && remaining < FEW_LEFT && i < total - 1) await sleep(PAUSE_MS);
  }
  return quiet();
}
