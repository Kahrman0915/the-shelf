import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import { DISCOGS_MESSAGES, NO_SIGNAL, type PriceSet } from '@/data/backend';
import { db } from '@/data/db';
import { savePrices } from '@/data/prices';
import { FakeBackend } from '@/test/fakeBackend';
import { usePrices } from './usePrices';

const ID = 394949;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const priceSet = (grades: PriceSet['grades']): PriceSet => ({ currency: 'USD', grades, fetchedAt: new Date().toISOString() });

let backend: FakeBackend;
const wrapper = ({ children }: { children: ReactNode }) => <BackendProvider backend={backend}>{children}</BackendProvider>;

beforeEach(async () => {
  await db.delete();
  await db.open();
  backend = new FakeBackend({});
});

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}

afterEach(() => {
  vi.useRealTimers();
  // Put back jsdom's own navigator.onLine.
  delete (navigator as unknown as Record<string, unknown>).onLine;
});

describe('usePrices', () => {
  it('shows a fresh cached price at once, then the one Discogs sends, and saves it', async () => {
    await savePrices(db, { [ID]: priceSet({ 'VG+': 10 }) }, new Date(Date.now() - HOUR).toISOString());
    backend.priceSets.set(ID, priceSet({ 'VG+': 22 }));
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const real = backend.discogsPrices.bind(backend);
    vi.spyOn(backend, 'discogsPrices').mockImplementation(async (ids) => {
      await gate;
      return real(ids);
    });
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.set?.grades['VG+']).toBe(10));
    expect(result.current.status).toBe('ready');
    release();
    await waitFor(() => expect(result.current.set?.grades['VG+']).toBe(22));
    expect(result.current.status).toBe('ready');
    await waitFor(async () => expect((await db.prices.get(ID))?.set?.grades['VG+']).toBe(22));
  });

  it('starts out loading when there is a release id and nothing cached', () => {
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    expect(result.current.status).toBe('loading');
  });

  it('is idle with no release id, and never asks Discogs', async () => {
    const { result } = renderHook(() => usePrices(null), { wrapper });
    expect(result.current.status).toBe('idle');
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.priceCalls).toEqual([]);
  });

  it('offline with a fresh cache keeps showing it, with its fetch time, and is not an error', async () => {
    const fetchedAt = new Date(Date.now() - HOUR).toISOString();
    await savePrices(db, { [ID]: priceSet({ NM: 30 }) }, fetchedAt);
    backend.online = false;
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toMatchObject({ status: 'ready', fetchedAt, error: null, offline: false });
    expect(result.current.set?.grades.NM).toBe(30);
  });

  it('offline with nothing cached is an error, marked offline', async () => {
    backend.online = false;
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current).toMatchObject({ offline: true, error: NO_SIGNAL, set: null });
  });

  it.each([
    ['rate-limited', DISCOGS_MESSAGES.busy],
    ['down', DISCOGS_MESSAGES.priceDown],
    ['seller-settings', DISCOGS_MESSAGES.sellerSettings],
  ] as const)('a %s failure is an error with its message', async (fail, message) => {
    backend.pricesFail = fail;
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current).toMatchObject({ error: message, offline: false });
  });

  it('retry asks Discogs again', async () => {
    backend.pricesFail = 'down';
    backend.priceSets.set(ID, priceSet({ NM: 12.81 }));
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    backend.pricesFail = null;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.set?.grades.NM).toBe(12.81);
  });

  it('is none when Discogs has no price for the release', async () => {
    backend.priceSets.set(ID, null);
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('none'));
    expect(result.current.set).toBeNull();
    expect(result.current.fetchedAt).not.toBeNull();
  });

  it('a price fetched 5 h 59 m ago drops to idle after 2 minutes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    await savePrices(db, { [ID]: priceSet({ 'VG+': 22 }) }, new Date(Date.now() - 5 * HOUR - 59 * MINUTE).toISOString());
    backend.online = false;
    setNavigatorOnline(false);
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(2 * MINUTE);
    });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'idle', set: null, fetchedAt: null, offline: true }));
    expect(backend.priceCalls).toEqual([]);
  });

  it('drops a price at exactly 6 hours, not up to a minute later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    const fetchedAt = new Date(Date.now() - 6 * HOUR + 30_000).toISOString();
    await savePrices(db, { [ID]: priceSet({ 'VG+': 22 }) }, fetchedAt);
    backend.online = false;
    setNavigatorOnline(false);
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    const expiry = Date.parse(fetchedAt) + 6 * HOUR;
    // Still showing a moment before the 6 hours are up.
    await act(async () => {
      vi.advanceTimersByTime(expiry - Date.now() - 1);
    });
    expect(result.current.status).toBe('ready');
    // Gone at 6 hours, well before the next minute check.
    await act(async () => {
      vi.advanceTimersByTime(expiry - Date.now());
    });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'idle', set: null, offline: true }));
    expect(Date.now() - expiry).toBeLessThan(MINUTE / 2);
  });

  it('a price that went stale without signal is asked for again when signal returns', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    await savePrices(db, { [ID]: priceSet({ 'VG+': 22 }) }, new Date(Date.now() - 5 * HOUR - 59 * MINUTE).toISOString());
    backend.online = false;
    setNavigatorOnline(false);
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(2 * MINUTE);
    });
    await waitFor(() => expect(result.current.status).toBe('idle'));
    backend.online = true;
    setNavigatorOnline(true);
    backend.priceSets.set(ID, priceSet({ 'VG+': 30 }));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(result.current.set?.grades['VG+']).toBe(30));
    expect(result.current.status).toBe('ready');
  });

  it('with signal, a price that goes stale is asked for again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    await savePrices(db, { [ID]: priceSet({ 'VG+': 22 }) }, new Date(Date.now() - 5 * HOUR - 59 * MINUTE).toISOString());
    backend.priceSets.set(ID, priceSet({ 'VG+': 30 }));
    let calls = 0;
    const real = backend.discogsPrices.bind(backend);
    // The first ask fails, so the stale price stays showing until the minute check finds it stale.
    vi.spyOn(backend, 'discogsPrices').mockImplementation(async (ids) => {
      calls += 1;
      if (calls === 1) throw new Error('Discogs isn’t responding. Try again.');
      return real(ids);
    });
    const { result } = renderHook(() => usePrices(ID), { wrapper });
    await waitFor(() => expect(calls).toBe(1));
    expect(result.current.set?.grades['VG+']).toBe(22);
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(2 * MINUTE);
    });
    await waitFor(() => expect(result.current.set?.grades['VG+']).toBe(30));
    expect(calls).toBe(2);
  });

  it('never shows a slow answer for the last release on the release chosen next', async () => {
    backend.priceSets.set(1, priceSet({ NM: 50 }));
    backend.priceSets.set(2, priceSet({ NM: 20 }));
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const real = backend.discogsPrices.bind(backend);
    vi.spyOn(backend, 'discogsPrices').mockImplementation(async (ids) => {
      if (ids[0] === 1) await gate;
      return real(ids);
    });
    const { result, rerender } = renderHook(({ id }) => usePrices(id), { wrapper, initialProps: { id: 1 } });
    rerender({ id: 2 });
    await waitFor(() => expect(result.current.set?.grades.NM).toBe(20));
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.set?.grades.NM).toBe(20);
  });
});
