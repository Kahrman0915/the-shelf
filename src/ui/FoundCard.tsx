import type { FoundRecord } from '@/data/backend';
import { joined } from '@/ui/joined';

/** A Discogs result as a tappable card, with an optional tag line (where it stands on the shelf). */
export function FoundCard({ found, tag, onOpen, disabled = false }: { found: FoundRecord; tag: string | null; onOpen: () => void; disabled?: boolean }) {
  const first = joined([found.year, found.label, found.catalog]);
  const second = joined([found.format, found.country]);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      className="flex min-h-12 w-full items-center gap-3 rounded-lg border-[1.5px] border-line-strong bg-surface-raised p-3 text-left text-ink"
    >
      {found.thumb && <img src={found.thumb} alt="" className="size-14 flex-none rounded object-cover" />}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-bold">{`${found.artist} — ${found.title}`}</span>
        {first && <span className="text-[15px] leading-[22px] text-ink-muted">{first}</span>}
        {second && <span className="text-[15px] leading-[22px] text-ink-muted">{second}</span>}
        {tag && <span className="text-[15px] font-semibold leading-[22px] text-bourbon-ink">{tag}</span>}
      </span>
    </button>
  );
}
