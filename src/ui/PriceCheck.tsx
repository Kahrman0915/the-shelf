import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Pressing } from '@/data/actions';
import { db } from '@/data/db';
import { getPriceGrade, setPriceGrade } from '@/data/prices';
import type { Grade } from '@/domain/grades';
import { estimateRange, formatMoney, parsePrice, sanitizeAsking, verdictFor, type Range } from '@/domain/price';
import { DiscogsPrice } from './DiscogsPrice';
import { GradePicker } from './GradePicker';
import { joined } from './joined';
import { PressingPicker } from './PressingPicker';
import { VerdictLine } from './VerdictLine';

export type BoughtInput = { grade: Grade; pricePaid: number | null; pressing: Pressing | null };
type ShownPressing = Pressing & { country?: string | null };

const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted';

/**
 * The price check for the copy in hand. With a pressing known, "Pay up to" from Discogs (DiscogsPrice); without
 * one, "Which pressing is this?" (PressingPicker). The NM estimate shows only while there's no Discogs price.
 */
export function PriceCheck({
  artist,
  title,
  recordId,
  initialPressing,
  estimate,
  valueNote,
  buyable,
  tracksSpending,
  onBought,
}: {
  artist: string;
  title: string;
  /** The record on the shelf being priced; null for a Discogs pressing that isn't on it. */
  recordId: string | null;
  initialPressing: ShownPressing | null;
  estimate: Range | null;
  valueNote: string | null;
  buyable: boolean;
  /** Off: Bought it logs no price. */
  tracksSpending: boolean;
  onBought?: (input: BoughtInput) => Promise<void>;
}) {
  const [grade, setGrade] = useState<Grade | null>(null);
  const [pressing, setPressing] = useState<ShownPressing | null>(initialPressing);
  const [unavailable, setUnavailable] = useState(false);
  const [asking, setAsking] = useState('');
  // A ref, not just state: two taps before React re-renders must still log one purchase.
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPriceGrade(db)
      .then((g) => {
        if (!cancelled) setGrade((now) => now ?? g);
      })
      .catch(() => {
        if (!cancelled) setGrade((now) => now ?? 'VG+');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Held after a successful purchase until the record (or whether it is buyable) changes, so a tap on a
  // stale record can't post a second purchase. Released at once on failure so it can be tried again.
  useEffect(() => {
    running.current = false;
    setBusy(false);
  }, [recordId, buyable]);

  if (grade === null) return null;

  const price = parsePrice(asking);
  const showEstimate = pressing === null || unavailable;
  const range = showEstimate && estimate ? estimateRange(estimate, grade) : null;
  const estimateVerdict = range ? verdictFor(price, range) : null;
  // Only wants and upgrades are fetched ahead by Get ready.
  const fetchedAhead = buyable && recordId !== null;

  function tapGrade(g: Grade) {
    setGrade(g);
    setPriceGrade(db, g).catch((e: unknown) => console.error('Could not keep the grade', e instanceof Error ? e.name : 'error'));
  }

  function choose(next: ShownPressing | null) {
    setUnavailable(false);
    setPressing(next);
  }

  async function bought() {
    if (!onBought || running.current || grade === null) return;
    running.current = true;
    setBusy(true);
    const chosen: Pressing | null = pressing
      ? { releaseId: pressing.releaseId, label: pressing.label, catalog: pressing.catalog, year: pressing.year, format: pressing.format }
      : null;
    try {
      await onBought({ grade, pricePaid: tracksSpending ? price : null, pressing: chosen });
    } catch {
      // The screen shows the error; just let the button be pressed again.
      running.current = false;
      setBusy(false);
    }
  }

  const rest = (
    <>
      {range && (
        <div className="flex flex-col gap-1">
          <div className={LABEL}>Fair for {grade}</div>
          <div className="font-display text-[44px] leading-[44px] tracking-[0.01em] tabular-nums text-ink">{`~$${range.low} – $${range.high}`}</div>
          <div className="font-mono text-xs text-ink-muted">Estimate from the NM range</div>
        </div>
      )}
      {(buyable || pressing !== null || range !== null) && (
        <label className="flex flex-col gap-2">
          <span className={LABEL}>They're asking</span>
          <span className="relative block">
            <span aria-hidden className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 font-display text-[26px] text-ink-muted">$</span>
            <input
              id="asking"
              inputMode="decimal"
              value={asking}
              placeholder="0"
              onChange={(e) => setAsking(sanitizeAsking(e.target.value))}
              className="min-h-14 w-full rounded-lg border-[1.5px] border-line-strong bg-surface-sunk pr-4 pl-9 font-display text-[30px] tracking-[0.02em] tabular-nums text-ink focus-visible:outline-2 focus-visible:outline-ring"
            />
          </span>
        </label>
      )}
      {estimateVerdict && <VerdictLine verdict={estimateVerdict} />}
    </>
  );

  return (
    <section className="flex flex-col gap-6 rounded-xl bg-surface-raised p-4">
      {pressing ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          {/* The priced pressing is always named, even when Discogs knows nothing else about it. */}
          <span className="text-[15px] leading-[22px] text-ink">
            {joined([pressing.label, pressing.catalog, pressing.year, pressing.country ?? null]) || `Discogs release ${pressing.releaseId}`}
          </span>
          <Button variant="outline" className="h-12 rounded-lg px-4 text-[15px] font-semibold" onClick={() => choose(null)}>
            Different pressing
          </Button>
        </div>
      ) : (
        <PressingPicker query={{ artist, title }} recordId={fetchedAhead ? recordId : null} onPick={choose} />
      )}

      <GradePicker value={grade} onChange={tapGrade} part="Copy in hand" />

      {pressing ? (
        <DiscogsPrice key={pressing.releaseId} releaseId={pressing.releaseId} grade={grade} asking={price} onUnavailable={setUnavailable} getReadyHint={fetchedAhead}>
          {rest}
        </DiscogsPrice>
      ) : (
        rest
      )}

      {buyable && (
        <div className="flex flex-col gap-2">
          <Button className="h-14 rounded-lg font-display text-[22px] tracking-[0.04em]" disabled={busy} onClick={() => void bought()}>
            Bought it
          </Button>
          <p className="text-[15px] leading-[22px] text-ink-muted">
            {tracksSpending && price !== null ? `Logs ${grade} · ${formatMoney(price)} paid` : `Logs ${grade}`}
          </p>
        </div>
      )}

      {valueNote && <p className="text-[15px] leading-[22px] text-ink-muted">{valueNote}</p>}
    </section>
  );
}
