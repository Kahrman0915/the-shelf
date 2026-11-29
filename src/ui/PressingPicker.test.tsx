import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import type { FoundRecord } from '@/data/backend';
import { db } from '@/data/db';
import { savePrepared } from '@/data/prices';
import { FakeBackend } from '@/test/fakeBackend';
import { PressingPicker } from './PressingPicker';

const RECORD = '00000000-0000-4000-8000-000000000009';
const pressing = (p: Partial<FoundRecord>): FoundRecord => ({
  releaseId: 1, artist: 'Bill Evans Trio', title: 'Sunday At The Village Vanguard', label: 'Riverside', catalog: 'RLP 9376', year: 1961,
  format: 'Vinyl, LP, Album, Mono', country: 'US', genres: ['Jazz'], styles: [], thumb: 'https://i.discogs.com/t.jpg', ...p,
});
const MONO = pressing({ releaseId: 1 });
const STEREO = pressing({ releaseId: 2, catalog: 'RS 9376', year: 1965, format: 'Vinyl, LP, Album, Stereo', thumb: null });
const QUERY = { artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' };

let backend: FakeBackend;
function setup(recordId: string | null = RECORD) {
  const onPick = vi.fn();
  const { container } = render(
    <BackendProvider backend={backend}>
      <PressingPicker query={QUERY} recordId={recordId} onPick={onPick} />
    </BackendProvider>,
  );
  return { onPick, container };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  backend = new FakeBackend({});
  backend.discogsResults = [MONO, STEREO];
});

describe('PressingPicker', () => {
  it('lists the pressings Discogs has, with the credit linked to the search', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Which pressing is this?' })).toBeInTheDocument();
    const mono = await screen.findByRole('button', { name: /1961 · Riverside · RLP 9376/ });
    expect(mono).toHaveTextContent('Vinyl, LP, Album, Mono · US');
    expect(screen.getByRole('button', { name: /1965 · Riverside · RS 9376/ })).toBeInTheDocument();
    const credit = screen.getByRole('link', { name: 'Data provided by Discogs' });
    expect(credit).toHaveAttribute('href', `https://www.discogs.com/search/?q=${encodeURIComponent('Bill Evans Sunday at the Village Vanguard')}&type=release`);
    expect(credit).toHaveAttribute('target', '_blank');
    expect(credit).toHaveAttribute('rel', 'noopener');
  });

  it('shows a live thumbnail when Discogs sent one', async () => {
    const { container } = setup();
    await screen.findByRole('button', { name: /RLP 9376/ });
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://i.discogs.com/t.jpg');
  });

  it('tapping a row picks that pressing', async () => {
    const { onPick } = setup();
    await userEvent.click(await screen.findByRole('button', { name: /RS 9376/ }));
    expect(onPick).toHaveBeenCalledWith(STEREO);
  });

  it('searches again with the catalog number on Enter, not per keystroke', async () => {
    setup();
    await screen.findByRole('button', { name: /RLP 9376/ });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Catalog number' }), 'RLP 9376');
    expect(backend.discogsCalls).toHaveLength(1);
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(backend.discogsCalls).toEqual([QUERY, { ...QUERY, catno: 'RLP 9376' }]));
  });

  it('offline, lists the pressings fetched ahead with no thumbnails, and the box filters them', async () => {
    await savePrepared(db, { recordId: RECORD, pressings: [MONO, STEREO], fetchedAt: new Date().toISOString() });
    backend.online = false;
    const { container } = setup();
    await screen.findByRole('button', { name: /RLP 9376/ });
    expect(screen.getByRole('button', { name: /RS 9376/ })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Catalog number' }), 'rs9376{Enter}');
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /RLP 9376/ })).toBeNull());
    expect(screen.getByRole('button', { name: /RS 9376/ })).toBeInTheDocument();
  });

  it('offline with nothing fetched ahead for a want says so, and to get ready next time', async () => {
    backend.online = false;
    setup();
    expect(await screen.findByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
  });

  it('offline for a pressing not on the shelf says only that it needs signal', async () => {
    backend.online = false;
    setup(null);
    expect(await screen.findByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.queryByText('Next time, tap Get ready before the sale.')).toBeNull();
  });

  it('a Discogs failure shows its message', async () => {
    backend.discogsFails = 'rate-limited';
    setup();
    expect(await screen.findByText('Too many searches at once. Wait a minute and try again.')).toBeInTheDocument();
  });
});
