import type { FoundRecord } from '@/data/backend';
import type { ShelfRecord } from '@/data/schema';
import { findDuplicate } from './recordForm';
import { normalise } from './search';

/** True when `whole` holds `part` as whole words: `bill evans trio` holds `bill evans`, `queensryche` doesn't hold `queen`. */
const hasWords = (whole: string, part: string) => ` ${whole} `.includes(` ${part} `);

/** The shelf record a Discogs card stands for, if any: the same release id, the same artist and title, or the
 *  same title by an artist whose name holds the other's as whole words (`Bill Evans` / `Bill Evans Trio`,
 *  `Sade` / `Sade (2)`). Deleted records never match. */
export function matchFound(records: ShelfRecord[], found: FoundRecord): ShelfRecord | null {
  const live = records.filter((r) => r.deletedAt === null);
  const byId = live.find((r) => r.discogsReleaseId === found.releaseId);
  if (byId) return byId;
  const exact = findDuplicate(live, found.artist, found.title);
  if (exact) return exact;
  const artist = normalise(found.artist);
  const title = normalise(found.title);
  if (artist === '' || title === '') return null;
  return (
    live.find((r) => {
      const a = normalise(r.artist);
      return a !== '' && normalise(r.title) === title && (hasWords(a, artist) || hasWords(artist, a));
    }) ?? null
  );
}

export type FoundRole = {
  tag: 'Want list' | 'Upgrade' | 'Own it' | 'In New arrivals' | null;
  record: ShelfRecord | null;
  /** True when buying here goes through `record` (a want or upgrade) or, with no record, adds a new one. */
  buyHere: boolean;
};

/** What a matched record means for a Discogs card on the Show screen. */
export function roleOf(match: ShelfRecord | null): FoundRole {
  if (!match) return { tag: null, record: null, buyHere: true };
  if (match.status === 'wanted') return { tag: 'Want list', record: match, buyHere: true };
  if (match.status === 'new_arrival') return { tag: 'In New arrivals', record: match, buyHere: false };
  if (match.wantsUpgrade) return { tag: 'Upgrade', record: match, buyHere: true };
  return { tag: 'Own it', record: match, buyHere: false };
}
