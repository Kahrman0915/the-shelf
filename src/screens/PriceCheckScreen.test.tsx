import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import { CurrentShelfProvider } from '@/app/CurrentShelf';
import { UndoBar, UndoProvider } from '@/app/UndoContext';
import { db, sectionsFromSet } from '@/data/db';
import { readFunFactQueue } from '@/data/funFacts';
import type { ShelfRecord } from '@/data/schema';
import type { FoundRecord, PriceSet } from '@/data/backend';
import { KAHRMANS_NINE, sectionIdFor } from '@/domain/sections';
import { FakeBackend } from '@/test/fakeBackend';
import { PriceCheckScreen } from './PriceCheckScreen';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';
const ID = '00000000-0000-4000-8000-000000000009';

function record(p: Partial<ShelfRecord> = {}): ShelfRecord {
  return {
    id: ID, shelfId: SHELF, status: 'wanted', wantsUpgrade: false, upgradeNote: null,
    artist: 'John Coltrane', title: 'Ascension', label: null, catalog: null, year: 1966, format: null,
    sectionId: sectionIdFor(SHELF, 'jazz'), discGrade: null, sleeveGrade: null, pricePaid: null, nmEstimateLow: 40, nmEstimateHigh: 60,
    valueNote: null, notes: null, discogsReleaseId: null, coverPath: null, backPath: null, funFact: null, funFactSource: null, coverImageUrl: null, boughtAt: null, addedBy: ME,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null, importKey: null, ...p,
  };
}

const ASCENSION: FoundRecord = {
  releaseId: 2001, artist: 'John Coltrane', title: 'Ascension', label: 'Impulse!', catalog: 'A-95', year: 1965,
  format: 'Vinyl, LP, Album, Mono', country: 'US', genres: ['Jazz'], styles: [], thumb: null,
};
const priceSet = (grades: PriceSet['grades']): PriceSet => ({ currency: 'USD', grades, fetchedAt: new Date().toISOString() });

let backend: FakeBackend;

function renderPrice(search = '', state?: unknown) {
  const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
  return render(
    <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <UndoProvider>
          <MemoryRouter initialEntries={[{ pathname: `/price/${ID}`, search, state }]}>
            <Routes>
              <Route path="/price/:id" element={<PriceCheckScreen />} />
            </Routes>
          </MemoryRouter>
          <UndoBar />
        </UndoProvider>
      </CurrentShelfProvider>
    </BackendProvider>,
  );
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.sections.bulkPut(sectionsFromSet(SHELF, KAHRMANS_NINE, '2026-01-01T00:00:00.000Z'));
  backend = new FakeBackend({});
  backend.discogsResults = [ASCENSION];
  backend.priceSets.set(2001, priceSet({ NM: 40, 'VG+': 25 }));
});

describe('PriceCheckScreen', () => {
  it('from=record Back goes back through history: Want list, record, price, Back, Back ends on the Want list', async () => {
    await db.records.put(record());
    const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
    function RecordStub() {
      const navigate = useNavigate();
      return (
        <div>
          <p>record page</p>
          <button onClick={() => navigate(-1)}>record back</button>
          <Link to={`/price/${ID}?from=record`}>Check price</Link>
        </div>
      );
    }
    render(
      <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <UndoProvider>
          <MemoryRouter initialEntries={['/want']}>
            <Routes>
              <Route path="/want" element={<Link to={`/record/${ID}`}>open record</Link>} />
              <Route path="/record/:id" element={<RecordStub />} />
              <Route path="/price/:id" element={<PriceCheckScreen />} />
            </Routes>
          </MemoryRouter>
        </UndoProvider>
      </CurrentShelfProvider>
      </BackendProvider>,
    );
    await userEvent.click(await screen.findByRole('link', { name: 'open record' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Check price' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await userEvent.click(await screen.findByRole('button', { name: 'record back' }));
    expect(await screen.findByRole('link', { name: 'open record' })).toBeInTheDocument();
  });

  it('from=record opened directly, Back goes to the record', async () => {
    await db.records.put(record());
    const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
    render(
      <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <UndoProvider>
          <MemoryRouter initialEntries={[`/price/${ID}?from=record`]}>
            <Routes>
              <Route path="/record/:id" element={<p>record page</p>} />
              <Route path="/price/:id" element={<PriceCheckScreen />} />
            </Routes>
          </MemoryRouter>
        </UndoProvider>
      </CurrentShelfProvider>
      </BackendProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByText('record page')).toBeInTheDocument();
  });

  it('otherwise Back to search keeps the search', async () => {
    await db.records.put(record());
    renderPrice('?q=trane');
    expect(await screen.findByRole('link', { name: 'Back to search' })).toHaveAttribute('href', '/show?q=trane');
  });

  it('Bought it on a want moves it to New arrivals and queues a fun fact held past the undo window', async () => {
    await db.records.put(record());
    renderPrice();
    const before = Date.now();
    await userEvent.click(await screen.findByRole('button', { name: 'Bought it' }));
    await waitFor(async () => expect((await db.records.get(ID))?.status).toBe('new_arrival'));
    await waitFor(async () => expect(await readFunFactQueue(db)).toHaveLength(1));
    const [queued] = await readFunFactQueue(db);
    expect(queued.recordId).toBe(ID);
    expect(queued.notBefore).toBeGreaterThanOrEqual(before + 9000);
  });

  it('says what Bought it logs, with the price paid only while I keep track of it', async () => {
    await db.records.put(record({ discogsReleaseId: 2001 }));
    const first = renderPrice();
    await userEvent.type(await screen.findByLabelText(/They're asking/), '20');
    expect(await screen.findByText('Logs VG+ · $20 paid')).toBeInTheDocument();
    first.unmount();
    await db.members.put({ shelfId: SHELF, userId: ME, role: 'owner', displayName: 'Kahrman', tracksSpending: false });
    renderPrice();
    await userEvent.type(await screen.findByLabelText(/They're asking/), '20');
    expect(await screen.findByText('Logs VG+')).toBeInTheDocument();
    expect(screen.queryByText(/paid/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    await waitFor(async () => expect((await db.records.get(ID))?.status).toBe('new_arrival'));
    expect((await db.records.get(ID))?.pricePaid).toBeNull();
  });

  it('Bought it on an upgrade logs it and queues no fun fact', async () => {
    await db.records.put(record({ status: 'owned', wantsUpgrade: true, upgradeNote: 'Mono', discGrade: 'VG' }));
    renderPrice();
    await userEvent.click(await screen.findByRole('button', { name: 'Bought it' }));
    await waitFor(async () => expect((await db.records.get(ID))?.wantsUpgrade).toBe(false));
    expect((await db.records.get(ID))?.status).toBe('owned');
    expect(await readFunFactQueue(db)).toEqual([]);
  });

  it('a want with no pressing asks which one; Bought it after picking keeps the pressing, and Undo puts the old facts back', async () => {
    await db.records.put(record({ label: null, catalog: null, year: 1966, format: null, discogsReleaseId: null }));
    renderPrice();
    await userEvent.click(await screen.findByRole('button', { name: /1965 · Impulse! · A-95/ }));
    expect(await screen.findByText('$25 for VG+')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: "They're asking" }), '20');
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    await waitFor(async () => expect((await db.records.get(ID))?.status).toBe('new_arrival'));
    expect(await db.records.get(ID)).toMatchObject({
      discGrade: 'VG+', pricePaid: 20, label: 'Impulse!', catalog: 'A-95', year: 1965, format: 'Vinyl, LP, Album, Mono', discogsReleaseId: 2001,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await db.records.get(ID))?.status).toBe('wanted'));
    expect(await db.records.get(ID)).toMatchObject({ label: null, catalog: null, year: 1966, format: null, discogsReleaseId: null, pricePaid: null });
  });

  it('prices the pressing it was sent from the Show screen at once', async () => {
    await db.records.put(record());
    renderPrice('', { pressing: ASCENSION });
    expect(await screen.findByText('$25 for VG+')).toBeInTheDocument();
    expect(screen.getByText('Impulse! · A-95 · 1965 · US')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Which pressing is this?' })).toBeNull();
  });

  it('a record linked to a Discogs pressing prices it at once', async () => {
    await db.records.put(record({ label: 'Impulse!', catalog: 'AS-95', year: 1966, discogsReleaseId: 2001 }));
    renderPrice();
    expect(await screen.findByText('$25 for VG+')).toBeInTheDocument();
    expect(screen.getByText('Impulse! · AS-95 · 1966')).toBeInTheDocument();
    expect(backend.priceCalls).toEqual([[2001]]);
  });
});
