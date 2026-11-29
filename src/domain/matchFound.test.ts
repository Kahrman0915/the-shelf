import { describe, expect, it } from 'vitest';
import type { FoundRecord } from '@/data/backend';
import type { ShelfRecord } from '@/data/schema';
import { matchFound, roleOf } from './matchFound';

const SHELF = '11111111-1111-4111-8111-111111111111';
const SECTION = '44444444-4444-4444-8444-444444444444';
const OLD = '2026-10-01T10:00:00.000Z';

let n = 0;
function record(over: Partial<ShelfRecord> = {}): ShelfRecord {
  n += 1;
  return {
    id: `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`,
    shelfId: SHELF,
    status: 'owned',
    wantsUpgrade: false,
    upgradeNote: null,
    artist: 'Miles Davis',
    title: 'Kind of Blue',
    label: null,
    catalog: null,
    year: null,
    format: null,
    sectionId: SECTION,
    discGrade: null,
    sleeveGrade: null,
    pricePaid: null,
    nmEstimateLow: null,
    nmEstimateHigh: null,
    valueNote: null,
    notes: null,
    discogsReleaseId: null,
    coverPath: null,
    backPath: null,
    funFact: null,
    funFactSource: null,
    coverImageUrl: null,
    boughtAt: null,
    addedBy: '22222222-2222-4222-8222-222222222222',
    createdAt: OLD,
    updatedAt: OLD,
    deletedAt: null,
    importKey: null,
    ...over,
  };
}

const found = (over: Partial<FoundRecord> = {}): FoundRecord => ({
  releaseId: 100,
  artist: 'Bill Evans Trio',
  title: 'Sunday at the Village Vanguard',
  label: 'Riverside',
  catalog: 'RLP 376',
  year: 1961,
  format: 'Vinyl, LP',
  country: 'US',
  genres: ['Jazz'],
  styles: [],
  thumb: null,
  ...over,
});

describe('matchFound', () => {
  it('prefers the release id over a name match', () => {
    const byName = record({ artist: 'Bill Evans Trio', title: 'Sunday at the Village Vanguard' });
    const byId = record({ artist: 'Someone', title: 'Else', discogsReleaseId: 100 });
    expect(matchFound([byName, byId], found())).toBe(byId);
  });

  it('matches the exact artist and title when there is no id', () => {
    const r = record({ artist: 'bill evans trio', title: 'Sunday at the Village Vanguard' });
    expect(matchFound([r], found())).toBe(r);
  });

  it('matches a looser artist when the title is the same', () => {
    const r = record({ status: 'wanted', artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' });
    expect(matchFound([r], found())).toBe(r);
  });

  it('matches the looser artist the other way round too', () => {
    const r = record({ status: 'wanted', artist: 'Bill Evans Trio', title: 'Sunday at the Village Vanguard' });
    expect(matchFound([r], found({ artist: 'Bill Evans' }))).toBe(r);
  });

  it('matches a Discogs name with a number after it', () => {
    const r = record({ status: 'wanted', artist: 'Sade', title: 'Diamond Life' });
    expect(matchFound([r], found({ artist: 'Sade (2)', title: 'Diamond Life' }))).toBe(r);
  });

  it('compares whole words, so Queen is not Queensrÿche', () => {
    const queen = record({ status: 'wanted', artist: 'Queen', title: 'Greatest Hits' });
    expect(matchFound([queen], found({ artist: 'Queensrÿche', title: 'Greatest Hits' }))).toBeNull();
    const air = record({ status: 'wanted', artist: 'Air', title: 'Greatest Hits' });
    expect(matchFound([air], found({ artist: 'Fairport Convention', title: 'Greatest Hits' }))).toBeNull();
    const ryche = record({ status: 'wanted', artist: 'Queensrÿche', title: 'Greatest Hits' });
    expect(matchFound([ryche], found({ artist: 'Queen', title: 'Greatest Hits' }))).toBeNull();
  });

  it('does not grab a different album by a similar artist', () => {
    const r = record({ artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' });
    expect(matchFound([r], found({ title: 'Waltz for Debby' }))).toBeNull();
  });

  it('never matches a deleted record', () => {
    const gone = record({ discogsReleaseId: 100, deletedAt: OLD });
    const goneByName = record({ artist: 'Bill Evans', title: 'Sunday at the Village Vanguard', deletedAt: OLD });
    expect(matchFound([gone, goneByName], found())).toBeNull();
  });

  it('never loose-matches an empty artist', () => {
    const r = record({ artist: '', title: 'Sunday at the Village Vanguard' });
    expect(matchFound([r], found())).toBeNull();
    expect(matchFound([record({ artist: 'Bill Evans', title: 'Sunday at the Village Vanguard' })], found({ artist: '' }))).toBeNull();
  });
});

describe('roleOf', () => {
  it('a want is on the Want list and can be bought here', () => {
    const r = record({ status: 'wanted' });
    expect(roleOf(r)).toEqual({ tag: 'Want list', record: r, buyHere: true });
  });

  it('an owned record with an upgrade is an Upgrade and can be bought here', () => {
    const r = record({ wantsUpgrade: true });
    expect(roleOf(r)).toEqual({ tag: 'Upgrade', record: r, buyHere: true });
  });

  it('an owned record is Own it', () => {
    const r = record();
    expect(roleOf(r)).toEqual({ tag: 'Own it', record: r, buyHere: false });
  });

  it('a new arrival is In New arrivals', () => {
    const r = record({ status: 'new_arrival' });
    expect(roleOf(r)).toEqual({ tag: 'In New arrivals', record: r, buyHere: false });
  });

  it('no match has no tag and can be bought as a new record', () => {
    expect(roleOf(null)).toEqual({ tag: null, record: null, buyHere: true });
  });
});
