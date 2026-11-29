import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import { CurrentShelfProvider } from '@/app/CurrentShelf';
import { UndoBar, UndoProvider } from '@/app/UndoContext';
import type { FoundRecord, PriceSet } from '@/data/backend';
import { db, sectionsFromSet } from '@/data/db';
import { readFunFactQueue } from '@/data/funFacts';
import { savePrices } from '@/data/prices';
import { KAHRMANS_NINE } from '@/domain/sections';
import { FakeBackend } from '@/test/fakeBackend';
import { PressingPriceScreen } from './PressingPriceScreen';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';
const WALTZ: FoundRecord = {
  releaseId: 3003, artist: 'Bill Evans Trio', title: 'Waltz For Debby', label: 'Riverside', catalog: 'RLP 9399', year: 1962,
  format: 'Vinyl, LP, Album, Mono', country: 'US', genres: ['Jazz'], styles: ['Cool Jazz'], thumb: 'https://i.discogs.com/w.jpg',
};
const priceSet = (grades: PriceSet['grades']): PriceSet => ({ currency: 'USD', grades, fetchedAt: new Date().toISOString() });

let backend: FakeBackend;

function renderScreen(state: unknown, search = '?q=evans') {
  const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
  return render(
    <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <UndoProvider>
          <MemoryRouter initialEntries={[{ pathname: `/price/pressing/${WALTZ.releaseId}`, search, state }]}>
            <Routes>
              <Route path="/show" element={<p>show screen</p>} />
              <Route path="/price/pressing/:releaseId" element={<PressingPriceScreen />} />
            </Routes>
          </MemoryRouter>
          <UndoBar />
        </UndoProvider>
      </CurrentShelfProvider>
    </BackendProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
  // Put back jsdom's own navigator.onLine.
  delete (navigator as unknown as Record<string, unknown>).onLine;
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.sections.bulkPut(sectionsFromSet(SHELF, KAHRMANS_NINE, '2026-01-01T00:00:00.000Z'));
  backend = new FakeBackend({});
  backend.priceSets.set(WALTZ.releaseId, priceSet({ NM: 60, 'VG+': 35.4 }));
});

describe('PressingPriceScreen', () => {
  it('prices the Discogs pressing it was sent', async () => {
    renderScreen({ found: WALTZ, buyable: true });
    expect(screen.getByText('Bill Evans Trio')).toBeInTheDocument();
    expect(screen.getByText('Waltz For Debby')).toBeInTheDocument();
    expect(await screen.findByText('$35 for VG+')).toBeInTheDocument();
    expect(screen.getByText('Riverside · RLP 9399 · 1962 · US')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to search' })).toHaveAttribute('href', '/show?q=evans');
  });

  it('Bought it makes a new arrival, offers Undo, queues a fun fact past the undo window, and goes', async () => {
    renderScreen({ found: WALTZ, buyable: true });
    await screen.findByText('$35 for VG+');
    await userEvent.type(screen.getByRole('textbox', { name: "They're asking" }), '30');
    const before = Date.now();
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    await waitFor(async () => expect(await db.records.count()).toBe(1));
    const [made] = await db.records.toArray();
    expect(made).toMatchObject({
      status: 'new_arrival', artist: 'Bill Evans Trio', title: 'Waltz For Debby', catalog: 'RLP 9399', discogsReleaseId: 3003, discGrade: 'VG+', pricePaid: 30,
    });
    expect(await screen.findByText('In New arrivals')).toBeInTheDocument();
    await waitFor(async () => expect(await readFunFactQueue(db)).toHaveLength(1));
    const [queued] = await readFunFactQueue(db);
    expect(queued.recordId).toBe(made.id);
    expect(queued.notBefore).toBeGreaterThanOrEqual(before + 9000);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Bought it' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await db.records.get(made.id))?.deletedAt).not.toBeNull());
  });

  it('has no Bought it when it is not buyable', async () => {
    renderScreen({ found: WALTZ, buyable: false });
    await screen.findByText('$35 for VG+');
    expect(screen.queryByRole('button', { name: 'Bought it' })).toBeNull();
  });

  it('without the pressing in its state, goes to the Show screen', async () => {
    renderScreen(null);
    expect(await screen.findByText('show screen')).toBeInTheDocument();
  });

  it('a price that goes stale without signal says it needs signal, with no estimate to fall back on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    await savePrices(db, { [WALTZ.releaseId]: priceSet({ 'VG+': 35.4 }) }, new Date(Date.now() - 6 * 60 * 60_000 + 30_000).toISOString());
    backend.online = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    renderScreen({ found: WALTZ, buyable: true });
    expect(await screen.findByText('$35 for VG+')).toBeInTheDocument();
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => expect(screen.queryByText('$35 for VG+')).toBeNull());
    expect(screen.getByText('Needs signal to price this.')).toBeInTheDocument();
    // Not on the shelf, so Get ready couldn't have fetched it.
    expect(screen.queryByText('Next time, tap Get ready before the sale.')).toBeNull();
  });
});
