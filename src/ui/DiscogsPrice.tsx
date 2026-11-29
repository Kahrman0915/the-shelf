import { useEffect, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DISCOGS_MESSAGES } from '@/data/backend';
import type { Grade } from '@/domain/grades';
import { ceilingFor, discogsVerdict, formatPrice, ladder } from '@/domain/price';
import { cn } from '@/lib/utils';
import { clockTime } from './clockTime';
import { GET_READY_NEXT_TIME, NEEDS_SIGNAL_TO_PRICE } from './priceWords';
import { usePrices } from './usePrices';
import { VerdictLine } from './VerdictLine';

const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted';
const MUTED = 'text-[15px] leading-[22px] text-ink-muted';
/** Failures worth trying again in a moment. */
const RETRYABLE = [DISCOGS_MESSAGES.busy, DISCOGS_MESSAGES.priceDown];

/**
 * "Pay up to" from Discogs' suggested price for one pressing: the headline, its fetch time and credit, the ladder of
 * grades and the verdict on the asking price. `children` (the asking box, and the estimate when there's no Discogs
 * price) go between the ladder and the verdict. `onUnavailable` says when there's no Discogs price to show.
 */
export function DiscogsPrice({
  releaseId,
  grade,
  asking,
  onUnavailable,
  getReadyHint = false,
  children,
}: {
  releaseId: number;
  grade: Grade;
  asking: number | null;
  onUnavailable: (unavailable: boolean) => void;
  /** A want or upgrade: Get ready would have fetched this ahead. */
  getReadyHint?: boolean;
  children?: ReactNode;
}) {
  const { status, set, fetchedAt, error, offline, retry } = usePrices(releaseId);
  const unavailable = status === 'none' || status === 'error' || status === 'idle';
  useEffect(() => {
    onUnavailable(unavailable);
  }, [unavailable, onUnavailable]);

  const ceiling = set ? ceilingFor(set, grade) : null;
  const value = set?.grades[grade === 'Sealed' ? 'M' : grade];
  const verdict = ceiling === null ? null : discogsVerdict(asking, ceiling);

  return (
    <>
      {status === 'loading' && <p className={MUTED}>Asking Discogs…</p>}
      {status === 'none' && <p className={MUTED}>Discogs has no price for this pressing yet.</p>}
      {/* No signal and nothing fresh: never fetched, or the price went stale while the screen was open. */}
      {(status === 'error' || status === 'idle') && offline && (
        <div className="flex flex-col gap-1">
          <p className={MUTED}>{NEEDS_SIGNAL_TO_PRICE}</p>
          {getReadyHint && <p className={MUTED}>{GET_READY_NEXT_TIME}</p>}
        </div>
      )}
      {status === 'error' && !offline && (
        <div className="flex flex-col gap-2">
          <p className={MUTED}>{error}</p>
          {error !== null && RETRYABLE.includes(error) && (
            <Button variant="outline" className="h-12 w-fit rounded-lg px-5 text-[15px] font-semibold" onClick={retry}>
              Try again
            </Button>
          )}
        </div>
      )}

      {status === 'ready' && set && fetchedAt && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            {ceiling !== null && value !== undefined ? (
              <>
                <div className={LABEL}>Pay up to</div>
                <div className="font-display text-[44px] leading-[44px] tracking-[0.01em] tabular-nums text-ink">{`${formatPrice(ceiling, set.currency)} for ${grade}`}</div>
                <div className="font-mono text-xs text-ink-muted">{`Discogs suggests ${formatPrice(Math.round(value * 100) / 100, set.currency)} · fetched ${clockTime(fetchedAt)}`}</div>
              </>
            ) : (
              <p className={MUTED}>{`Discogs has no price for ${grade}.`}</p>
            )}
            <a
              href={`https://www.discogs.com/release/${releaseId}`}
              target="_blank"
              rel="noopener"
              className="flex min-h-12 w-fit items-center text-[15px] text-ink-muted underline underline-offset-2"
            >
              Data provided by Discogs
            </a>
          </div>
          <ul aria-label="Prices by grade" className="flex flex-col">
            {ladder(set).map((row) => (
              <li
                key={row.grade}
                aria-current={row.grade === grade ? 'true' : undefined}
                className={cn(
                  'grid grid-cols-[7rem_4rem_1fr] items-center gap-2 rounded-md px-3 py-1.5 font-mono text-[15px] tabular-nums',
                  row.grade === grade ? 'bg-ink font-semibold text-surface' : 'text-ink',
                )}
              >
                <span>{row.label}</span>
                <span>{formatPrice(row.ceiling, set.currency)}</span>
                {row.maySkip && <span className={cn('text-[13px]', row.grade === grade ? 'text-surface' : 'text-ink-muted')}>may skip</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {children}

      {verdict && <VerdictLine verdict={verdict} />}
    </>
  );
}
