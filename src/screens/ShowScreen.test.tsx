import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import { CurrentShelfProvider } from '@/app/CurrentShelf';
import { GetReadyProvider } from '@/app/GetReadyContext';
import { UndoBar, UndoProvider } from '@/app/UndoContext';
import type { FoundRecord } from '@/data/backend';
import { db, sectionsFromSet } from '@/data/db';
import type { ShelfRecord } from '@/data/schema';
import { PRICE_TTL_MS } from '@/domain/price';
import { KAHRMANS_NINE, sectionIdFor } from '@/domain/sections';
import { clockTime } from '@/ui/clockTime';
import { FakeBackend } from '@/test/fakeBackend';
import { ShowScreen } from './ShowScreen';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';

/** Stands in for the price routes: shows where the tap went and what it carried. */
function Landed() {
  const { pathname, search, state } = useLocation();
  return <p data-testid="landed">{JSON.stringify({ pathname, search, state })}</p>;
}

function card(releaseId: number, artist: string, title: string): FoundRecord {
  return { releaseId, artist, title, label: 'Riverside', catalog: 'RLP 9376', year: 1961, format: 'Vinyl, LP', country: 'US', genres: ['Jazz'], styles: [], thumb: null };
}

function shelved(id: string, p: Partial<ShelfRecord>): ShelfRecord {
  return {
    id, shelfId: SHELF, status: 'owned', wantsUpgrade: false, upgradeNote: null, artist: 'A', title: 'T', label: null, catalog: null, year: null, format: null,
    sectionId: sectionIdFor(SHELF, 'jazz'), discGrade: null, sleeveGrade: null, pricePaid: null, nmEstimateLow: null, nmEstimateHigh: null, valueNote: null, notes: null,
    discogsReleaseId: null, coverPath: null, backPath: null, funFact: null, funFactSource: null, coverImageUrl: null, boughtAt: null, addedBy: ME,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null, importKey: null, ...p,
  };
}

let backend = new FakeBackend({});

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
  window.dispatchEvent(new Event(value ? 'online' : 'offline'));
}

function renderShow() {
  const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
  return render(
    <BackendProvider backend={backend}>
      <CurrentShelfProvider value={shelf}>
        <GetReadyProvider>
          <UndoProvider>
            <MemoryRouter initialEntries={['/show']}>
              <Routes>
                <Route path="/show" element={<ShowScreen />} />
                <Route path="/price/*" element={<Landed />} />
              </Routes>
            </MemoryRouter>
            <UndoBar />
          </UndoProvider>
        </GetReadyProvider>
      </CurrentShelfProvider>
    </BackendProvider>,
  );
}

afterEach(() => {
  // Put back jsdom's own navigator.onLine.
  delete (navigator as unknown as Record<string, unknown>).onLine;
});

beforeEach(async () => {
  backend = new FakeBackend({});
  await db.delete();
  await db.open();
  await db.sections.bulkPut(sectionsFromSet(SHELF, KAHRMANS_NINE, '2026-01-01T00:00:00.000Z'));
});

describe('ShowScreen', () => {
  it('buying a record you don’t own puts it in New arrivals', async () => {
    renderShow();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search your records' }), 'art blakey');
    expect(await screen.findByText('Not in your collection or want list.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));

    expect(screen.getByRole('textbox', { name: 'Artist' })).toHaveValue('art blakey');
    await userEvent.clear(screen.getByRole('textbox', { name: 'Artist' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Artist' }), 'Art Blakey');
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Moanin’');
    await userEvent.click(screen.getByRole('combobox', { name: 'Section' }));
    await userEvent.click(await screen.findByRole('option', { name: /Jazz/ }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Bought it' }).at(-1)!);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('New arrival')).toBeInTheDocument();
    expect(screen.getByText('In New arrivals')).toBeInTheDocument();
    expect(await db.records.count()).toBe(1);
  });

  it('Bought it new queues the record for a fun fact', async () => {
    renderShow();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search your records' }), 'Art Blakey');
    await userEvent.click(await screen.findByRole('button', { name: 'Bought it' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Moanin’');
    await userEvent.click(screen.getByRole('combobox', { name: 'Section' }));
    await userEvent.click(await screen.findByRole('option', { name: /Jazz/ }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Bought it' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [record] = await db.records.toArray();
    await waitFor(async () => expect(JSON.parse((await db.meta.get('funFactQueue'))?.value ?? '[]')).toEqual([{ recordId: record.id, tries: 0 }]));
  });

  describe('On Discogs', () => {
    const box = () => screen.getByRole('searchbox', { name: 'Search your records' });
    const landed = () => JSON.parse(screen.getByTestId('landed').textContent ?? '{}') as { pathname: string; search: string; state: Record<string, unknown> };

    it('typing shows Yours at once and never calls Discogs', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000001', { artist: 'Bill Evans', title: 'Waltz for Debby' }));
      renderShow();
      await userEvent.type(box(), 'waltz');
      expect(await screen.findByRole('button', { name: 'Bill Evans, Waltz for Debby' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Yours' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'On Discogs' })).toBeInTheDocument();
      expect(backend.discogsCalls).toEqual([]);
    });

    it('Enter calls Discogs once, asking for 12', async () => {
      backend.discogsResults = [card(1, 'Bill Evans Trio', 'Sunday at the Village Vanguard')];
      renderShow();
      await userEvent.type(box(), 'village vanguard{Enter}');
      expect(await screen.findByText('Bill Evans Trio — Sunday at the Village Vanguard')).toBeInTheDocument();
      expect(backend.discogsCalls).toEqual(['village vanguard']);
      expect(backend.discogsPerPages).toEqual([12]);
    });

    it('the Search Discogs button searches too', async () => {
      backend.discogsResults = [card(1, 'Bill Evans Trio', 'Sunday at the Village Vanguard')];
      renderShow();
      await userEvent.type(box(), 'village vanguard');
      await userEvent.click(screen.getByRole('button', { name: 'Search Discogs' }));
      expect(await screen.findByText('Bill Evans Trio — Sunday at the Village Vanguard')).toBeInTheDocument();
      expect(backend.discogsCalls).toHaveLength(1);
    });

    it('a want: the Bill Evans Trio card is tagged Want list and opens the Bill Evans want’s price check', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000001', { status: 'wanted', artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' }));
      // The live thumbnail shows on the card but isn't kept in the browser's history.
      const found = { ...card(1, 'Bill Evans Trio', 'Sunday at the Village Vanguard'), thumb: 'https://i.discogs.com/t.jpg' };
      backend.discogsResults = [found];
      renderShow();
      await userEvent.type(box(), 'sunday{Enter}');
      const open = await screen.findByRole('button', { name: /Bill Evans Trio — Sunday at the Village Vanguard/ });
      expect(open).toHaveTextContent('Want list');
      await userEvent.click(open);
      expect(landed()).toEqual({ pathname: '/price/00000000-0000-4000-8000-000000000001', search: '?q=sunday', state: { pressing: { ...found, thumb: null } } });
    });

    it('an upgrade: tagged Upgrade, opens that record’s price check', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000002', { wantsUpgrade: true, artist: 'Miles Davis', title: 'Kind of Blue' }));
      const found = card(2, 'Miles Davis', 'Kind of Blue');
      backend.discogsResults = [found];
      renderShow();
      await userEvent.type(box(), 'kind{Enter}');
      const open = await screen.findByRole('button', { name: /Miles Davis — Kind of Blue/ });
      expect(open).toHaveTextContent('Upgrade');
      await userEvent.click(open);
      expect(landed()).toMatchObject({ pathname: '/price/00000000-0000-4000-8000-000000000002', state: { pressing: found } });
    });

    it('owned: tagged Own it, opens the pressing without Bought it', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000003', { artist: 'Art Blakey', title: 'Moanin’' }));
      const found = card(3, 'Art Blakey', 'Moanin’');
      backend.discogsResults = [found];
      renderShow();
      await userEvent.type(box(), 'moanin{Enter}');
      const open = await screen.findByRole('button', { name: /Art Blakey — Moanin’/ });
      expect(open).toHaveTextContent('Own it');
      await userEvent.click(open);
      expect(landed()).toEqual({ pathname: '/price/pressing/3', search: '?q=moanin', state: { found, buyable: false } });
    });

    it('a new arrival: tagged In New arrivals, opens the pressing without Bought it', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000004', { status: 'new_arrival', artist: 'Sonny Rollins', title: 'Saxophone Colossus' }));
      const found = card(4, 'Sonny Rollins', 'Saxophone Colossus');
      backend.discogsResults = [found];
      renderShow();
      await userEvent.type(box(), 'colossus{Enter}');
      const open = await screen.findByRole('button', { name: /Sonny Rollins — Saxophone Colossus/ });
      expect(open).toHaveTextContent('In New arrivals');
      await userEvent.click(open);
      expect(landed()).toMatchObject({ pathname: '/price/pressing/4', state: { found, buyable: false } });
    });

    it('nothing on the shelf: no tag, opens the pressing with Bought it', async () => {
      const found = { ...card(5, 'John Coltrane', 'Blue Train'), thumb: 'https://i.discogs.com/t.jpg' };
      backend.discogsResults = [found];
      renderShow();
      await userEvent.type(box(), 'blue train{Enter}');
      const open = await screen.findByRole('button', { name: /John Coltrane — Blue Train/ });
      expect(open).not.toHaveTextContent(/Own it|Want list|Upgrade|In New arrivals/);
      await userEvent.click(open);
      expect(landed()).toEqual({ pathname: '/price/pressing/5', search: '?q=blue%20train', state: { found: { ...found, thumb: null }, buyable: true } });
    });

    it('a slow answer for the old words never shows under the new words', async () => {
      let release: (r: FoundRecord[]) => void = () => {};
      const slow = new Promise<FoundRecord[]>((resolve) => (release = resolve));
      const real = backend.searchDiscogs.bind(backend);
      backend.searchDiscogs = (q, opts) => (q === 'alpha' ? slow : real(q, opts));
      backend.discogsResults = [card(7, 'Beta Band', 'Beta Record')];
      renderShow();
      await userEvent.type(box(), 'alpha{Enter}');
      await userEvent.clear(box());
      await userEvent.type(box(), 'beta{Enter}');
      expect(await screen.findByText('Beta Band — Beta Record')).toBeInTheDocument();
      release([card(6, 'Alpha Group', 'Alpha Record')]);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText('Alpha Group — Alpha Record')).toBeNull();
      expect(screen.getByText('Beta Band — Beta Record')).toBeInTheDocument();
    });

    it('an answer is hidden while the box holds other words', async () => {
      backend.discogsResults = [card(7, 'Beta Band', 'Beta Record')];
      renderShow();
      await userEvent.type(box(), 'beta{Enter}');
      expect(await screen.findByText('Beta Band — Beta Record')).toBeInTheDocument();
      await userEvent.type(box(), ' band');
      expect(screen.queryByText('Beta Band — Beta Record')).toBeNull();
    });

    it('offline: says it needs signal in place of the button', async () => {
      setOnline(false);
      renderShow();
      await userEvent.type(box(), 'blue train');
      expect(await screen.findByText('Needs signal to search Discogs.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Search Discogs' })).toBeNull();
      expect(backend.discogsCalls).toEqual([]);
    });

    it('Not here? Bought it opens the sheet with the Discogs results still showing', async () => {
      backend.discogsResults = [card(5, 'John Coltrane', 'Blue Train')];
      renderShow();
      await userEvent.type(box(), 'blue train{Enter}');
      await screen.findByText('John Coltrane — Blue Train');
      await userEvent.click(screen.getByRole('button', { name: 'Not here? Bought it' }));
      expect(await screen.findByRole('textbox', { name: 'Artist' })).toHaveValue('blue train');
      expect(screen.getByText('Data provided by Discogs')).toBeInTheDocument();
    });

    it('Not here? Bought it is there before Discogs is searched, under Yours', async () => {
      await db.records.put(shelved('00000000-0000-4000-8000-000000000001', { artist: 'Bill Evans', title: 'Waltz for Debby' }));
      renderShow();
      await userEvent.type(box(), 'waltz');
      await screen.findByRole('button', { name: 'Bill Evans, Waltz for Debby' });
      expect(screen.getByRole('button', { name: 'Not here? Bought it' })).toBeInTheDocument();
    });

    it('Data provided by Discogs sits under the results, linked to the Discogs search page', async () => {
      backend.discogsResults = [card(5, 'John Coltrane', 'Blue Train')];
      renderShow();
      await userEvent.type(box(), 'blue train{Enter}');
      const credit = await screen.findByRole('link', { name: 'Data provided by Discogs' });
      expect(credit).toHaveAttribute('href', 'https://www.discogs.com/search/?q=blue%20train&type=release');
      expect(credit).toHaveAttribute('target', '_blank');
      expect(credit).toHaveAttribute('rel', 'noopener');
      const cardEl = screen.getByText('John Coltrane — Blue Train');
      expect(cardEl.compareDocumentPosition(credit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('with nothing anywhere, today’s line and Bought it stay', async () => {
      renderShow();
      await userEvent.type(box(), 'art blakey');
      expect(await screen.findByText('Not in your collection or want list.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Bought it' })).toBeInTheDocument();
    });
  });
  describe('the get-ready line', () => {
    it('reads Not ready, then how far it has got, then how long it lasts', async () => {
      await db.records.bulkPut([
        shelved('w1', { status: 'wanted', artist: 'John Coltrane', title: 'Ascension' }),
        shelved('u1', { wantsUpgrade: true, artist: 'Bill Evans', title: 'Explorations' }),
      ]);
      backend.discogsResults = [card(2001, 'John Coltrane', 'Ascension')];
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      backend.beforePrices = (call) => (call === 1 ? held : undefined);
      renderShow();
      expect(await screen.findByText('Not ready for the sale')).toBeInTheDocument();
      expect(screen.queryByText('Get ready for the sale')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Get ready' }));
      expect(await screen.findByText('Getting ready… 1 of 2')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Get ready' })).toBeNull();
      await act(async () => release());
      await waitFor(async () => expect(await db.prepared.count()).toBe(2));
      const earliest = Math.min(...(await db.prepared.toArray()).map((p) => Date.parse(p.fetchedAt)));
      expect(await screen.findByText(`Ready until ${clockTime(new Date(earliest + PRICE_TTL_MS).toISOString())} · 2 wants`)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Get ready' })).toBeNull();
    });

    it('is not there with an empty want list', async () => {
      await db.records.put(shelved('o1', { artist: 'Owned', title: 'Only' }));
      renderShow();
      await screen.findByRole('heading', { name: 'At the show' });
      expect(screen.queryByText('Not ready for the sale')).toBeNull();
      // Proof the line is listening: a want brings it, and with the want gone it goes again.
      await db.records.put(shelved('w1', { status: 'wanted', artist: 'John Coltrane', title: 'Ascension' }));
      expect(await screen.findByText('Not ready for the sale')).toBeInTheDocument();
      await db.records.delete('w1');
      await waitFor(() => expect(screen.queryByText('Not ready for the sale')).toBeNull());
      expect(screen.queryByRole('button', { name: 'Get ready' })).toBeNull();
    });
  });
});
