import { useEffect, useState } from 'react';
import { useBackend } from '@/app/BackendContext';
import { NO_SIGNAL, type FoundRecord, type PressingQuery } from '@/data/backend';
import { db } from '@/data/db';
import { freshPrepared } from '@/data/prices';
import { normalise } from '@/domain/search';

export type Pressings = { status: 'loading' | 'ready' | 'error'; pressings: FoundRecord[]; error: string | null; offline: boolean };

const PER_PAGE = 12;
/** Discogs search results are kept in memory for an hour at most; coming back to the front after that asks again. */
const STALE_MS = 60 * 60 * 1000;

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
/** Catalog numbers compared without case, accents, punctuation or spaces: `rlp9376` is `RLP 9376`. */
const squash = (s: string) => normalise(s).replace(/ /g, '');

/**
 * The pressings of a record on Discogs, for "Which pressing is this?". With signal, a Discogs search (12, in Discogs'
 * order). Without, the pressings Get ready fetched ahead for `recordId`, filtered here by the catalog number. Only
 * the answer for the latest query is shown.
 */
export function usePressings(q: PressingQuery, recordId: string | null): Pressings {
  const backend = useBackend();
  const { artist, title, catno } = q;
  const key = JSON.stringify([artist, title, catno ?? null, recordId]);
  const [state, setState] = useState<{ key: string; at: number; shown: Pressings } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const show = (shown: Pressings) => {
      if (!cancelled) setState({ key, at: Date.now(), shown });
    };
    const fromPrepared = async () => {
      const prepared = recordId ? await freshPrepared(db, recordId, Date.now()) : undefined;
      if (!prepared) return show({ status: 'error', pressings: [], error: NO_SIGNAL, offline: true });
      const want = catno ? squash(catno) : '';
      const pressings = prepared.pressings.filter((p) => want === '' || squash(p.catalog ?? '').includes(want)).map((p) => ({ ...p, thumb: null }));
      show({ status: 'ready', pressings, error: null, offline: true });
    };
    void (async () => {
      if (isOffline()) return fromPrepared();
      try {
        const query: PressingQuery = catno ? { artist, title, catno } : { artist, title };
        const pressings = await backend.searchDiscogs(query, { perPage: PER_PAGE });
        show({ status: 'ready', pressings, error: null, offline: false });
      } catch (e) {
        if (cancelled) return;
        const message = e instanceof Error ? e.message : String(e);
        if (message === NO_SIGNAL) return fromPrepared();
        show({ status: 'error', pressings: [], error: message, offline: false });
      }
    })();
    return () => {
      cancelled = true;
    };
    // `key` stands for artist, title, catno and recordId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, key, attempt]);

  const at = state?.key === key ? state.at : null;
  useEffect(() => {
    if (at === null) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - at > STALE_MS) setAttempt((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [at]);

  return state?.key === key ? state.shown : { status: 'loading', pressings: [], error: null, offline: false };
}
