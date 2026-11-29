import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { CurrentShelfProvider } from '@/app/CurrentShelf';
import { db, sectionsFromSet } from '@/data/db';
import { FUN_FACT_NONE_PREFIX, wantFunFact } from '@/data/funFacts';
import type { ShelfRecord } from '@/data/schema';
import { holdTable } from '@/test/holdTable';
import { RecordScreen } from './RecordScreen';
import { KAHRMANS_NINE, sectionIdFor } from '@/domain/sections';

const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ME = '11111111-1111-4111-8111-111111111111';
const MEGAN = '22222222-2222-4222-8222-222222222222';
const ID = '00000000-0000-4000-8000-000000000009';

function record(p: Partial<ShelfRecord> = {}): ShelfRecord {
  return {
    id: ID, shelfId: SHELF, status: 'owned', wantsUpgrade: false, upgradeNote: null,
    artist: 'John Coltrane', title: 'Ascension', label: 'Impulse!', catalog: null, year: 1966, format: null,
    sectionId: sectionIdFor(SHELF, 'jazz'), discGrade: 'Sealed', sleeveGrade: null, pricePaid: null, nmEstimateLow: null, nmEstimateHigh: null,
    valueNote: null, notes: null, discogsReleaseId: null, coverPath: null, backPath: null, funFact: null, funFactSource: null, coverImageUrl: null, boughtAt: null, addedBy: ME,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', deletedAt: null, importKey: null, ...p,
  };
}

function renderRecord(id = ID) {
  const shelf = { shelfId: SHELF, userId: ME, email: 'k@example.com', signOut: async () => null, signOutAndDelete: async () => {} };
  return render(
    <CurrentShelfProvider value={shelf}>
      <MemoryRouter initialEntries={[`/record/${id}`]}>
        <Routes>
          <Route path="/record/:id" element={<RecordScreen />} />
          <Route path="/record/:id/edit" element={<p>Edit page</p>} />
          <Route path="/arrivals" element={<p>Arrivals page</p>} />
        </Routes>
      </MemoryRouter>
    </CurrentShelfProvider>,
  );
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.sections.bulkPut(sectionsFromSet(SHELF, KAHRMANS_NINE, '2026-01-01T00:00:00.000Z'));
  await db.members.bulkPut([
    { shelfId: SHELF, userId: ME, role: 'owner', displayName: 'Kahrman', tracksSpending: true },
    { shelfId: SHELF, userId: MEGAN, role: 'member', displayName: 'Megan', tracksSpending: true },
  ]);
});

describe('RecordScreen', () => {
  it('shows the poster, artist, title and the meta line', async () => {
    await db.records.put(record());
    renderRecord();
    expect(await screen.findByRole('img', { name: 'Poster for John Coltrane, Ascension' })).toBeInTheDocument();
    expect(screen.getByText('John Coltrane')).toBeInTheDocument();
    expect(screen.getByText('Ascension', { selector: 'div' })).toBeInTheDocument();
    expect(screen.getByText('1966 · Impulse!')).toBeInTheDocument();
  });

  it('shows the grades, with not graded for a missing one', async () => {
    await db.records.put(record());
    renderRecord();
    expect(await screen.findByText('Sealed')).toBeInTheDocument();
    expect(screen.getByText('not graded')).toBeInTheDocument();
    expect(screen.getByText('Disc')).toBeInTheDocument();
    expect(screen.getByText('Sleeve')).toBeInTheDocument();
  });

  it('shows my rating and the other members’ ratings', async () => {
    await db.records.put(record());
    await db.ratings.put({ recordId: ID, userId: ME, value: 4, updatedAt: 'x' });
    renderRecord();
    expect(await screen.findByText('Megan · Unplayed')).toBeInTheDocument();
    expect(screen.getByText('Your rating')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '4 of 5, Love it' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('Kahrman · Unplayed')).not.toBeInTheDocument();
  });

  it('shows Paid only when the price is known', async () => {
    await db.records.put(record({ pricePaid: 15 }));
    const first = renderRecord();
    expect(await screen.findByText('Paid $15')).toBeInTheDocument();
    first.unmount();
    await db.records.put(record({ pricePaid: null }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByText(/Paid/)).not.toBeInTheDocument();
  });

  it('hides Paid when I don’t keep track of what I paid, and the price stays saved', async () => {
    await db.members.update([SHELF, ME], { tracksSpending: false });
    await db.records.put(record({ pricePaid: 15 }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByText(/Paid/)).not.toBeInTheDocument();
    expect((await db.records.get(ID))?.pricePaid).toBe(15);
  });

  it('says so for a record on another shelf or one that was deleted', async () => {
    await db.records.put(record({ shelfId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }));
    const first = renderRecord();
    expect(await screen.findByText('That record isn’t on this phone.')).toBeInTheDocument();
    first.unmount();
    await db.records.put(record({ deletedAt: '2026-02-01T00:00:00.000Z' }));
    renderRecord();
    expect(await screen.findByText('That record isn’t on this phone.')).toBeInTheDocument();
  });

  it('the confirmation names the record’s section, or the catch-all while its own isn’t on the phone yet', async () => {
    await db.records.put(record({ status: 'new_arrival', sectionId: '0f0f0f0f-0000-0000-0000-000000000000' }));
    renderRecord();
    await userEvent.click(await screen.findByRole('radio', { name: '5 of 5, Desert island' }));
    expect(await screen.findByText(/On the shelf · Miscellaneous$/)).toBeInTheDocument();
  });

  it('draws the poster only once the sections are in, so it never shows the wrong colour first', async () => {
    await db.records.put(record({ sectionId: sectionIdFor(SHELF, 'rock') }));
    const release = holdTable(db, db.sections);
    renderRecord();
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole('img', { name: /^Poster for/ })).toBeNull();
    await release();
    const poster = await screen.findByRole('img', { name: /^Poster for John Coltrane/ });
    const fills = [...poster.querySelectorAll('circle')].map((c) => c.getAttribute('fill'));
    expect(fills).toContain('var(--section-rock)');
    expect(fills).not.toContain('var(--section-misc)');
  });

  it('rating a new arrival puts it on the shelf', async () => {
    await db.records.put(record({ status: 'new_arrival', sectionId: sectionIdFor(SHELF, 'jazz') }));
    renderRecord();
    await userEvent.click(await screen.findByRole('radio', { name: '4 of 5, Love it' }));
    expect(await screen.findByText('Love it · On the shelf · Jazz / big band')).toBeInTheDocument();
    expect((await db.records.get(ID))?.status).toBe('owned');
    const sent = await db.outbox.toArray();
    expect(sent.filter((p) => p.kind === 'rating.set')).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('changing a rating on a shelved record just confirms the word', async () => {
    await db.records.put(record({ status: 'owned' }));
    renderRecord();
    await userEvent.click(await screen.findByRole('radio', { name: '3 of 5, Good' }));
    expect(await screen.findByText('Good')).toBeInTheDocument();
    expect(screen.queryByText(/On the shelf/)).not.toBeInTheDocument();
  });

  it('a want has no rating control', async () => {
    await db.records.put(record({ status: 'wanted' }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByText('Your rating')).not.toBeInTheDocument();
  });

  it('Check price · Bought it shows for a want and an upgrade, not a plain owned record', async () => {
    await db.records.put(record({ status: 'wanted' }));
    const view = renderRecord();
    const link = await screen.findByRole('link', { name: 'Check price · Bought it' });
    expect(link).toHaveAttribute('href', `/price/${ID}?from=record`);
    view.unmount();

    await db.records.put(record({ status: 'owned', wantsUpgrade: true }));
    const again = renderRecord();
    expect(await screen.findByRole('link', { name: 'Check price · Bought it' })).toBeInTheDocument();
    again.unmount();

    await db.records.put(record({ status: 'owned', wantsUpgrade: false }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByRole('link', { name: 'Check price · Bought it' })).not.toBeInTheDocument();
  });

  it('Didn’t buy it asks first', async () => {
    await db.records.put(record({ status: 'new_arrival', title: 'Moanin’' }));
    renderRecord();
    await userEvent.click(await screen.findByRole('button', { name: 'Didn’t buy it' }));
    expect(await screen.findByText('Remove Moanin’ from New arrivals?')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect((await db.records.get(ID))?.deletedAt).toBeNull();
    expect(await db.outbox.count()).toBe(0);

    await userEvent.click(screen.getByRole('button', { name: 'Didn’t buy it' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove it' }));
    expect(await screen.findByText('Arrivals page')).toBeInTheDocument();
    expect((await db.records.get(ID))?.deletedAt).not.toBeNull();
  });

  it('Edit opens the edit screen', async () => {
    await db.records.put(record());
    renderRecord();
    await userEvent.click(await screen.findByRole('link', { name: 'Edit' }));
    expect(await screen.findByText('Edit page')).toBeInTheDocument();
  });

  it('shows the fun fact and its source host', async () => {
    const source = 'https://en.wikipedia.org/wiki/Ascension_(John_Coltrane_album)';
    await db.records.put(record({ notes: 'Both takes.', funFact: 'Recorded in a single day in June 1965.', funFactSource: source }));
    renderRecord();
    expect(await screen.findByText('Recorded in a single day in June 1965.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Source: en.wikipedia.org' });
    expect(link).toHaveAttribute('href', source);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // After the notes.
    expect(screen.getByText('Both takes.').compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no Source line without a source', async () => {
    await db.records.put(record({ funFact: 'Recorded in a single day in June 1965.' }));
    renderRecord();
    expect(await screen.findByText('Recorded in a single day in June 1965.')).toBeInTheDocument();
    expect(screen.queryByText(/Source:/)).not.toBeInTheDocument();
  });

  it('shows the Discogs credit for a Discogs record', async () => {
    await db.records.put(record({ discogsReleaseId: 1234567 }));
    renderRecord();
    const link = await screen.findByRole('link', { name: 'Data provided by Discogs' });
    expect(link).toHaveAttribute('href', 'https://www.discogs.com/release/1234567');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).not.toContain('nofollow');
  });

  it('no Discogs credit otherwise', async () => {
    await db.records.put(record({ discogsReleaseId: null }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByText('Data provided by Discogs')).not.toBeInTheDocument();
  });

  it('Didn’t buy it is not offered on shelved records', async () => {
    await db.records.put(record({ status: 'owned' }));
    renderRecord();
    await screen.findByRole('heading', { name: 'John Coltrane' });
    expect(screen.queryByRole('button', { name: 'Didn’t buy it' })).not.toBeInTheDocument();
  });
  describe('fun fact', () => {
    it('shows Finding a fun fact… and no button while queued', async () => {
      await db.records.put(record());
      await wantFunFact(db, ID);
      renderRecord();
      expect(await screen.findByRole('status')).toHaveTextContent('Finding a fun fact…');
      expect(screen.queryByRole('button', { name: 'Find a fun fact' })).not.toBeInTheDocument();
    });

    it('offers a button when idle, and tapping it queues the record', async () => {
      await db.records.put(record());
      renderRecord();
      const button = await screen.findByRole('button', { name: 'Find a fun fact' });
      expect(button).toHaveClass('h-12');
      await userEvent.click(button);
      expect(await screen.findByText('Finding a fun fact…')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Find a fun fact' })).not.toBeInTheDocument();
      expect(JSON.parse((await db.meta.get('funFactQueue'))!.value)).toEqual([{ recordId: ID, tries: 0 }]);
    });

    it('says none was found, with the button to try again', async () => {
      await db.records.put(record());
      await db.meta.put({ key: `${FUN_FACT_NONE_PREFIX}${ID}`, value: 'true' });
      renderRecord();
      expect(await screen.findByText('Claude couldn’t find one with a source.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Find a fun fact' })).toBeInTheDocument();
    });

    it('says Claude couldn’t be reached after both tries failed, with the button to try again', async () => {
      await db.records.put(record());
      await db.meta.put({ key: `funFactFailed:${ID}`, value: 'true' });
      renderRecord();
      expect(await screen.findByText('Couldn’t reach Claude. Try again later.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Find a fun fact' }));
      expect(await screen.findByText('Finding a fun fact…')).toBeInTheDocument();
      expect(screen.queryByText('Couldn’t reach Claude. Try again later.')).not.toBeInTheDocument();
    });

    it('shows a stored fact as before, with no button', async () => {
      await db.records.put(record({ funFact: 'Recorded in one session.', funFactSource: 'https://example.com/a' }));
      renderRecord();
      expect(await screen.findByText('Recorded in one session.')).toBeInTheDocument();
      expect(screen.getByText('Source: example.com')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Find a fun fact' })).not.toBeInTheDocument();
    });
  });
});
