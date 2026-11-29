import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/price-suggestions.json';
import { askPrices, cleanReleaseIds, remainingOf, shapePrices } from './prices';

const TOKEN = 'secret-token-123';
const NOW = '2026-11-29T10:00:00.000Z';

describe('shapePrices', () => {
  it('maps the documented reply and drops Fair', () => {
    const set = shapePrices(fixture, NOW)!;
    expect(set.currency).toBe('USD');
    expect(set.fetchedAt).toBe(NOW);
    expect(Object.keys(set.grades).sort()).toEqual(['G', 'G+', 'M', 'NM', 'P', 'VG', 'VG+']);
    expect(set.grades.M).toBeCloseTo(14.3191391);
    expect(set.grades.NM).toBeCloseTo(12.8118613);
    expect(set.grades['VG+']).toBeCloseTo(9.7973057);
    expect(set.grades.VG).toBeCloseTo(6.7827501);
    expect(set.grades['G+']).toBeCloseTo(3.7681945);
    expect(set.grades.G).toBeCloseTo(2.2609167);
    expect(set.grades.P).toBeCloseTo(0.7536389);
    expect(set.grades).not.toHaveProperty('F');
  });
  it('gives null for nothing usable', () => {
    expect(shapePrices({}, NOW)).toBeNull();
    expect(shapePrices(null, NOW)).toBeNull();
    expect(shapePrices({ 'Near Mint (NM or M-)': { value: 'x' } }, NOW)).toBeNull();
    expect(shapePrices({ 'Fair (F)': { currency: 'USD', value: 1 } }, NOW)).toBeNull();
  });
  it('drops a negative or zero value', () => {
    const set = shapePrices({ 'Mint (M)': { currency: 'USD', value: -3 }, 'Poor (P)': { currency: 'USD', value: 2 } }, NOW)!;
    expect(set.grades).toEqual({ P: 2 });
    expect(shapePrices({ 'Mint (M)': { currency: 'USD', value: 0 } }, NOW)).toBeNull();
  });
});

describe('cleanReleaseIds', () => {
  it('accepts 1 to 7 distinct positive integers', () => {
    expect(cleanReleaseIds([1])).toEqual([1]);
    expect(cleanReleaseIds([1, 2, 3, 4, 5, 6, 7])).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it('rejects anything else', () => {
    expect(cleanReleaseIds([])).toBeNull();
    expect(cleanReleaseIds([0])).toBeNull();
    expect(cleanReleaseIds([1, 1])).toBeNull();
    expect(cleanReleaseIds([1, 2, 3, 4, 5, 6, 7, 8])).toBeNull();
    expect(cleanReleaseIds([1.5])).toBeNull();
    expect(cleanReleaseIds('1')).toBeNull();
  });
});

describe('remainingOf', () => {
  it('reads the rate-limit header', () => {
    const h = (v?: string) => new Response('{}', { headers: v === undefined ? {} : { 'X-Discogs-Ratelimit-Remaining': v } });
    expect(remainingOf(h('57'))).toBe(57);
    expect(remainingOf(h('0'))).toBe(0);
    expect(remainingOf(h())).toBeNull();
    expect(remainingOf(h('-1'))).toBeNull();
    expect(remainingOf(h('abc'))).toBeNull();
  });
});

describe('askPrices', () => {
  afterEach(() => vi.restoreAllMocks());
  const quietLog = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  const ok = (remaining: string) =>
    new Response(JSON.stringify(fixture), { status: 200, headers: { 'X-Discogs-Ratelimit-Remaining': remaining } });
  const NOW_FN = () => new Date(NOW);

  it('asks one id after another, and keys prices by id', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok('59')).mockResolvedValueOnce(ok('58'));
    const answer = await askPrices([249504, 7], TOKEN, fetchMock, NOW_FN);
    expect(answer.status).toBe(200);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://api.discogs.com/marketplace/price_suggestions/249504',
      'https://api.discogs.com/marketplace/price_suggestions/7',
    ]);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: `Discogs token=${TOKEN}`,
      'User-Agent': 'TheShelf/1.0 +https://the-shelf-sigma.vercel.app',
    });
    const body = answer.body as { prices: Record<string, { currency: string; fetchedAt: string }>; remaining: number | null };
    expect(Object.keys(body.prices)).toEqual(['7', '249504']);
    expect(body.prices['249504'].currency).toBe('USD');
    expect(body.prices['249504'].fetchedAt).toBe(NOW);
    expect(body.remaining).toBe(58);
  });

  it('gives null for a release with no prices', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const answer = await askPrices([5], TOKEN, fetchMock, NOW_FN);
    expect(answer).toEqual({ status: 200, body: { prices: { '5': null }, remaining: null } });
  });

  it('answers 429 when any request is rate limited', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok('1')).mockResolvedValueOnce(new Response('{}', { status: 429 }));
    expect(await askPrices([1, 2], TOKEN, fetchMock, NOW_FN)).toEqual({ status: 429, body: { error: 'rate-limited' } });
  });

  it("answers 409 for Discogs' real seller-settings refusal: a 404 with that message (seen 2026-11-29)", async () => {
    const res = new Response(JSON.stringify({ message: 'You must fill out your seller settings first.' }), { status: 404 });
    expect(await askPrices([1], TOKEN, vi.fn().mockResolvedValue(res), NOW_FN)).toEqual({ status: 409, body: { error: 'seller-settings' } });
  });

  it('answers 502 for a 500, a plain 404, a 4xx without that message, and a rejected fetch', async () => {
    quietLog();
    const down = { status: 502, body: { error: 'discogs-down' } };
    expect(await askPrices([1], TOKEN, vi.fn().mockResolvedValue(new Response('{}', { status: 500 })), NOW_FN)).toEqual(down);
    const notFound = new Response(JSON.stringify({ message: 'The requested resource was not found.' }), { status: 404 });
    expect(await askPrices([1], TOKEN, vi.fn().mockResolvedValue(notFound), NOW_FN)).toEqual(down);
    expect(await askPrices([1], TOKEN, vi.fn().mockResolvedValue(new Response('nope', { status: 403 })), NOW_FN)).toEqual(down);
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
    expect(await askPrices([1], TOKEN, vi.fn().mockRejectedValue(timeout), NOW_FN)).toEqual(down);
  });

  it('answers 502 with no fetch when there is no token', async () => {
    quietLog();
    const fetchMock = vi.fn();
    expect(await askPrices([1], undefined, fetchMock, NOW_FN)).toEqual({ status: 502, body: { error: 'discogs-down' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives each request min(15 s, the time left of 50 s)', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    let t = 0;
    const clock = () => new Date(t);
    const fetchMock = vi.fn().mockImplementation(async () => {
      t += 20_000;
      return ok('5');
    });
    await askPrices([1, 2, 3], TOKEN, fetchMock, clock);
    expect(timeout.mock.calls.map((c) => c[0])).toEqual([15_000, 15_000, 10_000]);
  });

  it('answers 502 when the 50 s is used up', async () => {
    quietLog();
    let t = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      t += 50_000;
      return ok('5');
    });
    const answer = await askPrices([1, 2], TOKEN, fetchMock, () => new Date(t));
    expect(answer).toEqual({ status: 502, body: { error: 'discogs-down' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
