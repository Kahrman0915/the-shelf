import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FoundRecord } from '@/data/backend';
import { db } from '@/data/db';
import type { ShelfRecord } from '@/data/schema';
import { sectionIdFor } from '@/domain/sections';
import { FakeBackend } from '@/test/fakeBackend';
import { BackendProvider } from './BackendContext';
import { CurrentShelfProvider } from './CurrentShelf';
import { GetReadyProvider, stopGetReady, useGetReady } from './GetReadyContext';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';
const T = '2026-01-01T00:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function want(n: number): ShelfRecord {
  return {
    id: id(n), shelfId: SHELF, status: 'wanted', wantsUpgrade: false, upgradeNote: null, artist: `Artist ${n}`, title: `Title ${n}`, label: null, catalog: null,
    year: null, format: null, sectionId: sectionIdFor(SHELF, 'jazz'), discGrade: null, sleeveGrade: null, pricePaid: null, nmEstimateLow: null, nmEstimateHigh: null,
    valueNote: null, notes: null, discogsReleaseId: null, coverPath: null, backPath: null, funFact: null, funFactSource: null, coverImageUrl: null, boughtAt: null,
    addedBy: ME, createdAt: T, updatedAt: T, deletedAt: null, importKey: null,
  };
}

const PRESSING: FoundRecord = { releaseId: 101, artist: 'A', title: 'T', label: null, catalog: null, year: null, format: null, country: null, genres: [], styles: [], thumb: null };

function Probe() {
  const { run, running, done, total, message } = useGetReady();
  return (
    <>
      <button onClick={run}>Run</button>
      <p data-testid="state">{JSON.stringify({ running, done, total, message })}</p>
    </>
  );
}

let backend: FakeBackend;

function renderProbe() {
  const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
  return render(
    <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <GetReadyProvider>
          <Probe />
        </GetReadyProvider>
      </CurrentShelfProvider>
    </BackendProvider>,
  );
}

const state = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}') as { running: boolean; done: number; total: number; message: string | null };

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Holds the second prices call until released. */
function holdSecondPrices() {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  backend.beforePrices = (call) => (call === 1 ? held : undefined);
  return () => act(release);
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.records.bulkPut([want(1), want(2)]);
  backend = new FakeBackend({});
  backend.discogsResults = [PRESSING];
});
afterEach(() => {
  delete (document as unknown as Record<string, unknown>).visibilityState;
});

describe('GetReadyContext', () => {
  it('shows progress, and a second run while one is going does nothing', async () => {
    const release = holdSecondPrices();
    renderProbe();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(state()).toEqual({ running: true, done: 1, total: 2, message: null }));
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await release();
    await waitFor(() => expect(state()).toEqual({ running: false, done: 2, total: 2, message: null }));
    expect(backend.discogsCalls).toHaveLength(2);
    expect(backend.priceCalls).toHaveLength(2);
  });

  it('says how far it got when it stops', async () => {
    backend.online = false;
    renderProbe();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(state()).toEqual({ running: false, done: 0, total: 2, message: 'Got 0 of 2 ready. Try again with signal.' }));
  });

  it('pauses while the app is in the background, and carries on on return', async () => {
    setVisibility('hidden');
    renderProbe();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(backend.discogsCalls).toHaveLength(0);
    expect(state().running).toBe(true);
    act(() => setVisibility('visible'));
    await waitFor(() => expect(state()).toEqual({ running: false, done: 2, total: 2, message: null }));
  });

  it('stopGetReady (sign-out, before the phone is cleared) waits for the run to settle and saves nothing more', async () => {
    await db.records.put(want(3));
    const release = holdSecondPrices();
    renderProbe();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(backend.priceCalls).toHaveLength(2));
    let settled = false;
    const stopping = stopGetReady().then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 20));
    // Still waiting on the prices call in flight.
    expect(settled).toBe(false);
    await release();
    await act(() => stopping);
    expect(await db.prepared.get(id(2))).toBeUndefined();
    expect(backend.discogsCalls).toHaveLength(2);
    expect(state().running).toBe(false);
    // Not stuck: staying signed in (changes still waiting), Get ready can run again.
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(state()).toEqual({ running: false, done: 3, total: 3, message: null }));
  });

  it('stopGetReady with nothing running settles at once', async () => {
    renderProbe();
    await expect(stopGetReady()).resolves.toBeUndefined();
  });

  it('stops quietly when signed out (the provider goes), with no more requests', async () => {
    await db.records.put(want(3));
    const release = holdSecondPrices();
    const view = renderProbe();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(backend.priceCalls).toHaveLength(2));
    view.unmount();
    await release();
    await new Promise((r) => setTimeout(r, 30));
    expect(backend.discogsCalls).toHaveLength(2);
    expect(await db.prepared.get(id(2))).toBeUndefined();
  });
});
