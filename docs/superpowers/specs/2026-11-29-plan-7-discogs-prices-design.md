# Plan 7: Real Discogs prices (design)

Date: 2026-11-29
Status: builder-checked; awaiting Kahrman's approval
Builds on:
- the original spec `2026-09-18-the-shelf-design.md`: §7 "Discogs ranges (Project 2…)" and §14 item 1 (Discogs prices). This spec **replaces** §7's half-step ranges and its 6-hour fallback wording.
- Plan 3 (price check, Bought it, the `BuyNewSheet`);
- Plan 4a build 2a (`discogs-search`, the Discogs terms);
- Plan 4c (shared server code in `supabase/functions/_shared/`);
- Plan 6 (wants, upgrades, **Check price · Bought it** from a record).

## 1. Intent

Kahrman (2026-11-29): *"What I really want to know is how much I should pay for a record at a sale."*

Today's price check multiplies a rough Near Mint estimate by a grade share. Only the 11 imported records have an estimate. **None of the 5 wants is linked to a Discogs pressing and none has an estimate**, so every want shows "No price yet". Only 3 of the 15 owned records are linked to a pressing (production counts, 2026-11-29).

**How Kahrman buys:** *"I don't care about original generally. Just want a good copy where the record won't skip."* He wants it built for him first, but to keep in mind that other people will sometimes want originals.

**Success:**
- At a sale, any record he picks up gets **"Pay up to $X for {grade}"** from Discogs' suggested price for that exact pressing, in a search and two taps.
- Wants he got ready for are priced **without signal**.
- Bought it logs the pressing's facts, so nothing needs typing at home.

**Goals:**
- Real per-grade Discogs prices on the price check, for wants, upgrades and anything picked up at a sale.
- A **Get ready for the sale** step that keeps prices on the phone for spotty signal.
- A per-person **Keep track of what I paid** switch.

**Non-goals (not in Plan 7):**
- Marketplace stats (copies for sale, lowest asking price). Kahrman: *"I don't need this."* Discogs' API has no sold history at all.
- **Snap the back** (Claude reading the barcode to find the pressing). Chosen against for now (§3). It can be added later without changing anything here.
- Pinning a want to one pressing ("only the original") with a warning when the copy in hand differs. Room is left for it (§10).
- Prices on owned records that aren't marked for an upgrade (the collection's value).
- Each person using their own Discogs account (OAuth). Everyone on a shelf uses Kahrman's token for now.

**Anti-goals (a failure even if it works):**
- A price shown more than 6 hours after it was fetched, a price with no fetch time, or $0.
- A price that looks exact but is for a pressing other than the one shown. The priced pressing is always named on screen.
- Discogs prices saved anywhere but the phone's short-lived cache.
- The Show screen's own-collection results getting slower or needing signal.
- Running into Discogs' 60-a-minute limit through our own pacing. *Our call:* the limit is shared by every phone and function on the one token, so it can't be guaranteed from a phone. The phone paces itself, the functions pass back how many requests Discogs says are left (§7.1), and a 429 is always handled gracefully, never shown as a failure of the record.

## 2. Decisions

| # | Decision | Choice |
|---|---|---|
| 1 | What gets priced | **The copy in hand:** one exact pressing (Discogs release) at one grade (Kahrman agreed) |
| 2 | Headline | **"Pay up to $X for {grade}"** (Kahrman picked B over a range) |
| 3 | The ceiling | *Proposed, agreed:* Discogs' suggested price for that pressing and grade, rounded to whole dollars, floor $3. Buying in person skips Discogs' shipping, so paying the suggested price is already fair |
| 4 | Verdict | *Proposed, agreed:* asking ≤ ¾ of the ceiling → **Good buy**; ≤ the ceiling → **Fair**; above → **Overpriced** |
| 5 | Other grades | *Proposed, agreed:* every grade listed smaller, one line each, with the chosen grade highlighted. **VG and below carry "may skip"** |
| 6 | Sealed | *Our call:* Discogs has no Sealed price, so Sealed uses Mint. Fair (F) is ignored |
| 7 | Finding the pressing | **Pick from a list** (approach A, Kahrman chose): Discogs vinyl pressings with year, label, catalog number, format and country; typing the catalog number narrows it |
| 8 | Any record at a sale | **Yes** (Kahrman): the Show screen also searches Discogs, and a tapped pressing opens its price check with Bought it |
| 9 | Spotty signal | **Fetch ahead** (Kahrman): **Get ready for the sale** keeps pressings and prices on the phone for up to 6 hours |
| 10 | Where prices live | *Proposed, agreed:* on the phone only (Dexie), never in Supabase; wiped once 6 hours old |
| 11 | After Bought it | *Proposed, agreed:* the record keeps the pressing's facts (label, catalog, year, format, Discogs release id). Never the prices |
| 12 | Old estimates | *Proposed, agreed:* kept as a quiet fallback, labelled "estimate", when no Discogs price is available |
| 13 | Spending | *Proposed, agreed:* **Keep track of what I paid** in Settings, per person, on by default. Off hides and stops logging price paid |
| 14 | Marketplace stats | **Not shown** (Kahrman) |
| 15 | Starting grade | **VG+, then the last grade tapped on this phone** (Kahrman). Kept in notebook meta (`priceGrade`), not synced; cleared at sign-out with the rest of the notebook |

## 3. Approaches (for finding the pressing in hand)

- **Chosen: A, pick from a list.** Search by artist and title, or type the catalog number off the spine, and tap the matching pressing. It works for every record, costs nothing per check, and works one-handed. The weak spot is an album with dozens of pressings, which is a long list unless the catalog number is typed.
- **Rejected for now: B, A plus "Snap the back".** Claude reads the barcode or catalog number from a photo (as Add does through `identify-record`). It's fastest for barcoded records from the mid-80s on, but it costs a cent or two a photo, needs good signal, takes a few seconds, needs two hands, and adds little for older records without barcodes. It can be added later on top of A.
- **Rejected: C, skip the pressing** and show a range across all pressings. For any album with a valued original the range is too wide to say what to pay.

## 4. Discogs' rules for prices (read 2026-11-29)

From the API docs (Marketplace → Price Suggestions) and the API Terms of Use:
- **`GET /marketplace/price_suggestions/{release_id}`** needs authentication, and the token's user must have filled in seller settings. Prices come in that user's **selling currency**. No suggestions → an **empty object**. The reply is keyed by grade name, each `{ currency, value }`:
  `"Mint (M)"`, `"Near Mint (NM or M-)"`, `"Very Good Plus (VG+)"`, `"Very Good (VG)"`, `"Good Plus (G+)"`, `"Good (G)"`, `"Fair (F)"`, `"Poor (P)"`. Values have many decimals (`12.8118613`).
- **Price suggestions are Restricted Data** ("Marketplace Data … pricing suggestions"). The Terms forbid showing Content more than **six hours** older than Discogs' own, storing it longer than necessary to serve the app's users, transferring Restricted Data to any third party, and commercial use. → Prices stay on the phone, are wiped at 6 hours, and are never sent anywhere else (not to Claude, not to Supabase tables).
- **Credit:** "Data provided by Discogs." next to the prices, linked to the release's discogs.com page, without `nofollow`. The app notice is already in Settings.
- **Rate limit:** 60 authenticated requests a minute for the token. That's shared by everyone on every shelf, because all use the one `DISCOGS_TOKEN`.
- **Kahrman's seller settings** (checked 2026-11-29): Seller Policy agreed, **Hobby**, listing currency **US Dollar**. Shipping and PayPal are empty. The docs don't say which fields price suggestions need, so **the build's first step proves it live** (§9). If Discogs still refuses, it says so and Kahrman fills in more.

## 5. What you see

### 5.1 The price check, priced
```
‹ Back
Bill Evans
Sunday at the Village Vanguard
Riverside · RLP 9376 · 1961 · US        Different pressing

Copy in hand   [Sealed][M][NM][VG+][VG][G+][G][P]

PAY UP TO
$22 for VG+
Discogs suggests $22 · fetched 2:14 pm
Data provided by Discogs

  M    $41
  NM   $34
  VG+  $22   ◀
  VG   $12   may skip
  G+   $6    may skip
  …

THEY'RE ASKING   $ [ 18 ]
▌ Fair  At or under what Discogs suggests.

[ Bought it ]
Logs VG+ · $18 paid
```
- **The grade picker** starts on the last grade tapped on this phone, or **VG+** the first time (decision 15). Every tap is remembered at once.
- **The pressing line** names what's priced: label · catalog · year · country (missing parts left out). **Different pressing** reopens the picker (§5.2).
- **Headline:** `Pay up to` (small caps label), then `$22 for VG+` in the display face. Under it: `Discogs suggests $22 · fetched {time}`, then **Data provided by Discogs** linked to `https://www.discogs.com/release/{id}` (`target="_blank" rel="noopener"`).
- **The ladder:** every grade from Sealed (shown as Mint's price, labelled `Sealed (as M)`) down to P, each `$X`, the chosen one highlighted. Grades with no Discogs value are left out. VG, G+, G and P carry `may skip`.
- **Ceiling maths:** `ceiling(g) = max(3, round(value))`, where the value is Discogs' for grade *g* (Sealed → Mint).
- **Verdict** (`role="status"`, as now), once an asking price is typed:
  - asking ≤ 0.75 × ceiling → **Good buy** (teal): `Well under what Discogs suggests. Take it.`
  - asking ≤ ceiling → **Fair** (bourbon): `At or under what Discogs suggests.`
  - above → **Overpriced** (brick): `More than it costs online. Haggle or walk.`
- **Currency:** USD shows `$`. *Our call:* any other currency shows its code before the number (`EUR 22`), and the verdict compares numbers as given (the asking price is assumed to be in the same currency).
- **States:**

| State | What shows instead of the headline |
|---|---|
| Fetching | `Asking Discogs…` |
| Discogs has no suggestion for this pressing (empty object) | `Discogs has no price for this pressing yet.` plus the estimate if the record has one |
| No signal, nothing fetched ahead | `Needs signal to price this.` plus the estimate if any. For a want: `Next time, tap Get ready before the sale.` |
| Rate limit | `Discogs is busy. Wait a minute and try again.` with **Try again** |
| Discogs down or over 20 s | `Discogs isn’t responding. Try again.` with **Try again** |
| Seller settings refused | `Discogs prices need the seller settings filled in on the Discogs account.` |

- **Estimate fallback:** when there's no Discogs price for any reason above, a record with an NM estimate shows today's estimate block unchanged (`~$16 – $26`, `Estimate from the NM range`, and the existing range verdict). Never both at once.
- **Bought it, the asking box and the "Logs…" line** work as now. With **Keep track of what I paid** off (§5.6), the line reads `Logs VG+` and no price is saved.

### 5.2 Which pressing is this? (the picker)
Shown at the top of a price check whose pressing isn't known yet, and again after **Different pressing**:
```
Which pressing is this?
Catalog number  [ RLP 9376      ]  (optional, narrows the list)

  1961 · Riverside · RLP 9376          ← tap
  Vinyl, LP, Album, Mono · US
  1965 · Riverside · RS 9376
  Vinyl, LP, Album, Stereo · US
  …
Data provided by Discogs
```
- **The list** comes from a Discogs search for the record's artist and title, vinyl only, up to **12** pressings, in Discogs' order. Each row is `{year} · {label} · {catalog}` over `{format} · {country}`, with the live thumbnail when there is one (never stored).
- **Typing a catalog number** (Search on Enter, not per keystroke) searches again with it, and usually narrows the list to one or two.
- **From the fetched-ahead copy offline:** the list shows the prepared pressings (up to 6, no thumbnails) and the catalog box filters them on the phone.
- **Tapping a row** prices that pressing. *Our call:* the pick is kept only for this visit to the screen (in memory), and is saved to the record only by Bought it.
- **The pressing is already known** when the record has a `discogsReleaseId` (a want added with This pressing only, or an upgrade whose record is linked). That pressing is priced straight away, and the picker is one tap away under **Different pressing**.

### 5.3 The Show screen
```
At the show                              Home
Ready until 4:15 pm · 5 wants
[ Search: bill evans village vanguard  ]
━━ Yours
   Bill Evans — Sunday at the Village Vanguard   Want list
━━ On Discogs                  [Search Discogs]
   Bill Evans Trio — Sunday at the Village Vanguard
   1961 · Riverside · RLP 9376 · Vinyl, LP · US
   …
   Data provided by Discogs
```
- **Yours** is today's instant search of the notebook (Own it, Want list, Upgrade). It never waits for Discogs.
- **On Discogs:** *Our call:* searched when the person presses Enter or taps **Search Discogs**, never per keystroke (rate limit). Up to 12 vinyl results as cards, like Add's, with the Discogs credit under them. It's hidden without signal (`Needs signal to search Discogs.`).
- **Matching a card to a record on the shelf** (*our call*, so a want is never bought twice), first match wins, among the shelf's records that aren't deleted:
  1. a record whose `discogsReleaseId` is the card's release id;
  2. `findDuplicate` (same artist and title after normalising);
  3. a looser match: the same normalised title, and one normalised artist contains the other (`Bill Evans` and `Bill Evans Trio`).
- **Tapping a card**, by what it matched:
  - **a want, or an owned record marked for upgrade:** the card is tagged `Want list` / `Upgrade` and opens **that record's** price check with this pressing chosen, so Bought it moves the want (or logs the upgrade);
  - **an owned record not marked for upgrade:** tagged `Own it`; opens a price check for the pressing **without Bought it**;
  - **a new arrival:** tagged `In New arrivals`; opens a price check for the pressing **without Bought it**;
  - **nothing:** opens a price check for the pressing (§5.1), whose **Bought it** creates a new arrival (§6.2).
- **Bought it by hand is always there** (*our call*): under the Discogs results (or under Yours, before Discogs is searched or without signal), a line `Not here? Bought it` opens today's `BuyNewSheet`, unchanged except for §5.6. It replaces today's `Not in your collection or want list.` + Bought it button, which still shows when there are no results at all.
- **The get-ready line** under the header: `Ready until {time} · {n} wants`, or `Not ready for the sale` with **Get ready** (§5.4), or nothing when the want list is empty.

### 5.4 Get ready for the sale
On the Want list, above **Wanted**, and on the Show screen (§5.3):
```
Get ready for the sale          [Get ready]
Fetches prices so they work without signal. Lasts 6 hours.
```
- **What it fetches:** for every want and every upgrade, in list order:
  - the record's linked pressing, if it has one, and
  - a Discogs vinyl search by artist and title (top **6** pressings),
  - then one prices call for those pressings (up to 7).
- **Pacing:** one record at a time, staying under **50 Discogs requests a minute** from this phone (each record costs the search plus one request per pressing), and pausing when Discogs says few are left (§7.1). The button reads `Getting ready… 2 of 5` while it runs, and it can be left running while you use the app. *Our call:* it runs only while the app is open; leaving the app pauses it, and returning resumes.
- **Stops:** a rate-limit answer waits 60 s and carries on; no signal or Discogs down stops with `Got 3 of 5 ready. Try again with signal.` Anything already fetched is kept.
- **Done:** `Ready until {earliest expiry} · {n} wants`. Running it again refreshes everything.
- **It's not needed with signal:** a price check always asks Discogs fresh when it can, and refreshes the phone's copy.

### 5.5 Record screen and Want list
- **Check price · Bought it** stays as Plan 6 made it. The price check it opens follows §5.1 and §5.2.
- **The Want list** gains the get-ready block (§5.4). Nothing else changes.

### 5.6 Keep track of what I paid
- **Settings:** a switch `Keep track of what I paid`, under the person's own name, on by default. *Our call:* it needs signal to change (`Needs signal`), like renaming.
- **Off, for that person only:**
  - the price check's Bought it saves `pricePaid: null`, and its line reads `Logs {grade}`;
  - the `BuyNewSheet` hides **Price paid**;
  - the Record screen hides `Paid $15`;
  - the Add/Edit form hides **Price paid** and never sends it. A value already saved stays, out of sight.
- **The asking-price box stays** in every case: it's what the verdict needs.

## 6. Rules

### 6.1 Bought it, with a pressing chosen
| Case | Change (one `perform`) | Undo |
|---|---|---|
| **Want**, pressing chosen | Today's want patch **plus** `label, catalog, year, format, discogsReleaseId` from the pressing | patch back to the previous values of all those fields |
| **Upgrade**, pressing chosen | Today's upgrade patch **plus** the same five pressing fields (the better copy may be a different pressing) | patch back to the previous values |
| **Want or upgrade**, no pressing chosen | Exactly today's patch | as today |

- The fun fact for a bought want is queued as Plan 6 does.
- *Our call:* the record's artist and title are **not** changed to Discogs' spelling; only the five pressing fields.

### 6.2 Bought it on a Discogs pressing not in the collection
- **New action `boughtFound(found, input, ctx)`:** a `record.create` like `addFound`'s fields (artist, title, label, catalog, year, format, section from the shelf's sections, `discogsReleaseId`) with `status: 'new_arrival'`, `discGrade`, `pricePaid` (or null, §5.6) and `boughtAt: now`.
- **Undo** soft-deletes it. A fun fact is queued after the undo window, as for the sheet.
- A double tap saves once (the existing `running` ref).

### 6.3 Freshness
- Every price on screen comes with its fetch time. **No price older than 6 hours is ever shown.**
- The phone's price cache drops entries at 6 hours: checked on every read, on app open and on returning to the front.
- Discogs **search results** keep today's rule (in memory only, cleared after an hour). The **prepared pressing lists** (CC0 facts, no thumbnails) expire with their prices at 6 hours.
- Signing out clears the cache (it's part of the notebook).

## 7. Server

### 7.1 Edge Function `discogs-prices` (new)
- **Location:** `supabase/functions/discogs-prices/index.ts`, a thin Deno wrapper. The Discogs call and shaping go in `_shared/prices.ts` (plain TypeScript, Vitest-tested).
- **Sign-in:** the same real-user check as the others (`_shared/auth.ts`); 401 `not-signed-in` otherwise.
- **Request:** `POST { releaseIds: number[] }`, 1–7 distinct positive integers, else 400.
- **Calls:** `GET https://api.discogs.com/marketplace/price_suggestions/{id}` for each, one after another, each with 15 s, the same headers as search. *Our call:* one at a time is gentle on the rate limit and fits the 20 s app timeout for one or two ids; prep (up to 7) gets a longer app timeout (§7.3).
- **Response 200:** `{ prices: { [releaseId]: PriceSet | null } }`, where
  `PriceSet = { currency: string, grades: Partial<Record<'M'|'NM'|'VG+'|'VG'|'G+'|'G'|'P', number>>, fetchedAt: string }`.
  `null` = Discogs had no suggestions (an empty object). Grade keys are mapped from Discogs' names; unknown keys and Fair are dropped; values must be finite and > 0.
- **Requests left:** *our call:* every reply from `discogs-prices` and `discogs-search` carries `remaining`, Discogs' `X-Discogs-Ratelimit-Remaining` from its last answer (null if absent). Get ready waits 60 s before its next record whenever `remaining` is under 10.
- **Errors:** Discogs 429 → 429 `rate-limited`. A refusal naming seller settings → 409 `seller-settings`. *Our call:* the exact Discogs status and message for missing seller settings is unknown until the live check (§9), so the first build step records it and the mapping follows. Anything else → 502 `discogs-down`. *Our call:* one failed id fails the whole call (fail loudly); the app retries or shows the error.
- **Logs** name only Discogs' status or the error's name, never the URL, headers or token.

### 7.2 `discogs-search` (changed)
- **Request** gains optional fields: `{ query }` as today, **or** `{ artist, title, catno? }` for the picker and prep, which sends Discogs `artist`, `release_title` and `catno` instead of `q`. Both are vinyl only.
- **`per_page`** becomes a request field, `6` (default) or `12`.
- `identify-record` and `suggest-records` are unchanged in behaviour, but **all five functions are deployed together**, because `_shared` changes.

### 7.3 App side
- `Backend.searchDiscogs` gains an options form (`{ artist, title, catno?, perPage? }`).
- New `Backend.discogsPrices(releaseIds): Promise<Record<number, PriceSet | null>>`, with the same error handling as `searchDiscogs` (plain `fetch`, its own timeout: 20 s for up to 2 ids, 60 s for more). New messages: `seller-settings` and `rate-limited`, as in §5.1.
- `FakeBackend` gets canned prices and switches for each error.

### 7.4 Database
- **Migration:** `profiles.tracks_spending boolean not null default true`, and `grant update (tracks_spending) on public.profiles to authenticated` (the existing "rename yourself" policy already limits updates to your own row).
- **Sync:** `members()` also selects `profiles(tracks_spending)`, so `Member` gains `tracksSpending`. The phone reads the signed-in person's own.
- **Order:** the migration ships **before** the app, because the app's members pull would fail on a missing column.
- **No price ever goes into Supabase.**

## 8. Phone

- **Dexie v9** adds two stores (no record field changes, so no re-pull):
  - `prices`: key `releaseId`, `{ releaseId, currency, grades, fetchedAt }`;
  - `prepared`: key `recordId`, `{ recordId, pressings: FoundRecord-without-thumb[], fetchedAt }`.
- **Pure domain** (`src/domain/price.ts`): `ceilingFor(set, grade)`, `ladder(set)`, `discogsVerdict(asking, ceiling)`, `isFresh(fetchedAt, now)` (< 6 h). The estimate helpers stay as they are.
- **Hooks:** a `usePrices(releaseId)` that reads the cache, fetches when online, and writes back; a `useGetReady()` runner that owns pacing and progress.
- **Components:** *Our call:* split the price check into `PressingPicker`, `DiscogsPrice` (headline and ladder) and the existing estimate block, so `PriceCheck` stays small.
- **Routes:** `/price/:id` as now (a record), plus `/price/pressing/:releaseId` for a Discogs card not in the collection. The card's facts travel in navigation state; *our call:* a reload of that route without state goes back to the Show screen.

## 9. Go-live and checks

1. **First, prove prices work (before any screen work):** build `discogs-prices` and `_shared/prices.ts`, deploy all five functions (**Kahrman's OK first**), and make one signed-in call for a known release. Record the result, or the seller-settings refusal and its exact status and message, in the handoff notes. If refused, Kahrman fills in more seller settings and it's tried again.
2. **The migration** (`tracks_spending`) goes live before the app (**Kahrman's OK**).
3. **Merge to `main`** deploys the app (**Kahrman's OK**).
4. **On the phone with Kahrman:** price three wants from the Record screen, run Get ready, then airplane mode and price a want offline; search a record that isn't his on the Show screen and price it; turn off Keep track of what I paid and check Bought it logs no price.

## 10. Room left for later
- **Collectors' pinned pressings:** a want with a `discogsReleaseId` already means "this pressing" (Plan 6's This pressing only). Later, the price check can warn when the pressing chosen differs from it.
- **Snap the back** (approach B) can sit beside the picker's catalog box and feed it.
- **Friends' own Discogs connection:** `discogs-prices` takes the token from the secret today. A per-person token would change only how the function picks it.

## 11. Testing
- **Price maths:** rounding, $3 floor, Sealed → Mint, missing grades left out, the ¾ and ceiling boundaries (exactly 0.75 × and exactly the ceiling), negative or NaN asking.
- **`_shared/prices.ts`:** grade-name mapping from a saved Discogs reply, empty object → null, junk values dropped, Fair dropped, 429, seller-settings refusal, timeouts, id validation (0, duplicates, 8 ids).
- **Cache:** entries at 5 h 59 m are shown, 6 h are not; the purge on open; sign-out clears.
- **Price check:** opens on VG+ the first time and on the last tapped grade after; pressing known → priced at once; unknown → picker; Different pressing; every §5.1 state; estimate fallback; Bought it with and without a pressing, and its undo restores the pressing fields.
- **Show screen:** Yours stays instant; Discogs only on Enter or the button; the three matching steps and four tap cases in §5.3 (including `Bill Evans` vs `Bill Evans Trio`); `Not here? Bought it` in every state.
- **Get ready:** pacing under 50 a minute (fake timers), progress text, rate-limit wait, stop on no signal keeps what's fetched, resume.
- **Spending switch:** each place in §5.6 hides; Bought it saves null; existing values untouched.
- **Live:** §9 step 1 and step 4.

## 12. Left to the builder
- Exact layout, spacing and the ladder's look within the design system's tokens.
- File and component names beyond those named here.
- How the picker's list scrolls when it's long.
- Copy tweaks that keep the meaning.
