import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCurrentShelf } from '@/app/CurrentShelf';
import { UNDO_WINDOW_MS, useUndo } from '@/app/UndoContext';
import { useSyncStatus } from '@/app/SyncContext';
import { boughtIt, buyKind, perform, type Pressing } from '@/data/actions';
import type { FoundRecord } from '@/data/backend';
import { db } from '@/data/db';
import { wantFunFact } from '@/data/funFacts';
import { useRecord, useTracksSpending } from '@/data/hooks';
import type { ShelfRecord } from '@/data/schema';
import { nmRangeOf } from '@/domain/price';
import { PriceCheck, type BoughtInput } from '@/ui/PriceCheck';

/** The pressing to price first: the one tapped on the Show screen, else the one the record is linked to, else none (the picker shows). */
function pressingFor(record: ShelfRecord, state: unknown): (Pressing & { country?: string | null }) | null {
  const sent = (state as { pressing?: FoundRecord } | null)?.pressing;
  if (sent) return sent;
  if (record.discogsReleaseId === null) return null;
  return { releaseId: record.discogsReleaseId, label: record.label, catalog: record.catalog, year: record.year, format: record.format };
}

export function PriceCheckScreen() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { shelfId, userId } = useCurrentShelf();
  const tracksSpending = useTracksSpending();
  const record = useRecord(shelfId, id);
  const { runNow } = useSyncStatus();
  const { offer } = useUndo();
  const [error, setError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const fromRecord = searchParams.get('from') === 'record';
  // Opened from a record, Back steps back to it (not forward to it again, which would loop); opened directly, it replaces itself.
  const toRecord = () => (location.key !== 'default' ? navigate(-1) : navigate(`/record/${id}`, { replace: true }));
  const backHref = query ? `/show?q=${encodeURIComponent(query)}` : '/show';

  async function onBought(input: BoughtInput) {
    if (!record) return;
    setError(null);
    try {
      const kind = buyKind(record);
      const result = boughtIt(record, input, { me: userId, now: new Date().toISOString() });
      await perform(db, result.postcards, runNow);
      const undo = result.undo;
      if (kind === 'want') {
        // Held back past the undo window, so an undone purchase isn't looked up. A failure costs only the fact.
        wantFunFact(db, record.id, { notBefore: Date.now() + UNDO_WINDOW_MS + 1000 }).catch((e: unknown) =>
          console.error('Could not queue a fun fact', e instanceof Error ? e.name : 'error'),
        );
      }
      if (undo) offer(kind === 'want' ? 'In New arrivals' : 'Upgrade logged', () => perform(db, undo, runNow));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-4 pt-[max(1.5rem,calc(env(safe-area-inset-top)+1rem))] pb-[calc(3rem+env(safe-area-inset-bottom))]">
      {fromRecord ? (
        <Button variant="ghost" className="h-12 w-fit rounded-lg px-3 text-[15px] font-semibold" onClick={toRecord}>
          <ArrowLeft className="size-5" />
          Back
        </Button>
      ) : (
        <Button asChild variant="ghost" className="h-12 w-fit rounded-lg px-3 text-[15px] font-semibold">
          <Link to={backHref}>
            <ArrowLeft className="size-5" />
            Back to search
          </Link>
        </Button>
      )}
      {record === undefined ? null : record === null ? (
        <p className="text-ink-muted">That record isn’t on this phone.</p>
      ) : (
        <>
          <div>
            <div className="text-[17px] leading-[22px] font-bold">{record.artist}</div>
            <div className="text-[15px] leading-5 text-ink-muted">{record.title}</div>
          </div>
          <PriceCheck
            artist={record.artist}
            title={record.title}
            recordId={record.id}
            initialPressing={pressingFor(record, location.state)}
            estimate={nmRangeOf(record)}
            valueNote={record.valueNote}
            buyable={buyKind(record) !== null}
            // Until the spending switch arrives, the price paid is always kept.
            tracksSpending={tracksSpending}
            onBought={onBought}
          />
          {error && <p role="alert" className="text-[15px] text-brick-ink">{error}</p>}
        </>
      )}
    </main>
  );
}
