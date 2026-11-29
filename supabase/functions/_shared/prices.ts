// Pure helpers and the Discogs price-suggestions request, for the discogs-prices Edge Function.
// Web-standard fetch only, no Deno APIs, so the same file runs under Deno and under Vitest.
import { type Answer, DISCOGS_TIMEOUT_MS, remainingOf, USER_AGENT } from './discogs.ts';

export { remainingOf };

export type PriceGrade = 'M' | 'NM' | 'VG+' | 'VG' | 'G+' | 'G' | 'P';
export type PriceSet = { currency: string; grades: Partial<Record<PriceGrade, number>>; fetchedAt: string };

/** Discogs' grade names. Fair has no PriceGrade, so it is dropped. */
const GRADE_OF: Record<string, PriceGrade> = {
  'Mint (M)': 'M',
  'Near Mint (NM or M-)': 'NM',
  'Very Good Plus (VG+)': 'VG+',
  'Very Good (VG)': 'VG',
  'Good Plus (G+)': 'G+',
  'Good (G)': 'G',
  'Poor (P)': 'P',
};

/** The whole call, all ids together, stays inside this. */
const BUDGET_MS = 50_000;
const MAX_IDS = 7;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A price-suggestions reply as a PriceSet, or null when it has no usable grade. */
export function shapePrices(json: unknown, fetchedAt: string): PriceSet | null {
  if (!isObject(json)) return null;
  const grades: Partial<Record<PriceGrade, number>> = {};
  let currency: string | null = null;
  for (const [name, entry] of Object.entries(json)) {
    const grade = GRADE_OF[name];
    if (!grade || !isObject(entry)) continue;
    const { value } = entry;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
    grades[grade] = value;
    if (currency === null && typeof entry.currency === 'string' && entry.currency !== '') currency = entry.currency;
  }
  return currency === null ? null : { currency, grades, fetchedAt };
}

/** 1 to 7 distinct positive integers, else null. */
export function cleanReleaseIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_IDS) return null;
  if (!raw.every((id) => typeof id === 'number' && Number.isInteger(id) && id > 0)) return null;
  return new Set(raw).size === raw.length ? (raw as number[]) : null;
}

const DOWN: Answer = { status: 502, body: { error: 'discogs-down' } };

async function sellerSettingsMissing(res: Response): Promise<boolean> {
  try {
    const message = (await res.json() as { message?: unknown } | null)?.message;
    return typeof message === 'string' && /seller settings/i.test(message);
  } catch {
    return false;
  }
}

/** Ask Discogs for the price suggestions of each release, one after another, and answer
 *  `{ prices, remaining }` keyed by release id. One failed id fails the whole call. Logs say only
 *  what went wrong: never the URL, the headers or the token. */
export async function askPrices(
  ids: number[],
  token: string | undefined,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Answer> {
  if (!token) {
    console.error('discogs: DISCOGS_TOKEN is not set');
    return DOWN;
  }
  const started = now().getTime();
  const prices: Record<string, PriceSet | null> = {};
  let remaining: number | null = null;
  try {
    for (const id of ids) {
      const left = BUDGET_MS - (now().getTime() - started);
      if (left <= 0) {
        console.error('discogs: out of time');
        return DOWN;
      }
      const res = await fetchFn(`https://api.discogs.com/marketplace/price_suggestions/${id}`, {
        headers: { Authorization: `Discogs token=${token}`, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(Math.min(DISCOGS_TIMEOUT_MS, left)),
      });
      if (res.status === 429) return { status: 429, body: { error: 'rate-limited' } };
      // Discogs answers a token user without seller settings with 404 and "You must fill out your
      // seller settings first." (seen 2026-11-29). A 404 without that message is still a failure.
      if (res.status >= 400 && res.status < 500 && (await sellerSettingsMissing(res))) {
        return { status: 409, body: { error: 'seller-settings' } };
      }
      if (!res.ok) {
        console.error(`discogs: Discogs answered ${res.status}`);
        return DOWN;
      }
      remaining = remainingOf(res);
      prices[String(id)] = shapePrices(await res.json(), now().toISOString());
    }
    return { status: 200, body: { prices, remaining } };
  } catch (e) {
    const name = (e as { name?: unknown } | null)?.name;
    console.error(`discogs: ${typeof name === 'string' ? name : 'unknown error'}`);
    return DOWN;
  }
}
