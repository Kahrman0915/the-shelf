import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import type { FoundRecord, PressingQuery } from '@/data/backend';
import { db } from '@/data/db';
import { savePrepared } from '@/data/prices';
import { FakeBackend } from '@/test/fakeBackend';
import { usePressings } from './usePressings';

const RECORD = '00000000-0000-4000-8000-000000000009';
const pressing = (p: Partial<FoundRecord>): FoundRecord => ({
  releaseId: 1, artist: 'Bill Evans Trio', title: 'Sunday At The Village Vanguard', label: 'Riverside', catalog: 'RLP 9376', year: 1961,
  format: 'Vinyl, LP, Album, Mono', country: 'US', genres: ['Jazz'], styles: [], thumb: 'https://i.discogs.com/t.jpg', ...p,
});
const MONO = pressing({ releaseId: 1 });
const STEREO = pressing({ releaseId: 2, catalog: 'RS 9376', year: 1965, format: 'Vinyl, LP, Album, Stereo' });
const QUERY: PressingQuery = { artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' };

let backend: FakeBackend;
const wrapper = ({ children }: { children: ReactNode }) => <BackendProvider backend={backend}>{children}</BackendProvider>;

beforeEach(async () => {
  await db.delete();
  await db.open();
  backend = new FakeBackend({});
  backend.discogsResults = [MONO, STEREO];
});

describe('usePressings', () => {
  it('online, searches Discogs by artist and title for 12 pressings', async () => {
    const search = vi.spyOn(backend, 'searchDiscogs');
    const { result } = renderHook(() => usePressings(QUERY, RECORD), { wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(search).toHaveBeenCalledWith(QUERY, { perPage: 12 });
    expect(result.current.pressings.map((p) => p.releaseId)).toEqual([1, 2]);
    expect(result.current.pressings[0].thumb).toBe('https://i.discogs.com/t.jpg');
    expect(result.current.offline).toBe(false);
  });

  it('online, a catalog number goes with the search', async () => {
    const { result } = renderHook(() => usePressings({ ...QUERY, catno: 'RLP 9376' }, RECORD), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(backend.discogsCalls).toEqual([{ ...QUERY, catno: 'RLP 9376' }]);
  });

  it('offline, lists the pressings fetched ahead, filtered by catalog number on the phone', async () => {
    await savePrepared(db, { recordId: RECORD, pressings: [MONO, STEREO], fetchedAt: new Date().toISOString() });
    backend.online = false;
    const { result } = renderHook(() => usePressings({ ...QUERY, catno: 'rlp9376' }, RECORD), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.pressings.map((p) => p.releaseId)).toEqual([1]);
    expect(result.current.pressings[0].thumb).toBeNull();
    expect(result.current.offline).toBe(true);
  });

  it('offline, an empty list fetched ahead (a linked record Discogs found nothing for) is ready with no pressings', async () => {
    await savePrepared(db, { recordId: RECORD, pressings: [], fetchedAt: new Date().toISOString() });
    backend.online = false;
    const { result } = renderHook(() => usePressings(QUERY, RECORD), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.pressings).toEqual([]);
    expect(result.current.offline).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('offline with nothing fetched ahead is an error, marked offline', async () => {
    backend.online = false;
    const { result } = renderHook(() => usePressings(QUERY, RECORD), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.offline).toBe(true);
    expect(result.current.pressings).toEqual([]);
  });

  it('a Discogs failure is an error with its message', async () => {
    backend.discogsFails = 'down';
    const { result } = renderHook(() => usePressings(QUERY, null), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toMatch(/Discogs isn’t responding/);
    expect(result.current.offline).toBe(false);
  });

  it('ignores a slow first answer that arrives after the query changed', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(backend, 'searchDiscogs').mockImplementation(async (q) => {
      if (typeof q !== 'string' && q.catno === undefined) {
        await gate;
        return [STEREO];
      }
      return [MONO];
    });
    const { result, rerender } = renderHook(({ q }) => usePressings(q, RECORD), { wrapper, initialProps: { q: QUERY } });
    rerender({ q: { ...QUERY, catno: 'RLP 9376' } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.pressings.map((p) => p.releaseId)).toEqual([1]);
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.pressings.map((p) => p.releaseId)).toEqual([1]);
  });
});
