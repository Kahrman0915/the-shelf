import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FoundRecord, PressingQuery } from '@/data/backend';
import { cn } from '@/lib/utils';
import { joined } from './joined';
import { usePressings } from './usePressings';
import { GET_READY_NEXT_TIME, NEEDS_SIGNAL_TO_PRICE } from './priceWords';

const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted';
const MUTED = 'text-[15px] leading-[22px] text-ink-muted';

/**
 * "Which pressing is this?": the record's pressings on Discogs, narrowed by a catalog number on Enter. Without
 * signal (or while Discogs is slow to answer), the pressings fetched ahead for `recordId` (a want or upgrade), with no
 * thumbnails. A failed search with nothing fetched ahead offers Try again.
 */
export function PressingPicker({ query, recordId, onPick }: { query: PressingQuery; recordId: string | null; onPick: (f: FoundRecord) => void }) {
  const [typed, setTyped] = useState('');
  const [catno, setCatno] = useState('');
  const { status, pressings, error, offline, retry } = usePressings(catno ? { ...query, catno } : query, recordId);
  const credit = `https://www.discogs.com/search/?q=${encodeURIComponent(`${query.artist} ${query.title}`)}&type=release`;

  function search(e: FormEvent) {
    e.preventDefault();
    const next = typed.trim();
    // The same catalog number again after a failure is a second try.
    if (next === catno && status === 'error') retry();
    else setCatno(next);
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[17px] font-semibold text-ink">Which pressing is this?</h2>
      <form role="search" onSubmit={search} className="flex flex-col gap-2">
        <label htmlFor="pressing-catno" className={LABEL}>
          Catalog number
        </label>
        <Input
          id="pressing-catno"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={60}
          placeholder="Optional, narrows the list"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="h-12 rounded-lg border-[1.5px] border-line-strong bg-surface-sunk px-4 text-base"
        />
      </form>

      {status === 'loading' && pressings.length === 0 && <p className={MUTED}>Asking Discogs…</p>}
      {status === 'error' &&
        (offline ? (
          <div className="flex flex-col gap-1">
            <p className={MUTED}>{NEEDS_SIGNAL_TO_PRICE}</p>
            {recordId !== null && <p className={MUTED}>{GET_READY_NEXT_TIME}</p>}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className={MUTED}>{error}</p>
            <Button variant="outline" className="h-12 w-fit rounded-lg px-5 text-[15px] font-semibold" onClick={retry}>
              Try again
            </Button>
          </div>
        ))}
      {status === 'ready' && pressings.length === 0 && <p className={MUTED}>No pressings found on Discogs.</p>}

      {pressings.length > 0 && (
        <>
          <ul className={cn('flex flex-col gap-2', status === 'loading' && 'opacity-50')}>
            {pressings.map((p) => {
              const first = joined([p.year, p.label, p.catalog]);
              const second = joined([p.format, p.country]);
              return (
                <li key={p.releaseId}>
                  <button
                    type="button"
                    onClick={() => onPick(p)}
                    className="flex min-h-12 w-full items-center gap-3 rounded-lg border-[1.5px] border-line-strong bg-surface-raised p-3 text-left text-ink"
                  >
                    {!offline && p.thumb && <img src={p.thumb} alt="" className="size-14 flex-none rounded object-cover" />}
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-bold">{first || `${p.artist} — ${p.title}`}</span>
                      {second && <span className={MUTED}>{second}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <a href={credit} target="_blank" rel="noopener" className="flex min-h-12 w-fit items-center text-[15px] text-ink-muted underline underline-offset-2">
            Data provided by Discogs
          </a>
        </>
      )}
    </section>
  );
}
