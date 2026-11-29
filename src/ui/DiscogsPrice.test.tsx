import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import type { PriceSet } from '@/data/backend';
import { db } from '@/data/db';
import { savePrices } from '@/data/prices';
import type { Grade } from '@/domain/grades';
import { FakeBackend } from '@/test/fakeBackend';
import { DiscogsPrice } from './DiscogsPrice';

const ID = 394949;
const ALL: PriceSet['grades'] = { M: 41.2, NM: 34, 'VG+': 21.6, VG: 12, 'G+': 6, G: 2.1, P: 0.46 };
const priceSet = (grades: PriceSet['grades'], currency = 'USD'): PriceSet => ({ currency, grades, fetchedAt: new Date().toISOString() });

let backend: FakeBackend;
function setup({ grade = 'VG+' as Grade, asking = null as number | null, getReadyHint = false } = {}) {
  const onUnavailable = vi.fn();
  const view = render(
    <BackendProvider backend={backend}>
      <DiscogsPrice releaseId={ID} grade={grade} asking={asking} onUnavailable={onUnavailable} getReadyHint={getReadyHint} />
    </BackendProvider>,
  );
  const again = (p: { grade?: Grade; asking?: number | null }) =>
    view.rerender(
      <BackendProvider backend={backend}>
        <DiscogsPrice releaseId={ID} grade={p.grade ?? grade} asking={p.asking ?? asking} onUnavailable={onUnavailable} getReadyHint={getReadyHint} />
      </BackendProvider>,
    );
  return { onUnavailable, again };
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}

afterEach(() => {
  vi.useRealTimers();
  // Put back jsdom's own navigator.onLine.
  delete (navigator as unknown as Record<string, unknown>).onLine;
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  backend = new FakeBackend({});
});

describe('DiscogsPrice', () => {
  it('says it is asking Discogs while it fetches, and is not unavailable meanwhile', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(backend, 'discogsPrices').mockImplementation(async (ids) => {
      await gate;
      return { prices: { [ids[0]]: priceSet(ALL) }, remaining: null };
    });
    const { onUnavailable } = setup();
    expect(await screen.findByText('Asking Discogs…')).toBeInTheDocument();
    expect(onUnavailable).not.toHaveBeenCalledWith(true);
    release();
    expect(await screen.findByText('$22 for VG+')).toBeInTheDocument();
  });

  it('heads with Pay up to, the suggestion, its fetch time and the credit', async () => {
    backend.priceSets.set(ID, priceSet(ALL));
    const { onUnavailable } = setup();
    expect(await screen.findByText('Pay up to')).toBeInTheDocument();
    expect(screen.getByText('$22 for VG+')).toBeInTheDocument();
    expect(screen.getByText(/^Discogs suggests \$21\.60 · fetched \d{1,2}:\d{2} (am|pm)$/)).toBeInTheDocument();
    const credit = screen.getByRole('link', { name: 'Data provided by Discogs' });
    expect(credit).toHaveAttribute('href', `https://www.discogs.com/release/${ID}`);
    expect(credit).toHaveAttribute('target', '_blank');
    expect(credit).toHaveAttribute('rel', 'noopener');
    expect(onUnavailable).toHaveBeenLastCalledWith(false);
  });

  it('ladders every grade Discogs priced, Sealed as M, the chosen one marked, the low ones may skip', async () => {
    backend.priceSets.set(ID, priceSet({ M: 41.2, NM: 34, 'VG+': 21.6, VG: 12 }));
    setup();
    const ladder = await screen.findByRole('list', { name: 'Prices by grade' });
    const rows = within(ladder).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual(['Sealed (as M)$41', 'M$41', 'NM$34', 'VG+$22', 'VG$12may skip']);
    expect(within(ladder).getAllByRole('listitem')[3]).toHaveAttribute('aria-current', 'true');
  });

  it('shows another currency by its code', async () => {
    backend.priceSets.set(ID, priceSet({ 'VG+': 22 }, 'EUR'));
    setup();
    expect(await screen.findByText('EUR 22 for VG+')).toBeInTheDocument();
  });

  it('gives the verdict against the ceiling for the grade', async () => {
    backend.priceSets.set(ID, priceSet({ NM: 12.81 }));
    const { again } = setup({ grade: 'NM', asking: 9 });
    expect(await screen.findByRole('status')).toHaveTextContent('Good buy');
    expect(screen.getByRole('status')).toHaveTextContent('Well under what Discogs suggests. Take it.');
    again({ asking: 13 });
    expect(screen.getByRole('status')).toHaveTextContent('Fair');
    again({ asking: 14 });
    expect(screen.getByRole('status')).toHaveTextContent('Overpriced');
    expect(screen.getByRole('status')).toHaveTextContent('More than it costs online. Haggle or walk.');
  });

  it('with no price for the chosen grade, says so and gives no verdict', async () => {
    backend.priceSets.set(ID, priceSet({ NM: 12.81 }));
    setup({ grade: 'VG', asking: 5 });
    expect(await screen.findByText('Discogs has no price for VG.')).toBeInTheDocument();
    expect(screen.queryByText('Pay up to')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Discogs has no price for this pressing: says so and is unavailable', async () => {
    backend.priceSets.set(ID, null);
    const { onUnavailable } = setup();
    expect(await screen.findByText('Discogs has no price for this pressing yet.')).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenLastCalledWith(true);
  });

  it('busy: says to wait, and Try again asks again', async () => {
    backend.pricesFail = 'rate-limited';
    const { onUnavailable } = setup();
    expect(await screen.findByText('Discogs is busy. Wait a minute and try again.')).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenLastCalledWith(true);
    backend.pricesFail = null;
    backend.priceSets.set(ID, priceSet(ALL));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('$22 for VG+')).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenLastCalledWith(false);
  });

  it('down: says Discogs isn’t responding, with Try again', async () => {
    backend.pricesFail = 'down';
    setup();
    expect(await screen.findByText('Discogs isn’t responding. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('seller settings: says what is missing, with no Try again', async () => {
    backend.pricesFail = 'seller-settings';
    setup();
    expect(await screen.findByText('Discogs prices need the seller settings filled in on the Discogs account.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offline with nothing fetched: needs signal, and for a want, to get ready next time', async () => {
    backend.online = false;
    const { onUnavailable } = setup({ getReadyHint: true });
    expect(await screen.findByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenLastCalledWith(true);
  });

  it('offline with a fresh price keeps it, with its fetch time', async () => {
    await savePrices(db, { [ID]: priceSet(ALL) }, new Date(Date.now() - 60 * 60_000).toISOString());
    backend.online = false;
    setup();
    expect(await screen.findByText('$22 for VG+')).toBeInTheDocument();
    expect(screen.getByText(/^Discogs suggests \$21\.60 · fetched /)).toBeInTheDocument();
    expect(screen.queryByText('Needs signal to price this.')).toBeNull();
  });

  it('a price on screen without signal goes at exactly 6 hours, says it needs signal, and comes back with signal', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    const fetchedAt = new Date(Date.now() - 6 * 60 * 60_000 + 30_000).toISOString();
    await savePrices(db, { [ID]: priceSet(ALL) }, fetchedAt);
    backend.online = false;
    setNavigatorOnline(false);
    const { onUnavailable } = setup({ getReadyHint: true });
    expect(await screen.findByText('$22 for VG+')).toBeInTheDocument();
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(Date.parse(fetchedAt) + 6 * 60 * 60_000 - Date.now());
    });
    await waitFor(() => expect(screen.queryByText('$22 for VG+')).toBeNull());
    expect(screen.queryByText('Pay up to')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Prices by grade' })).toBeNull();
    expect(screen.getByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenLastCalledWith(true);
    backend.online = true;
    setNavigatorOnline(true);
    backend.priceSets.set(ID, priceSet({ 'VG+': 30 }));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByText('$30 for VG+')).toBeInTheDocument();
    expect(screen.queryByText('Needs signal to price this.')).toBeNull();
  });
});
