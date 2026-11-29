import { describe, expect, it } from 'vitest';
import {
  ceilingFor,
  discogsVerdict,
  estimateRange,
  formatMoney,
  formatPrice,
  isFresh,
  ladder,
  nmRangeOf,
  parsePrice,
  sanitizeAsking,
  verdictFor,
} from './price';

const nm = { low: 40, high: 60 };

describe('estimateRange', () => {
  it('scales the NM range by the grade share', () => {
    expect(estimateRange(nm, 'NM')).toEqual({ low: 40, high: 60 });
    expect(estimateRange(nm, 'VG+')).toEqual({ low: 20, high: 30 });
    expect(estimateRange(nm, 'VG')).toEqual({ low: 10, high: 15 });
    expect(estimateRange(nm, 'Sealed')).toEqual({ low: 52, high: 78 });
  });
  it('never drops below the $3 floor', () => {
    expect(estimateRange(nm, 'P')).toEqual({ low: 3, high: 3 });
    expect(estimateRange({ low: 5, high: 18 }, 'G')).toEqual({ low: 3, high: 3 });
  });
});

describe('nmRangeOf', () => {
  it('returns the range when both ends are set', () => {
    expect(nmRangeOf({ nmEstimateLow: 12, nmEstimateHigh: 32 })).toEqual({ low: 12, high: 32 });
  });
  it('returns null when either end is missing', () => {
    expect(nmRangeOf({ nmEstimateLow: null, nmEstimateHigh: 32 })).toBeNull();
    expect(nmRangeOf({ nmEstimateLow: null, nmEstimateHigh: null })).toBeNull();
  });
});

describe('verdictFor', () => {
  const range = { low: 10, high: 15 };
  it('says good buy under the range', () => {
    expect(verdictFor(9, range)?.word).toBe('Good buy');
  });
  it('says fair inside the range, inclusive', () => {
    expect(verdictFor(10, range)?.word).toBe('Fair');
    expect(verdictFor(15, range)?.word).toBe('Fair');
  });
  it('says overpriced above the range', () => {
    expect(verdictFor(16, range)?.word).toBe('Overpriced');
  });
  it('says nothing without a usable asking price', () => {
    expect(verdictFor(null, range)).toBeNull();
    expect(verdictFor(Number.NaN, range)).toBeNull();
    expect(verdictFor(-1, range)).toBeNull();
  });
});

describe('formatMoney', () => {
  it('drops the cents on whole dollars', () => {
    expect(formatMoney(15)).toBe('$15');
    expect(formatMoney(15.5)).toBe('$15.50');
  });
});

describe('parsePrice', () => {
  it('reads plain, dollar-signed and decimal prices', () => {
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('15')).toBe(15);
    expect(parsePrice('$15')).toBe(15);
    expect(parsePrice('15.5')).toBe(15.5);
  });
  it('reads a comma as a decimal point, or as a thousands separator before exactly three digits', () => {
    expect(parsePrice('15,50')).toBe(15.5);
    expect(parsePrice('1,200')).toBe(1200);
  });
  it('rounds to cents and refuses what is not a number', () => {
    expect(parsePrice('15.555')).toBe(15.56);
    expect(parsePrice('.')).toBeNull();
    expect(parsePrice('abc')).toBeNull();
  });
});

describe('sanitizeAsking', () => {
  it('keeps digits and at most one dot or comma', () => {
    expect(sanitizeAsking('15,5,0')).toBe('15,50');
    expect(sanitizeAsking('$1.2.3')).toBe('1.23');
    expect(sanitizeAsking('12')).toBe('12');
  });
});

const set = (grades: Record<string, number>) => ({ currency: 'USD', grades, fetchedAt: '2026-11-29T10:00:00Z' }) as never;

describe('ceilingFor', () => {
  it('rounds the Discogs suggestion', () => {
    expect(ceilingFor(set({ NM: 12.81 }), 'NM')).toBe(13);
  });
  it('never goes under the floor', () => {
    expect(ceilingFor(set({ VG: 2.26 }), 'VG')).toBe(3);
  });
  it('prices Sealed as M', () => {
    expect(ceilingFor(set({ M: 14.32 }), 'Sealed')).toBe(14);
  });
  it('is null for a grade Discogs has no price for', () => {
    expect(ceilingFor(set({ NM: 12.81 }), 'VG+')).toBeNull();
    expect(ceilingFor(set({ NM: 12.81 }), 'Sealed')).toBeNull();
  });
});

describe('ladder', () => {
  const rows = ladder(set({ M: 30, NM: 20, 'VG+': 12, VG: 8, P: 2 }));
  it('leaves out missing grades, in grade order', () => {
    expect(rows.map((r) => r.grade)).toEqual(['Sealed', 'M', 'NM', 'VG+', 'VG', 'P']);
  });
  it('labels Sealed', () => {
    expect(rows[0]).toEqual({ grade: 'Sealed', label: 'Sealed (as M)', ceiling: 30, maySkip: false });
    expect(rows[1].label).toBe('M');
  });
  it('marks VG, G+, G and P as may skip', () => {
    expect(rows.filter((r) => r.maySkip).map((r) => r.grade)).toEqual(['VG', 'P']);
    expect(rows.find((r) => r.grade === 'P')?.ceiling).toBe(3);
  });
});

describe('discogsVerdict', () => {
  it('is a good buy at or under 75% of the ceiling', () => {
    expect(discogsVerdict(15, 20)).toEqual({ tone: 'teal', word: 'Good buy', line: 'Well under what Discogs suggests. Take it.' });
  });
  it('is fair above that, up to the ceiling', () => {
    expect(discogsVerdict(15.01, 20)).toEqual({ tone: 'bourbon', word: 'Fair', line: 'At or under what Discogs suggests.' });
    expect(discogsVerdict(20, 20)?.word).toBe('Fair');
  });
  it('is overpriced above the ceiling', () => {
    expect(discogsVerdict(20.01, 20)).toEqual({ tone: 'brick', word: 'Overpriced', line: 'More than it costs online. Haggle or walk.' });
  });
  it('has no verdict without a usable asking price', () => {
    expect(discogsVerdict(null, 20)).toBeNull();
    expect(discogsVerdict(NaN, 20)).toBeNull();
    expect(discogsVerdict(-1, 20)).toBeNull();
  });
});

describe('isFresh', () => {
  const t = Date.parse('2026-11-29T10:00:00Z');
  it('is fresh just under 6 hours', () => {
    expect(isFresh('2026-11-29T10:00:00Z', t + 5 * 3_600_000 + 59 * 60_000)).toBe(true);
  });
  it('is stale at exactly 6 hours', () => {
    expect(isFresh('2026-11-29T10:00:00Z', t + 6 * 3_600_000)).toBe(false);
  });
  it('is stale when the date cannot be read', () => {
    expect(isFresh('nonsense', t)).toBe(false);
  });
});

describe('formatPrice', () => {
  it('uses the dollar sign for USD', () => {
    expect(formatPrice(22, 'USD')).toBe('$22');
  });
  it('puts the code in front of other currencies', () => {
    expect(formatPrice(22, 'EUR')).toBe('EUR 22');
  });
});
