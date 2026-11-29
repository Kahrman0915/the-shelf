import { useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCurrentShelf } from '@/app/CurrentShelf';
import { UNDO_WINDOW_MS, useUndo } from '@/app/UndoContext';
import { useSyncStatus } from '@/app/SyncContext';
import { boughtFound, perform } from '@/data/actions';
import { BackendError, SHELF_LOADING, type FoundRecord } from '@/data/backend';
import { db } from '@/data/db';
import { wantFunFact } from '@/data/funFacts';
import { useSections, useTracksSpending } from '@/data/hooks';
import { PriceCheck, type BoughtInput } from '@/ui/PriceCheck';

type Sent = { found: FoundRecord; buyable: boolean };

/** A price check for a Discogs pressing that isn't on the shelf. The pressing travels in navigation state; without it, back to the Show screen. */
export function PressingPriceScreen() {
  const location = useLocation();
  const sent = location.state as Sent | null;
  if (!sent?.found) return <Navigate to="/show" replace />;
  return <PressingPrice found={sent.found} buyable={sent.buyable} />;
}

function PressingPrice({ found, buyable }: Sent) {
  const { shelfId, userId } = useCurrentShelf();
  const tracksSpending = useTracksSpending();
  const sections = useSections(shelfId);
  const { runNow } = useSyncStatus();
  const { offer } = useUndo();
  const [error, setError] = useState<string | null>(null);
  // Once bought, it's on the shelf: Bought it goes, so a second tap can't make a second copy.
  const [bought, setBought] = useState(false);
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const backHref = query ? `/show?q=${encodeURIComponent(query)}` : '/show';

  async function onBought({ grade, pricePaid }: BoughtInput) {
    setError(null);
    try {
      // A fresh phone before its first sync has no sections to sort the record into yet.
      if (!sections || sections.length === 0) throw new BackendError(SHELF_LOADING);
      const newId = crypto.randomUUID();
      const result = boughtFound(found, { grade, pricePaid }, { me: userId, now: new Date().toISOString(), shelfId, newId, sections });
      await perform(db, result.postcards, runNow);
      // Held back past the undo window, so an undone purchase isn't looked up. A failure costs only the fact.
      wantFunFact(db, newId, { notBefore: Date.now() + UNDO_WINDOW_MS + 1000 }).catch((e: unknown) =>
        console.error('Could not queue a fun fact', e instanceof Error ? e.name : 'error'),
      );
      const undo = result.undo;
      if (undo) offer('In New arrivals', () => perform(db, undo, runNow));
      setBought(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-4 pt-[max(1.5rem,calc(env(safe-area-inset-top)+1rem))] pb-[calc(3rem+env(safe-area-inset-bottom))]">
      <Button asChild variant="ghost" className="h-12 w-fit rounded-lg px-3 text-[15px] font-semibold">
        <Link to={backHref}>
          <ArrowLeft className="size-5" />
          Back to search
        </Link>
      </Button>
      <div>
        <div className="text-[17px] leading-[22px] font-bold">{found.artist}</div>
        <div className="text-[15px] leading-5 text-ink-muted">{found.title}</div>
      </div>
      <PriceCheck
        artist={found.artist}
        title={found.title}
        recordId={null}
        initialPressing={found}
        estimate={null}
        valueNote={null}
        buyable={buyable && !bought}
        // Until the spending switch arrives, the price paid is always kept.
        tracksSpending={tracksSpending}
        onBought={onBought}
      />
      {error && <p role="alert" className="text-[15px] text-brick-ink">{error}</p>}
    </main>
  );
}
