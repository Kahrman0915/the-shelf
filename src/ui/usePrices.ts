import { useCallback, useEffect, useState } from 'react';
import { useBackend } from '@/app/BackendContext';
import { NO_SIGNAL, type PriceSet } from '@/data/backend';
import { db } from '@/data/db';
import { freshPrice, savePrices } from '@/data/prices';
import { isFresh } from '@/domain/price';

export type PricesStatus = 'idle' | 'loading' | 'ready' | 'none' | 'error';
export type Prices = { status: PricesStatus; set: PriceSet | null; fetchedAt: string | null; error: string | null; offline: boolean; retry: () => void };

type Shown = Omit<Prices, 'retry'>;

/** How often a price on screen is checked for going stale. */
const RECHECK_MS = 60_000;

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const IDLE: Shown = { status: 'idle', set: null, fetchedAt: null, error: null, offline: false };
const LOADING: Shown = { ...IDLE, status: 'loading' };
const priced = (set: PriceSet | null, fetchedAt: string): Shown => ({ status: set ? 'ready' : 'none', set, fetchedAt, error: null, offline: false });
const showsPrice = (s: Shown) => s.status === 'ready' || s.status === 'none';

/**
 * Discogs' suggested prices for one release. A fresh price saved on the phone shows at once; with signal, Discogs
 * is asked again and its answer saved and shown. A price is never shown at or past 6 hours: it is checked every
 * minute (and on coming back to the front), and a stale one drops to `idle`, or is asked for again with signal.
 */
export function usePrices(releaseId: number | null): Prices {
  const backend = useBackend();
  const [attempt, setAttempt] = useState(0);
  // Tagged with the release it is for, so an answer for the last release never shows on the next.
  const [state, setState] = useState<{ id: number | null; shown: Shown }>({ id: releaseId, shown: releaseId === null ? IDLE : LOADING });
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (releaseId === null) {
      setState({ id: null, shown: IDLE });
      return;
    }
    let cancelled = false;
    const show = (shown: Shown) => {
      if (!cancelled) setState({ id: releaseId, shown });
    };
    // Keeps a price already showing for this release while Discogs is asked again.
    setState((s) => (s.id === releaseId && showsPrice(s.shown) ? s : { id: releaseId, shown: LOADING }));
    void (async () => {
      const cached = await freshPrice(db, releaseId, Date.now());
      if (cancelled) return;
      if (cached) show(priced(cached.set, cached.fetchedAt));
      const noSignal = () => {
        // A fresh price kept on the phone is still good without signal: it is not an error.
        if (!cached) show({ ...IDLE, status: 'error', error: NO_SIGNAL, offline: true });
      };
      if (isOffline()) return noSignal();
      try {
        const { prices } = await backend.discogsPrices([releaseId]);
        if (cancelled) return;
        const set = prices[releaseId] ?? null;
        const fetchedAt = new Date().toISOString();
        show(priced(set, fetchedAt));
        // Kept for later without signal. Failing to keep it doesn't make this price wrong.
        await savePrices(db, { [releaseId]: set }, fetchedAt).catch((err: unknown) =>
          console.error('Could not keep the price', err instanceof Error ? err.name : 'error'),
        );
      } catch (e) {
        if (cancelled) return;
        const message = e instanceof Error ? e.message : String(e);
        if (message === NO_SIGNAL) return noSignal();
        // A fresh price already showing stays: it's still a good price, and Discogs is asked again on Try again or a later visit.
        if (!cached) show({ ...IDLE, status: 'error', error: message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [backend, releaseId, attempt]);

  const fetchedAt = state.id === releaseId ? state.shown.fetchedAt : null;
  useEffect(() => {
    if (fetchedAt === null || releaseId === null) return;
    const check = () => {
      if (isFresh(fetchedAt, Date.now())) return;
      setState({ id: releaseId, shown: IDLE });
      if (!isOffline()) retry();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    const timer = setInterval(check, RECHECK_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchedAt, releaseId, retry]);

  // Signal back: try again if there's no price showing.
  const status = state.id === releaseId ? state.shown.status : null;
  useEffect(() => {
    if (status !== 'error') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [status, retry]);

  const shown = state.id === releaseId ? state.shown : releaseId === null ? IDLE : LOADING;
  return { ...shown, retry };
}
