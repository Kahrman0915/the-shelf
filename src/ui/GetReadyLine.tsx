import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { useCurrentShelf } from '@/app/CurrentShelf';
import { useGetReady } from '@/app/GetReadyContext';
import { db } from '@/data/db';
import { readyTargets } from '@/data/getReady';
import { isFresh, PRICE_TTL_MS } from '@/domain/price';
import { clockTime } from './clockTime';

const MUTED = 'text-[15px] leading-[22px] text-ink-muted';
const BUTTON = 'h-12 shrink-0 rounded-lg border-[1.5px] border-line-strong bg-transparent px-5 text-[15px] font-semibold';

/**
 * How many wants and upgrades there are, how many have their pressings fetched ahead and fresh, and when the first
 * of those expires. Looked at again at that expiry, so a stale fetch never counts.
 */
function useReadiness(shelfId: string) {
  const [tick, setTick] = useState(0);
  const readiness = useLiveQuery(async () => {
    const targets = readyTargets(await db.records.where('shelfId').equals(shelfId).toArray());
    const now = Date.now();
    const fresh = (await db.prepared.bulkGet(targets.map((t) => t.id))).flatMap((p) => (p && isFresh(p.fetchedAt, now) ? [Date.parse(p.fetchedAt)] : []));
    return { count: targets.length, fresh: fresh.length, until: fresh.length > 0 ? Math.min(...fresh) + PRICE_TTL_MS : null };
  }, [shelfId, tick]);
  const until = readiness?.until ?? null;
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  return readiness;
}

/**
 * Whether the phone is ready for a sale without signal. `block` is the Want list's version, with its heading,
 * explanation and a Get ready button that's always there; otherwise it's the Show screen's one line. Nothing shows
 * when there's nothing wanted.
 */
export function GetReadyLine({ block = false }: { block?: boolean }) {
  const { shelfId } = useCurrentShelf();
  const { run, running, done, total, message } = useGetReady();
  const readiness = useReadiness(shelfId);

  if (!readiness || readiness.count === 0) return null;

  const progress = `Getting ready… ${done} of ${total}`;
  const { until, fresh } = readiness;
  const status = until === null ? 'Not ready for the sale' : `Ready until ${clockTime(new Date(until).toISOString())} · ${fresh} ${fresh === 1 ? 'want' : 'wants'}`;
  const stopped = message && <p className={MUTED}>{message}</p>;

  if (block) {
    return (
      <section className="border-b border-line px-4 pt-6 pb-3">
        <div className="flex items-end justify-between gap-3">
          <h2 className="font-display text-[22px] tracking-[0.04em]">Get ready for the sale</h2>
          <Button variant="outline" className={BUTTON} disabled={running} onClick={run}>
            {running ? progress : 'Get ready'}
          </Button>
        </div>
        <p className={`${MUTED} pt-2`}>Fetches prices so they work without signal. Lasts 6 hours.</p>
        <div role="status" className="pt-1">
          {!running && <p className="text-[15px] leading-[22px]">{status}</p>}
          {stopped}
        </div>
      </section>
    );
  }

  return (
    <div role="status" className="flex flex-col gap-1 px-4 pb-4">
      {running ? (
        <p className="text-[15px] leading-[22px]">{progress}</p>
      ) : until === null ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] leading-[22px]">{status}</p>
          <Button variant="outline" className={BUTTON} onClick={run}>
            Get ready
          </Button>
        </div>
      ) : (
        <p className="text-[15px] leading-[22px]">{status}</p>
      )}
      {stopped}
    </div>
  );
}
