import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '@/app/BackendContext';
import type { FoundRecord, PriceSet } from '@/data/backend';
import { db } from '@/data/db';
import { getPriceGrade, savePrices } from '@/data/prices';
import type { Range } from '@/domain/price';
import { FakeBackend } from '@/test/fakeBackend';
import { PriceCheck, type BoughtInput } from './PriceCheck';

const RECORD = '00000000-0000-4000-8000-000000000002';
const MONO: FoundRecord = {
  releaseId: 101, artist: 'Ahmad Jamal Trio', title: 'At The Pershing', label: 'Argo', catalog: 'LP-628', year: 1958,
  format: 'Vinyl, LP, Album, Mono', country: 'US', genres: ['Jazz'], styles: [], thumb: null,
};
const priceSet = (grades: PriceSet['grades']): PriceSet => ({ currency: 'USD', grades, fetchedAt: new Date().toISOString() });

type Props = Partial<Parameters<typeof PriceCheck>[0]>;
let backend: FakeBackend;

function setup(p: Props = {}) {
  const onBought = vi.fn(async (_input: BoughtInput) => {});
  const props = {
    artist: 'Ahmad Jamal Trio', title: 'At the Pershing', recordId: RECORD, initialPressing: null, estimate: { low: 40, high: 60 } as Range | null,
    valueNote: null, buyable: true, tracksSpending: true, onBought, ...p,
  };
  const view = render(
    <BackendProvider backend={backend}>
      <PriceCheck {...props} />
    </BackendProvider>,
  );
  return { onBought, ...view };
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
  backend.discogsResults = [MONO];
  backend.priceSets.set(101, priceSet({ NM: 12.81, 'VG+': 8 }));
});

describe('PriceCheck', () => {
  it('opens on VG+ the first time, then on the last grade tapped', async () => {
    const first = setup();
    expect(await screen.findByRole('radio', { name: 'VG+' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('radio', { name: 'NM' }));
    await waitFor(async () => expect(await getPriceGrade(db)).toBe('NM'));
    first.unmount();
    setup();
    expect(await screen.findByRole('radio', { name: 'NM' })).toHaveAttribute('aria-checked', 'true');
  });

  it('a want with no pressing asks which pressing; tapping one prices it', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Which pressing is this?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'NM' }));
    await userEvent.click(await screen.findByRole('button', { name: /1958 · Argo · LP-628/ }));
    expect(await screen.findByText('Pay up to')).toBeInTheDocument();
    expect(screen.getByText('$13 for NM')).toBeInTheDocument();
    expect(screen.getByText('Argo · LP-628 · 1958 · US')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Which pressing is this?' })).toBeNull();
  });

  it('shows the estimate while no pressing is chosen', async () => {
    setup();
    expect(await screen.findByText('~$20 – $30')).toBeInTheDocument();
    expect(screen.getByText('Estimate from the NM range')).toBeInTheDocument();
  });

  it('a linked record prices at once, and Different pressing goes back to the picker', async () => {
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    expect(await screen.findByText('$8 for VG+')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Which pressing is this?' })).toBeNull();
    expect(screen.queryByText('~$20 – $30')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Different pressing' }));
    expect(screen.getByRole('heading', { name: 'Which pressing is this?' })).toBeInTheDocument();
    expect(screen.queryByText('Pay up to')).toBeNull();
  });

  it('names a linked pressing by its Discogs release when it has no label, catalog or year', async () => {
    setup({ initialPressing: { releaseId: 101, label: null, catalog: null, year: null, format: null } });
    expect(await screen.findByText('$8 for VG+')).toBeInTheDocument();
    expect(screen.getByText('Discogs release 101')).toBeInTheDocument();
  });

  it('asking 9 at a ceiling of 13 is a good buy', async () => {
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    await userEvent.click(await screen.findByRole('radio', { name: 'NM' }));
    await userEvent.type(screen.getByRole('textbox', { name: "They're asking" }), '9');
    expect(await screen.findByRole('status')).toHaveTextContent('Good buy');
  });

  it('Bought it after picking sends the grade, price and pressing', async () => {
    const { onBought } = setup();
    await userEvent.click(await screen.findByRole('button', { name: /LP-628/ }));
    await screen.findByText('$8 for VG+');
    await userEvent.type(screen.getByRole('textbox', { name: "They're asking" }), '7');
    expect(screen.getByText('Logs VG+ · $7 paid')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    expect(onBought).toHaveBeenCalledWith({
      grade: 'VG+',
      pricePaid: 7,
      pressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: 'Vinyl, LP, Album, Mono' },
    });
  });

  it('Bought it with no pressing chosen sends none', async () => {
    const { onBought } = setup();
    await screen.findByRole('heading', { name: 'Which pressing is this?' });
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    expect(onBought).toHaveBeenCalledWith({ grade: 'VG+', pricePaid: null, pressing: null });
  });

  it('not keeping track of spending: logs the grade only, and sends no price', async () => {
    const { onBought } = setup({ tracksSpending: false });
    await userEvent.type(await screen.findByRole('textbox', { name: "They're asking" }), '15');
    expect(screen.getByText('Logs VG+')).toBeInTheDocument();
    expect(screen.queryByText(/paid/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Bought it' }));
    expect(onBought).toHaveBeenCalledWith({ grade: 'VG+', pricePaid: null, pressing: null });
  });

  it('a second tap before the first finishes logs one purchase', async () => {
    let release: () => void = () => {};
    const onBought = vi.fn(() => new Promise<void>((r) => (release = r)));
    setup({ onBought });
    const button = await screen.findByRole('button', { name: 'Bought it' });
    await userEvent.click(button);
    await userEvent.click(button);
    release();
    expect(onBought).toHaveBeenCalledTimes(1);
  });

  it('when Discogs is down on a record with an estimate, shows the estimate, never both', async () => {
    backend.pricesFail = 'down';
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    expect(await screen.findByText('Discogs isn’t responding. Try again.')).toBeInTheDocument();
    // The estimate follows once the Discogs block says it has nothing.
    expect(await screen.findByText('~$20 – $30')).toBeInTheDocument();
    expect(screen.queryByText('Pay up to')).toBeNull();
    await userEvent.type(screen.getByRole('textbox', { name: "They're asking" }), '25');
    expect(screen.getByRole('status')).toHaveTextContent('Fair');
    expect(screen.getByRole('status')).toHaveTextContent('Inside the fair range for this condition.');
  });

  it('with a Discogs price, hides the estimate', async () => {
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    await screen.findByText('$8 for VG+');
    expect(screen.queryByText('~$20 – $30')).toBeNull();
    expect(screen.queryByText('Estimate from the NM range')).toBeNull();
  });

  it('offline with nothing fetched on a linked want: needs signal, and to get ready next time', async () => {
    backend.online = false;
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    expect(await screen.findByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
    expect(await screen.findByText('~$20 – $30')).toBeInTheDocument();
  });

  it('offline with nothing fetched ahead on a want with no pressing: needs signal, and to get ready next time', async () => {
    backend.online = false;
    setup();
    expect(await screen.findByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
  });

  it('has no Bought it when the record cannot be bought', async () => {
    setup({ buyable: false });
    await screen.findByRole('radio', { name: 'VG+' });
    expect(screen.queryByRole('button', { name: 'Bought it' })).toBeNull();
  });

  it('keeps at most one dot in the asking price, and reads a comma as cents', async () => {
    setup();
    const asking = await screen.findByRole('textbox', { name: "They're asking" });
    await userEvent.type(asking, '1.2.3');
    expect(asking).toHaveValue('1.23');
    await userEvent.clear(asking);
    await userEvent.type(asking, '15,50');
    expect(screen.getByText('Logs VG+ · $15.50 paid')).toBeInTheDocument();
  });

  it('never shows $0 when there is no estimate', async () => {
    setup({ estimate: null });
    await screen.findByRole('heading', { name: 'Which pressing is this?' });
    expect(screen.queryByText(/\$0/)).toBeNull();
  });

  it('shows the value note', async () => {
    setup({ valueNote: 'Check the label colour.' });
    expect(await screen.findByText('Check the label colour.')).toBeInTheDocument();
  });

  it('a price that goes stale without signal falls back to the estimate and says it needs signal; signal back prices it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true });
    const fetchedAt = new Date(Date.now() - 5 * 60 * 60_000 - 59 * 60_000).toISOString();
    await savePrices(db, { 101: priceSet({ 'VG+': 8 }) }, fetchedAt);
    backend.online = false;
    setNavigatorOnline(false);
    setup({ initialPressing: { releaseId: 101, label: 'Argo', catalog: 'LP-628', year: 1958, format: null } });
    expect(await screen.findByText('$8 for VG+')).toBeInTheDocument();
    expect(screen.queryByText('~$20 – $30')).toBeNull();
    // Let the price's expiry timers register before the clock moves.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    await waitFor(() => expect(screen.queryByText('$8 for VG+')).toBeNull());
    expect(screen.queryByText('Pay up to')).toBeNull();
    expect(await screen.findByText('~$20 – $30')).toBeInTheDocument();
    expect(screen.getByText('Needs signal to price this.')).toBeInTheDocument();
    expect(screen.getByText('Next time, tap Get ready before the sale.')).toBeInTheDocument();
    backend.online = true;
    setNavigatorOnline(true);
    backend.priceSets.set(101, priceSet({ 'VG+': 9 }));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByText('$9 for VG+')).toBeInTheDocument();
    expect(screen.queryByText('~$20 – $30')).toBeNull();
  });
});
