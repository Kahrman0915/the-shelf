import { useCallback, useEffect, useState } from 'react';
import { useBackend } from '@/app/BackendContext';
import { DISCOGS_MESSAGES, NO_SIGNAL, type FoundRecord, type PressingQuery } from '@/data/backend';
import { db } from '@/data/db';
import { freshPrepared } from '@/data/prices';
import { normalise } from '@/domain/search';

export type Pressings = {
  status: 'loading' | 'ready' | 'error';
  pressings: FoundRecord[];
  error: string | null;
  /** True when the list is the phone's copy (fetched ahead), or when there's no signal and no copy. */
  offline: boolean;
  /** Searches again for the same query. */
  retry: () => void;
};
type Shown = Omit<Pressings, 'retry'>;

const PER_PAGE = 12;
/** Discogs search results are kept in memory for an hour at most; coming back to the front after that asks again. */
const STALE_MS = 60 * 60 * 1000;

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
/** Catalog numbers compared without case, accents, punctuation or spaces: `rlp9376` is `RLP 9376`. */
const squash = (s: string) => normalise(s).replace(/ /g, '');

/** The picker's own words for a failed search: Add's "fill it in by hand" doesn't fit a price check. */
function pickerError(message: string): string {
  if (message === DISCOGS_MESSAGES.rateLimited) return DISCOGS_MESSAGES.busy;
  if (message === DISCOGS_MESSAGES.down) return DISCOGS_MESSAGES.priceDown;
  return message;
}

/**
 * The pressings of a record on Discogs, for "Which pressing is this?". With signal, a Discogs search (12, in Discogs'
 * order). The pressings Get ready fetched ahead for `recordId`, filtered here by the catalog number, show while that
 * search runs and stay when it fails (no signal, or so little that Discogs doesn't answer); offline they are all
 * there is. Only the answer for the latest query is shown.
 */
export function usePressings(q: PressingQuery, recordId: string | null): Pressings {
  const backend = useBackend();
  const { artist, title, catno } = q;
  const key = JSON.stringify([artist, title, catno ?? null, recordId]);
  const [state, setState] = useState<{ key: string; at: number; shown: Shown } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let answered = false;
    const show = (shown: Shown) => {
      if (!cancelled) setState({ key, at: Date.now(), shown });
    };
    const want = catno ? squash(catno) : '';
    const prepared: Promise<FoundRecord[] | null> = (async () => {
      const row = recordId ? await freshPrepared(db, recordId, Date.now()).catch(() => undefined) : undefined;
      if (!row) return null;
      return row.pressings.filter((p) => want === '' || squash(p.catalog ?? '').includes(want)).map((p) => ({ ...p, thumb: null }));
    })();
    const fromPrepared = async (failure: string) => {
      const pressings = await prepared;
      if (pressings) return show({ status: 'ready', pressings, error: null, offline: true });
      if (failure === NO_SIGNAL) return show({ status: 'error', pressings: [], error: NO_SIGNAL, offline: true });
      show({ status: 'error', pressings: [], error: pickerError(failure), offline: false });
    };
    void (async () => {
      if (isOffline()) return fromPrepared(NO_SIGNAL);
      // The phone's copy shows at once if it has rows; the live answer replaces it.
      void prepared.then((pressings) => {
        if (!answered && pressings && pressings.length > 0) show({ status: 'ready', pressings, error: null, offline: true });
      });
      try {
        const query: PressingQuery = catno ? { artist, title, catno } : { artist, title };
        const pressings = await backend.searchDiscogs(query, { perPage: PER_PAGE });
        answered = true;
        show({ status: 'ready', pressings, error: null, offline: false });
      } catch (e) {
        answered = true;
        if (cancelled) return;
        await fromPrepared(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // `key` stands for artist, title, catno and recordId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, key, attempt]);

  const retry = useCallback(() => {
    setState((s) => (s ? { ...s, shown: { ...s.shown, status: 'loading', error: null } } : s));
    setAttempt((n) => n + 1);
  }, []);

  const at = state?.key === key ? state.at : null;
  useEffect(() => {
    if (at === null) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - at > STALE_MS) setAttempt((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [at]);

  const shown: Shown = state?.key === key ? state.shown : { status: 'loading', pressings: [], error: null, offline: false };
  return { ...shown, retry };
}
