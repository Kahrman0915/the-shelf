import type { Verdict } from '@/domain/price';
import { cn } from '@/lib/utils';

const TONE = {
  teal: { bar: 'bg-teal', word: 'text-teal-ink' },
  bourbon: { bar: 'bg-bourbon', word: 'text-bourbon-ink' },
  brick: { bar: 'bg-brick', word: 'text-brick-ink' },
} as const;

/** The verdict on an asking price: a coloured bar, the word and its line. */
export function VerdictLine({ verdict }: { verdict: Verdict }) {
  return (
    <div role="status" className="flex items-stretch gap-3 animate-in fade-in-0 duration-200">
      <span className={cn('w-2 flex-none', TONE[verdict.tone].bar)} />
      <div>
        <div className={cn('pt-0.5 font-display text-[28px] leading-7 tracking-[0.02em]', TONE[verdict.tone].word)}>{verdict.word}</div>
        <div className="text-[15px] leading-[22px] text-ink-muted">{verdict.line}</div>
      </div>
    </div>
  );
}
