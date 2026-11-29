# Plan 7: Real Discogs prices (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The price check says **"Pay up to $X for {grade}"** from Discogs' suggested price for the exact pressing in hand. It works for wants, upgrades and any record picked up at a sale, works offline after **Get ready for the sale**, and comes with a per-person **Keep track of what I paid** switch.

**Architecture:**
- **Server:** a new Edge Function `discogs-prices` (per-grade price suggestions for up to 7 Discogs releases) and a widened `discogs-search` (artist/title/catno search, 6 or 12 per page). Both pass back Discogs' requests-left count. Prices are never stored on the server.
- **Phone:** two new Dexie stores (`prices`, `prepared`) hold prices and prepared pressing lists for at most 6 hours. Pure price maths lives in `src/domain/price.ts`.
- **Screens:** the price check gains a pressing picker and the Discogs headline and ladder. A new `/price/pressing/:releaseId` route prices a Discogs card that isn't in the collection, and the Show screen gains an **On Discogs** section.
- **Spending switch:** one migration adds `profiles.tracks_spending`.

**Tech Stack:** React 19, TypeScript, Dexie 4, Zod 4, Vitest, Supabase Postgres (PGlite tests), Deno Edge Functions.

**Spec:** `docs/superpowers/specs/2026-11-29-plan-7-discogs-prices-design.md`. Read it before any task. Section numbers below (§5.1 …) refer to it.

## Global Constraints

- **Wording, verbatim** (curly apostrophes):
  - `Pay up to`, `$22 for VG+` (form: `{price} for {grade}`), `Discogs suggests {price} · fetched {time}`, `Data provided by Discogs`
  - `Different pressing`, `Which pressing is this?`, `Catalog number`, `Sealed (as M)`, `may skip`
  - `Good buy` / `Well under what Discogs suggests. Take it.`; `Fair` / `At or under what Discogs suggests.`; `Overpriced` / `More than it costs online. Haggle or walk.`
  - `Asking Discogs…`, `Discogs has no price for this pressing yet.`, `Needs signal to price this.`, `Next time, tap Get ready before the sale.`
  - `Discogs is busy. Wait a minute and try again.`, `Discogs isn’t responding. Try again.`, `Try again`
  - `Discogs prices need the seller settings filled in on the Discogs account.`
  - `Yours`, `On Discogs`, `Search Discogs`, `Needs signal to search Discogs.`, `Not here? Bought it`
  - `Own it`, `Want list`, `Upgrade`, `In New arrivals`
  - `Get ready for the sale`, `Get ready`, `Fetches prices so they work without signal. Lasts 6 hours.`, `Getting ready… {n} of {total}`, `Ready until {time} · {n} wants`, `Not ready for the sale`, `Got {n} of {total} ready. Try again with signal.`
  - `Keep track of what I paid`, `Logs {grade}`, `Logs {grade} · {price} paid`
- **Numbers:**
  - Ceiling `max(3, Math.round(value))`. **Good buy** when asking ≤ `0.75 ×` ceiling; **Fair** when ≤ ceiling; **Overpriced** above.
  - Freshness **6 h** (`6 * 60 * 60 * 1000` ms): never shown at or past it.
  - Picker and Show screen: **12** results. Get ready: top **6** pressings plus the linked one, so ≤ **7** ids per prices call.
  - Get ready ≤ **50** Discogs requests a minute from one phone, and waits **60 s** whenever `remaining` < **10** or after a 429.
  - App timeouts: search 20 s (existing), prices **20 s** for ≤ 2 ids and **60 s** for more. Server: each Discogs request ≤ **15 s**, and the whole prices call ≤ **50 s**.
  - The starting grade is **VG+**, then the last grade tapped (meta key `priceGrade`).
- **Grade names from Discogs:** `Mint (M)`→`M`, `Near Mint (NM or M-)`→`NM`, `Very Good Plus (VG+)`→`VG+`, `Very Good (VG)`→`VG`, `Good Plus (G+)`→`G+`, `Good (G)`→`G`, `Poor (P)`→`P`. `Fair (F)` and unknown keys are dropped. Sealed uses M. **May skip:** VG, G+, G, P.
- **Discogs terms:** prices live only in Dexie `prices` / `prepared` (no thumbnails there), never in Supabase, logs or any other service. `Data provided by Discogs` sits next to every price and Discogs list, linked to `https://www.discogs.com/release/{id}` (or the search page for lists), `target="_blank" rel="noopener"`, no `nofollow`.
- **Same-record test:** `normalise` from `src/domain/search.ts`.
- **Tap targets** ≥ 48 px (`h-12`).
- **Logs** in functions name only Discogs' status or an error's name: never URLs, headers, tokens, artists or titles.
- **Approval:** each of these needs Kahrman's explicit OK, one at a time: deploying the functions (all five together: `_shared` changes); applying the migration (before the app); pushing; merging to `main`. Never ask for or handle the token.
- **Commits:** messages end with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A price goes stale while the screen stays open** (left open across the 6-hour mark, or the phone was asleep). The headline disappears and the screen falls back as if never fetched. Task 6 (`usePrices` re-checks freshness each minute).
2. **Signal drops after a price was fetched.** A fresh cached price keeps showing with its fetch time; it never becomes an error. Task 6.
3. **Undo after Bought it with a pressing chosen** puts back the record's previous label, catalog, year, format and Discogs id, including nulls. Task 5.
4. **Typing a new query while a Discogs search is in flight.** The old answer must never appear under the new query. Task 7.
5. **The looser match** (`Bill Evans` vs `Bill Evans Trio`) must not grab a different album: titles must still be equal, and deleted records never match. Task 5.

---

### Task 1: Server: prices function and the wider search

**Files:**
- Create: `supabase/functions/_shared/prices.ts`, `supabase/functions/_shared/prices.test.ts`, `supabase/functions/_shared/fixtures/price-suggestions.json` (the docs' example reply), `supabase/functions/discogs-prices/index.ts`
- Modify: `supabase/functions/_shared/discogs.ts` (+ its test), `supabase/functions/_shared/shape.ts` (+ test), `supabase/functions/discogs-search/index.ts`, `supabase/config.toml` (`[functions.discogs-prices] verify_jwt = true`, as for the others)

**Interfaces:**
- Produces in `_shared/prices.ts`:
  - `type PriceGrade = 'M' | 'NM' | 'VG+' | 'VG' | 'G+' | 'G' | 'P'`
  - `type PriceSet = { currency: string; grades: Partial<Record<PriceGrade, number>>; fetchedAt: string }`
  - `shapePrices(json: unknown, fetchedAt: string): PriceSet | null`: maps names as in Global Constraints; a value must be a finite number > 0; currency is the first valid entry's; `{}` or no valid grade → `null`.
  - `cleanReleaseIds(raw: unknown): number[] | null`: an array of 1–7 **distinct** positive integers, else `null`.
  - `remainingOf(res: Response): number | null`: `X-Discogs-Ratelimit-Remaining` as an integer ≥ 0, else `null`.
  - `askPrices(ids: number[], token: string | undefined, fetchFn = fetch, now = () => new Date()): Promise<Answer>`: one `GET https://api.discogs.com/marketplace/price_suggestions/{id}` after another, with search's headers. Each request gets `min(15 000, time left of 50 000)` ms. Answers:
    - 200 `{ prices: Record<string, PriceSet | null>, remaining: number | null }`
    - 429 `{ error: 'rate-limited' }`
    - 409 `{ error: 'seller-settings' }`: any 4xx other than 404 and 429 whose JSON `message` matches `/seller settings/i`. *Provisional: Task 2 confirms Discogs' real answer.*
    - 502 `{ error: 'discogs-down' }` for anything else, including a 404 or a missing token.
    - One failed id fails the whole call.
- `discogs.ts`: `searchDiscogsWith(params, token, fetchFn, timeoutMs, perPage: 6 | 12 = 6)`. Its 200 body gains `remaining`. `askDiscogs` is unchanged.
- `shape.ts`:
  - `type SearchRequest = { params: Record<string, string>; perPage: 6 | 12 }`
  - `cleanSearch(body: unknown): SearchRequest | null`. Two shapes are accepted:
    - `{ query }`, with `cleanQuery`'s rule → `{ q, format: 'Vinyl' }`;
    - `{ artist, title, catno? }`, where artist and title trim to 1–200 and catno to 1–50 if given → `{ artist, release_title, catno?, format: 'Vinyl' }`.

    `perPage` is 6 (default) or 12, else `null`.
- `discogs-search/index.ts` uses `cleanSearch` and passes `perPage`. `discogs-prices/index.ts` copies `discogs-search`'s wrapper (CORS, `signedInUser`, 401 `not-signed-in`, 405, 500 `not-configured`), reads `{ releaseIds }`, answers 400 `bad-ids` when `cleanReleaseIds` rejects, then returns `askPrices`.

- [ ] **Step 1: Write the failing tests** in `prices.test.ts`, `discogs.test.ts` and `shape.test.ts`:
  - **`shapePrices`:**
    - the fixture gives `{ currency: 'USD', grades: { M: 14.3191391, NM: 12.8118613, 'VG+': 9.7973057, VG: 6.7827501, 'G+': 3.7681945, G: 2.2609167, P: 0.7536389 } }` (within `toBeCloseTo`), with no `F`;
    - `{}` → `null`;
    - `{ 'Near Mint (NM or M-)': { value: 'x' } }` → `null`;
    - a negative value is dropped.
  - **`cleanReleaseIds`:** `[1]` ok, and 7 ids ok; `[]`, `[0]`, `[1, 1]`, 8 ids, `[1.5]` and `'1'` → `null`.
  - **`askPrices` with a stub `fetchFn`:**
    - two ids → two calls in order, and `prices` keyed `'249504'`;
    - a 429 on the second → 429;
    - 403 `{ message: 'You must fill out your seller settings first.' }` → 409;
    - a 500 → 502;
    - a rejected fetch (a `TimeoutError`) → 502;
    - `remaining` read from the last response's header;
    - no token → 502 and no fetch.
  - **`cleanSearch`:** `{ query: 'sade' }` → `q` + `format`; `{ artist: 'Bill Evans', title: 'Sunday at the Village Vanguard', catno: 'RLP 9376' }` → `artist`, `release_title`, `catno`; `{ artist: '' , title: 'x' }`, `perPage: 7` and `{}` → `null`.
  - **`searchDiscogsWith`:** `perPage` 12 puts `per_page=12` in the URL; the 200 body carries `remaining`.
- [ ] **Step 2:** Run `npx vitest run supabase/functions` and expect FAIL.
- [ ] **Step 3:** Implement the interfaces above. `index.ts` stays a thin wrapper.
- [ ] **Step 4:** Run `npx vitest run supabase/functions && npx tsc -b` and expect PASS.
- [ ] **Step 5:** Commit: `feat(discogs): discogs-prices function, and search by artist, title and catalog`.

---

### Task 2: Prove prices work (controller, with Kahrman)

This task is run by the controller, not a subagent. **(OK)** steps need Kahrman's explicit yes.

- [ ] **Step 1 (OK): Deploy all five functions:** `npx supabase functions deploy discogs-search discogs-prices identify-record fun-fact suggest-records --project-ref rlhhrzkaosngafcoxaas`. The deploy is the Deno type check.
- [ ] **Step 2: Unsigned call:** `discogs-prices` without a sign-in → 401.
- [ ] **Step 3: One signed-in call** for release `249504` (the docs' example) and for one of Kahrman's 3 linked records. Use a short-lived access token from the app's session in the browser pane, never the Discogs token.
  - If 200 with prices: record them in the handoff notes (values and currency only).
  - If refused: record Discogs' exact status and `message` from the function logs (temporarily log the message text, never the token), fix `askPrices`' seller-settings mapping to match, and ask Kahrman to fill in what Discogs wants. Then redeploy (OK again) and retry.
- [ ] **Step 4:** Read the function logs: no errors, and nothing beyond statuses and error names.
- [ ] **Step 5:** Commit any mapping fix: `fix(discogs): match Discogs' real seller-settings refusal`.

---

### Task 3: Price maths (pure)

**Files:**
- Modify: `src/domain/price.ts`, `src/domain/price.test.ts`

**Interfaces:**
- Consumes: `PriceSet`, `PriceGrade` (Task 1), imported type-only from `../../supabase/functions/_shared/prices`, the way `backend.ts` imports `shape`.
- Produces in `src/domain/price.ts`:
  - `PRICE_TTL_MS = 21_600_000`, `GOOD_BUY_SHARE = 0.75`, `MAY_SKIP: readonly Grade[] = ['VG', 'G+', 'G', 'P']`
  - `ceilingFor(set: PriceSet, grade: Grade): number | null` (Sealed → M; missing → null; else `max(PRICE_FLOOR, round)`)
  - `ladder(set: PriceSet): { grade: Grade; label: string; ceiling: number; maySkip: boolean }[]` in `GRADE_KEYS` order, missing grades left out, Sealed labelled `Sealed (as M)`
  - `discogsVerdict(asking: number | null, ceiling: number): Verdict | null`, reusing `Verdict` and the §5.1 words and lines
  - `isFresh(fetchedAt: string, now: number): boolean` (`now − fetchedAt < PRICE_TTL_MS`; an unparseable date is not fresh)
  - `formatPrice(n: number, currency: string): string` (`USD` → `formatMoney`; others `EUR 22`)
- `estimateRange` and `verdictFor` stay unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `ceilingFor` of `{ NM: 12.81 }` at NM → 13; `{ VG: 2.26 }` → 3 (floor); Sealed with `{ M: 14.32 }` → 14; a missing grade → null.
  - `ladder` leaves out missing grades, labels Sealed, and marks VG/G+/G/P `maySkip`.
  - `discogsVerdict` at ceiling 20: 15 → Good buy (exactly 0.75), 15.01 → Fair, 20 → Fair, 20.01 → Overpriced; null, NaN and −1 → null.
  - `isFresh` at 5 h 59 m → true, at exactly 6 h → false, `'nonsense'` → false.
  - `formatPrice(22, 'USD')` → `$22`; `formatPrice(22, 'EUR')` → `EUR 22`.
- [ ] **Step 2:** Run `npx vitest run src/domain/price.test.ts` and expect FAIL. Implement, run again, and expect PASS.
- [ ] **Step 3:** Commit: `feat(price): pay-up-to ceilings, ladder and verdict from Discogs prices`.

---

### Task 4: Data layer: backend calls and the phone's price cache

**Files:**
- Modify: `src/data/backend.ts`, `src/data/supabaseBackend.ts` (+ test), `src/test/fakeBackend.ts` (+ test), `src/data/db.ts` (+ `dbUpgrade.test.ts`), `src/data/useSync.ts`
- Create: `src/data/prices.ts`, `src/data/prices.test.ts`

**Interfaces:**
- **`backend.ts`:**
  - re-exports `PriceSet`, `PriceGrade` type-only;
  - `type PressingQuery = { artist: string; title: string; catno?: string }`;
  - `searchDiscogs(query: string | PressingQuery, opts?: { perPage?: 6 | 12 }): Promise<FoundRecord[]>`. Existing string callers are unchanged. A `PressingQuery` with a blank artist or title resolves `[]` without a call.
  - `discogsPrices(releaseIds: number[]): Promise<{ prices: Record<number, PriceSet | null>; remaining: number | null }>`
  - `DISCOGS_MESSAGES` gains `busy: 'Discogs is busy. Wait a minute and try again.'`, `priceDown: 'Discogs isn’t responding. Try again.'` and `sellerSettings: 'Discogs prices need the seller settings filled in on the Discogs account.'`
- **`supabaseBackend.discogsPrices`:** the same session, fetch and offline rules as `searchDiscogs`, with the timeouts from Global Constraints. 401 → `'Sign in again to search.'`, 429 → `busy`, 409 → `sellerSettings`, other → `priceDown`, NO_SIGNAL when offline. Keys are turned back into numbers.
- **`FakeBackend`:** `discogsPrices` returns from `priceSets: Map<number, PriceSet | null>`; `pricesFail: 'rate-limited' | 'down' | 'seller-settings' | null`; `priceCalls: number[][]`; `remaining: number | null = null`. `discogsCalls` widens to `(string | PressingQuery)[]`. Offline → NO_SIGNAL.
- **Dexie v9:** stores `prices: 'releaseId'` and `prepared: 'recordId'`, both added to `everything()` so sign-out clears them. No upgrade function and no re-pull.
- **`src/data/prices.ts`:**
  - `type CachedPrice = { releaseId: number; set: PriceSet | null; fetchedAt: string }` (`set: null` = Discogs has none)
  - `type Prepared = { recordId: string; pressings: FoundRecord[]; fetchedAt: string }` (pressings saved with `thumb: null`)
  - `savePrices(db, prices: Record<number, PriceSet | null>, fetchedAt: string): Promise<void>`
  - `freshPrice(db, releaseId: number, now: number): Promise<CachedPrice | undefined>`
  - `savePrepared(db, p: Prepared): Promise<void>`; `freshPrepared(db, recordId: string, now: number): Promise<Prepared | undefined>`
  - `purgeStale(db, now: number): Promise<void>`: deletes rows in both stores whose `fetchedAt` isn't fresh
  - `PRICE_GRADE_KEY = 'priceGrade'`; `getPriceGrade(db): Promise<Grade>` (VG+ when unset or invalid); `setPriceGrade(db, g: Grade): Promise<void>`
- **`useSync.ts`:** calls `purgeStale(db, Date.now())` on start and whenever the app becomes visible, next to the existing visibility handler. A failure is logged, never thrown.

- [ ] **Step 1: Write the failing tests:**
  - **`supabaseBackend.test.ts`** (stubbed fetch, as the existing search tests): each status → its message; an object query sends `{ artist, title, catno, perPage }`; prices keys come back as numbers; the timeout is 60 s for 3 ids.
  - **`fakeBackend.test.ts`:** canned prices, each failure and offline.
  - **`prices.test.ts`:** save then `freshPrice` at +5 h 59 m → found, at +6 h → `undefined`; `purgeStale` removes only the stale rows of both stores; saved pressings have `thumb: null`; `getPriceGrade` → `VG+` by default and after `'nonsense'` is stored, else what was set.
  - **`dbUpgrade.test.ts`:** a v8 notebook opens at v9 with its records and outbox intact; `clearPhone` empties `prices` and `prepared`.
- [ ] **Step 2:** Run them and expect FAIL. Implement, then run `npx vitest run src/data src/test && npx tsc -b` and expect PASS.
- [ ] **Step 3:** Commit: `feat(data): Discogs prices backend call and a 6-hour price cache on the phone`.

---

### Task 5: Actions and card matching (pure)

**Files:**
- Modify: `src/data/actions.ts` (+ `actions.test.ts`)
- Create: `src/domain/matchFound.ts`, `src/domain/matchFound.test.ts`

**Interfaces:**
- **`actions.ts`:**
  - `type Pressing = Pick<FoundRecord, 'releaseId' | 'label' | 'catalog' | 'year' | 'format'>`
  - `boughtIt(r, input: { grade: Grade; pricePaid: number | null; pressing?: Pressing | null }, ctx)`. With a pressing, both the want and upgrade patches also set `label, catalog, year, format, discogsReleaseId`, and undo puts back the record's previous five values. Without one, it's unchanged.
  - `boughtFound(found: FoundRecord, input: { grade: Grade; pricePaid: number | null }, ctx: Ctx & { shelfId: string; newId: string; sections: SortableSection[] }): ActionResult`. It's `addFound`'s fields with `status: 'new_arrival'`, `discGrade: grade`, `pricePaid` and `boughtAt: now`. Undo soft-deletes it. Share the field-building with `addFound` rather than copying it.
- **`matchFound.ts`:**
  - `matchFound(records: ShelfRecord[], found: FoundRecord): ShelfRecord | null`: among records with `deletedAt === null`, in order:
    1. `discogsReleaseId === found.releaseId`;
    2. `findDuplicate`;
    3. the same `normalise(title)`, with one `normalise(artist)` containing the other, and neither empty.
  - `type FoundRole = { tag: 'Want list' | 'Upgrade' | 'Own it' | 'In New arrivals' | null; record: ShelfRecord | null; buyHere: boolean }`
  - `roleOf(match: ShelfRecord | null): FoundRole`:
    - a want → `Want list`, buyHere;
    - owned with an upgrade → `Upgrade`, buyHere;
    - owned → `Own it`;
    - `new_arrival` → `In New arrivals`;
    - none → `null`, buyHere.

    For `Want list` and `Upgrade`, "buy here" means buying through that record.

- [ ] **Step 1: Write the failing tests:**
  - **`boughtIt` with a pressing:** the want patch carries all five pressing fields; undo restores the previous ones, including `null`s; the upgrade case does the same; without a pressing the patches equal today's (existing tests still pass).
  - **`boughtFound`:** a valid `new_arrival` with the found facts, grade, price and `boughtAt`; section from the shelf's sections; `pricePaid: null` accepted; undo soft-deletes.
  - **`matchFound`:**
    - release id beats name;
    - `Bill Evans Trio` / `Sunday at the Village Vanguard` matches a `Bill Evans` want with that title;
    - `Bill Evans Trio` / `Waltz for Debby` doesn't;
    - a deleted record never matches;
    - an empty artist never loose-matches.
  - **`roleOf`:** all five cases.
- [ ] **Step 2:** Run them and expect FAIL. Implement, run `npx vitest run src/data/actions.test.ts src/domain/matchFound.test.ts`, and expect PASS.
- [ ] **Step 3:** Commit: `feat(actions): Bought it keeps the pressing; match Discogs cards to the shelf`.

---

### Task 6: The price check: picker, Discogs headline and ladder

**Files:**
- Create: `src/ui/usePrices.ts` (+ test), `src/ui/usePressings.ts` (+ test), `src/ui/PressingPicker.tsx` (+ test), `src/ui/DiscogsPrice.tsx` (+ test), `src/screens/PressingPriceScreen.tsx` (+ test)
- Modify: `src/ui/PriceCheck.tsx` (+ test), `src/screens/PriceCheckScreen.tsx` (+ test), `src/app/App.tsx` (route `/price/pressing/:releaseId` **before** `/price/:id`)

**Interfaces:**
- Consumes: Tasks 3–5.
- **`usePrices(releaseId: number | null)`** returns `{ status: 'idle' | 'loading' | 'ready' | 'none' | 'error'; set: PriceSet | null; fetchedAt: string | null; error: string | null; offline: boolean; retry: () => void }`:
  - it shows a fresh cached price at once;
  - when online it fetches `discogsPrices([id])`, saves the result and shows it;
  - NO_SIGNAL with a fresh cache keeps the cache and isn't an error;
  - NO_SIGNAL with no cache → `error`, `offline: true`;
  - other errors → `error` with the backend message;
  - it re-checks freshness every 60 s and drops to `idle` once stale (Review Focus 1).
- **`usePressings(q: PressingQuery, recordId: string | null)`** returns `{ status; pressings: FoundRecord[]; error; offline }`:
  - online: `searchDiscogs(q, { perPage: 12 })`;
  - offline: the fresh `prepared` list for `recordId`, filtered on the phone by `normalise(catno)` contained in `normalise(catalog)`;
  - a changed `q` discards an answer still in flight.
- **`PressingPicker({ query: PressingQuery; recordId: string | null; onPick: (f: FoundRecord) => void })`**: §5.2's heading, the `Catalog number` box (searches on Enter), the rows (with a live thumbnail only online), and the credit linked to `https://www.discogs.com/search/?q={artist} {title}&type=release`.
- **`DiscogsPrice({ releaseId: number; grade: Grade; asking: number | null; onUnavailable: (unavailable: boolean) => void })`**: the headline, fetch line, credit, ladder (`ladder()`, chosen grade highlighted) and verdict (`discogsVerdict`), with every state in §5.1's table. It reports `unavailable = true` for `none`, `error` and `idle`, so the parent can show the estimate.
- **`PriceCheck` props** become `{ artist: string; title: string; recordId: string | null; initialPressing: (Pressing & { country?: string | null }) | null; estimate: Range | null; valueNote: string | null; buyable: boolean; tracksSpending: boolean; onBought?: (input: BoughtInput) => Promise<void> }`, with `BoughtInput = { grade: Grade; pricePaid: number | null; pressing: Pressing | null }`.
  - **The grade** starts from `getPriceGrade`, and every tap calls `setPriceGrade`.
  - **No pressing:** the picker shows. **A pressing:** the pressing line, `Different pressing` and `DiscogsPrice`.
  - **The estimate block** (today's) shows only when there's no pressing yet, or `DiscogsPrice` is unavailable.
  - **The asking box, Bought it and the `running` guard** are as now. When `tracksSpending` is false, Bought it passes `pricePaid: null` and the line reads `Logs {grade}`.
- **`PriceCheckScreen`:**
  - `initialPressing` comes from `location.state?.pressing` (a `FoundRecord` from the Show screen), else from the record's own facts when `discogsReleaseId` is set, else null;
  - it passes `pressing` to `boughtIt`;
  - `tracksSpending` comes from `useTracksSpending()` (Task 8; until then, pass `true`).
- **`PressingPriceScreen`** (`/price/pressing/:releaseId`):
  - it reads `{ found: FoundRecord; buyable: boolean }` from `location.state`, and without state it `Navigate`s to `/show`;
  - Bought it runs `boughtFound`, offers Undo `In New arrivals`, queues `wantFunFact(db, newId, { notBefore: Date.now() + UNDO_WINDOW_MS + 1000 })`, then hides Bought it;
  - its back link is `Back to search` with `q`, as `PriceCheckScreen`.

- [ ] **Step 1: Write the failing tests:**
  - **`usePrices`** (fake timers, FakeBackend):
    - cache first, then fresh;
    - offline with a cache → ready;
    - offline without → error, offline;
    - `busy` / `priceDown` / `sellerSettings` messages;
    - `none` for a `null` set;
    - a price fetched 5 h 59 m ago drops to `idle` after 2 minutes.
  - **`usePressings`:** online uses 12 per page; offline filters the prepared list by `rlp9376` against `RLP 9376`; a slow first answer arriving after `q` changed is ignored.
  - **`PriceCheck` and `PriceCheckScreen`:**
    - opens on VG+, and after tapping NM a fresh render opens on NM;
    - a want with no release id shows `Which pressing is this?`, and tapping a row shows `Pay up to` and `$13 for NM` from `{ NM: 12.81 }`;
    - a linked record prices at once, with `Different pressing` returning to the picker;
    - asking 9 at a ceiling of 13 → `Good buy`;
    - Bought it after picking sends the pressing fields, and Undo restores them;
    - `tracksSpending=false` → `Logs VG+`, and the patch has `pricePaid: null`;
    - `pricesFail='down'` on a record with an NM estimate shows the estimate, and never both;
    - offline with no cache on a want shows `Needs signal to price this.` and `Next time, tap Get ready before the sale.`
  - **`PressingPriceScreen`:** with state it prices the release; Bought it creates a new arrival with Undo; `buyable: false` hides Bought it; without state it goes to `/show`.
- [ ] **Step 2:** Run them and expect FAIL. Implement, then run `npx vitest run && npx tsc -b && npm run build` and expect PASS.
- [ ] **Step 3:** Commit: `feat(price): pay up to, from Discogs, for the pressing in hand`.

---

### Task 7: The Show screen: On Discogs

**Files:**
- Modify: `src/screens/ShowScreen.tsx` (+ test); extract FindRecord's result card into `src/ui/FoundCard.tsx` (FindRecord uses it; its tests must still pass)

**Interfaces:**
- Consumes: `matchFound`, `roleOf` (Task 5); `searchDiscogs(query, { perPage: 12 })`; the routes from Task 6; `GetReadyLine` (Task 8; until then, leave its slot empty).
- **`FoundCard({ found: FoundRecord; tag: string | null; onOpen: () => void })`:** today's card look, with the optional tag.
- **ShowScreen:**
  - `Yours` (today's list, unchanged and instant);
  - `On Discogs` with a `Search Discogs` button, also triggered by Enter in the box;
  - results held in state keyed by the query they answered (Review Focus 4), and dropped after an hour, on returning to the front, as FindRecord does;
  - offline: `Needs signal to search Discogs.` in place of the button;
  - cards are tagged by `roleOf(matchFound(records, found))`.
- **Tap navigation:**
  - `Want list` / `Upgrade` → `/price/{record.id}?q=…` with `state: { pressing: found }`;
  - `Own it` / `In New arrivals` → `/price/pressing/{releaseId}?q=…` with `state: { found, buyable: false }`;
  - no tag → the same route with `buyable: true`.
- **`Not here? Bought it`** opens `BuyNewSheet`, under the Discogs results, or under Yours before a Discogs search or offline. With no results at all, today's `Not in your collection or want list.` and Bought it stay.

- [ ] **Step 1: Write the failing tests:**
  - typing shows Yours at once, with no Discogs call (`discogsCalls` empty);
  - Enter calls Discogs once with `perPage` 12;
  - the four tag cases, each navigating as above, including the `Bill Evans Trio` card opening the `Bill Evans` want's price check;
  - a slow answer for query A doesn't show after the query becomes B;
  - offline shows `Needs signal to search Discogs.`;
  - `Not here? Bought it` opens the sheet with Discogs results showing;
  - `Data provided by Discogs` is under the results.
- [ ] **Step 2:** Run them and expect FAIL. Implement, then run `npx vitest run && npx tsc -b && npm run build` and expect PASS.
- [ ] **Step 3:** Commit: `feat(show): price any record by searching Discogs at the sale`.

---

### Task 8: Get ready for the sale

**Files:**
- Create: `src/data/getReady.ts` (+ test), `src/app/GetReadyContext.tsx` (+ test), `src/ui/GetReadyLine.tsx`
- Modify: `src/app/App.tsx` (provider inside the signed-in tree), `src/screens/WantListScreen.tsx` (+ test), `src/screens/ShowScreen.tsx` (+ test)

**Interfaces:**
- **`getReady(deps, targets, onProgress)`** in `src/data/getReady.ts`:
  - `deps = { db: ShelfDB; backend: Backend; now: () => number; sleep: (ms: number) => Promise<void>; whenVisible: () => Promise<void>; stopped: () => boolean }`;
  - `targets = ShelfRecord[]`: wants, then upgrades, each sorted by artist then title;
  - `onProgress(done: number, total: number)`;
  - returns `Promise<{ done: number; total: number; stopMessage: string | null }>`.

  Per record:
  1. `await whenVisible()`;
  2. search `{ artist, title }` with 6 per page;
  3. ids = the linked `discogsReleaseId` (if any) + the results' ids, distinct, ≤ 7;
  4. wait until this phone's last-60-s request count + (1 + ids) ≤ 50;
  5. `discogsPrices(ids)`;
  6. `savePrices` + `savePrepared`.

  Then:
  - **`remaining` < 10:** sleep 60 s before the next record.
  - **`busy`:** sleep 60 s and retry the same record, up to 3 times, then stop.
  - **NO_SIGNAL or another error:** stop with `Got {done} of {total} ready. Try again with signal.`
  - **`stopped()`** (sign-out) ends quietly.
  - **A record with no results** counts as done, with nothing saved.
- **`GetReadyContext`:**
  - `useGetReady(): { run: () => void; running: boolean; done: number; total: number; message: string | null }`;
  - one run at a time, app-wide, so it keeps going across screens;
  - `whenVisible` resolves on `visibilitychange` to visible;
  - it stops at sign-out.
- **`GetReadyLine`:** the block in §5.4 (Want list) and the line in §5.3 (Show screen), from `useGetReady` plus a live read of the fresh `prepared` rows for the current targets:
  - `Ready until {earliest fetchedAt + 6 h, as h:mm am/pm} · {n} wants`;
  - `Not ready for the sale` with `Get ready`;
  - `Getting ready… {n} of {total}`;
  - or nothing when there are no targets.

- [ ] **Step 1: Write the failing tests:**
  - **`getReady`** (fake `sleep`/`now`):
    - 5 wants → 5 searches and 5 prices calls, and both stores filled;
    - pacing: 8 records of 7 ids never exceed 50 requests in any 60 s window;
    - `remaining: 5` → a 60 s sleep;
    - `busy` twice, then success → done;
    - `busy` four times → stop message;
    - offline at record 3 → `Got 2 of 5 ready. Try again with signal.`, keeping the first two;
    - the linked release id is included and deduplicated;
    - `stopped()` → ends without a message.
  - **`GetReadyContext`:** a second `run` while running does nothing; progress updates.
  - **Want list / Show:**
    - `Not ready for the sale` → tap → `Getting ready… 1 of 2` → `Ready until … · 2 wants`;
    - an empty want list shows no line;
    - after Get ready, going offline, a want's price check prices from the cache (the picker shows the prepared pressings).
- [ ] **Step 2:** Run them and expect FAIL. Implement, then run `npx vitest run && npx tsc -b && npm run build` and expect PASS.
- [ ] **Step 3:** Commit: `feat(want): get ready for the sale, so prices work without signal`.

---

### Task 9: Keep track of what I paid

**Files:**
- Create: `supabase/migrations/20261129120000_tracks_spending.sql`, `supabase/tests/tracksSpending.test.ts` (harness as in `supabase/tests/suggestions.test.ts`)
- Modify:
  - `src/data/backend.ts`, `supabaseBackend.ts` (+ test), `src/test/fakeBackend.ts` (+ test), `src/data/hooks.ts`
  - `src/screens/SettingsScreen.tsx` (+ test), `src/screens/RecordScreen.tsx` (+ test), `src/ui/RecordForm.tsx` (+ test), `src/ui/BuyNewSheet.tsx` (+ test)
  - `src/screens/PriceCheckScreen.tsx`, `src/screens/PressingPriceScreen.tsx`

**Interfaces:**
- **Migration:** `alter table public.profiles add column tracks_spending boolean not null default true;` and `grant update (tracks_spending) on public.profiles to authenticated;`
- **`Member`** gains `tracksSpending: boolean`. `members()` selects `profiles(display_name, tracks_spending)`, with a missing value → `true`.
- **`Backend.setTracksSpending(userId: string, on: boolean): Promise<void>`:** an update of your own profile row. NO_SIGNAL offline, and other errors as a plain-words `BackendError`. On success, the Settings screen updates that member row in Dexie.
- **`useTracksSpending(): boolean`** (`hooks.ts`): the signed-in person's member row, `true` while loading or when the value is missing (old rows).
- **Settings:** a row `Keep track of what I paid` with a switch (`role="switch"`, `h-12`), under **On this shelf**. It's disabled offline with `Needs signal`, and an error shows inline.
- **When off:**
  - the Record screen hides `Paid $…`;
  - `RecordForm` gets `showPricePaid: boolean` and leaves out the field, so it's never sent;
  - `BuyNewSheet` gets `showPricePaid: boolean` and saves `pricePaid: null`;
  - both price screens pass `useTracksSpending()` to `PriceCheck`.

- [ ] **Step 1: Write the failing tests:**
  - **DB:** the default is true; a member can set their own to false; setting another member's changes nothing; anon can't read it.
  - **Backend and fake:** `members()` returns `tracksSpending`; `setTracksSpending` offline → NO_SIGNAL.
  - **Screens:**
    - Settings toggles and the member row updates;
    - with it off: no `Paid $15` on the Record screen; no Price paid field in Edit (and saving other fields sends no `pricePaid`);
    - the sheet saves `pricePaid: null`;
    - the price check's line reads `Logs VG+`.
- [ ] **Step 2:** Run them and expect FAIL. Implement, then run `npx vitest run && npx tsc -b && npm run build` and expect PASS.
- [ ] **Step 3:** Commit: `feat(settings): keep track of what I paid, per person`.

---

### Task 10: Go live with Kahrman (controller)

Each **(OK)** step needs Kahrman's explicit yes, asked one at a time.

- [ ] **Step 1: Ready check:** `npx vitest run && npx tsc -b && npm run build`, then a whole-branch review.
- [ ] **Step 2 (OK): Redeploy all five functions** if `_shared` changed since Task 2.
- [ ] **Step 3 (OK): Apply the migration** with `npx supabase db push --remote --yes`, after `npx supabase migration list --linked` shows only `20261129120000` pending. Check that the column exists, its grant is in place, and anon is refused.
- [ ] **Step 4 (OK): Push the branch for a test link.** Kahrman, on his phone:
  - prices three wants from the Record screen;
  - runs Get ready, then in airplane mode prices a want;
  - on the Show screen, prices a record that isn't his;
  - turns off Keep track of what I paid and checks that Bought it logs no price (then undoes it).
- [ ] **Step 5 (OK): Merge to `main`.** Confirm the live bundle changed.
- [ ] **Step 6: Handoff notes:** append a **Plan 7 → next handoff** section to `docs/superpowers/notes/plan-2-handoff.md`: what shipped, Task 2's seller-settings finding, the live checks, and anything deferred.
