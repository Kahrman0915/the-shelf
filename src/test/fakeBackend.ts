import collection from '../../collection.json';
import { KAHRMANS_NINE, type SectionSeed } from '@/domain/sections';
import { BackendError, CLAUDE_DOWN, DISCOGS_MESSAGES, NO_SIGNAL, NOT_ENOUGH_RATINGS, REJECTED, SUGGEST_DOWN, type Backend, type FoundRecord, type Identified, type Invite, type Member, type PressingQuery, type PriceSet, type SignedIn } from '@/data/backend';
import { sectionsFromSet } from '@/data/db';
import { importCollection } from '@/data/importCollection';
import { ratingToRow, recordToRow, sectionToRow, type NewRecordRow, type NewSectionRow, type RatingRow, type RecordPatchRow, type RecordRow, type SectionPatchRow, type SectionRow, type SuggestionPatchRow, type SuggestionRow } from '@/data/rowMapping';

type Options = {
  users?: Record<string, string>;
  profiles?: Record<string, string>;
  shelfFor?: Record<string, string>;
  records?: RecordRow[];
  ratings?: RatingRow[];
  members?: Member[];
  sections?: SectionRow[];
  suggestions?: SuggestionRow[];
  signedIn?: SignedIn | null;
};

/** An in-memory stand-in for Supabase. The only code that works is 123456. */
export class FakeBackend implements Backend {
  online = true;
  /** Simulates a stored login whose access token expired and can't refresh offline (see currentUser()). */
  sessionNeedsRefresh = false;
  signedIn: SignedIn | null;
  sentCodesTo: string[] = [];
  /** The next write is applied on the "server", but the reply never arrives: it throws NO_SIGNAL. */
  loseNextReply = false;
  /** The next write is refused with this reason and stores nothing. */
  rejectNext: string | null = null;
  /** What searchDiscogs() returns. */
  discogsResults: FoundRecord[] = [];
  /** Makes searchDiscogs() fail the way the real one does. */
  discogsFails: 'rate-limited' | 'down' | null = null;
  /** Every query that reached the "server" (under-2-character ones never do). */
  discogsCalls: (string | PressingQuery)[] = [];
  /** The `perPage` each searchDiscogs() call asked for, in step with `discogsCalls`. */
  discogsPerPages: (6 | 12 | undefined)[] = [];
  /** What discogsPrices() answers for a release id (null = Discogs has no price). Unknown ids answer null. */
  priceSets = new Map<number, PriceSet | null>();
  /** Makes discogsPrices() fail the way the real one does. */
  pricesFail: 'rate-limited' | 'down' | 'seller-settings' | null = null;
  /** The ids of each discogsPrices() call. */
  priceCalls: number[][] = [];
  /** What discogsPrices() reports as Discogs' request allowance left. */
  remaining: number | null = null;
  /** Runs as each discogsPrices() call arrives (after it is logged in `priceCalls`, before it answers), given its 0-based number. It may wait, to see a run mid-way, or flip the switches above. */
  beforePrices: ((call: number) => Promise<void> | void) | null = null;
  /** What identifyRecord() returns. */
  identified: Identified = { read: { artist: null, title: null, barcode: null, catalog: null, label: null }, match: 'none', results: [] };
  /** What findFunFact() returns, keyed by `${artist}|${title}`; a missing key means no fact found. */
  funFacts = new Map<string, { fact: string; sourceUrl: string } | null>();
  /** Makes identifyRecord() and findFunFact() fail the way the real ones do. */
  claudeFails: 'down' | null = null;
  /** What the next suggestRecords() adds to the signed-in person's shelf. */
  suggested: { artist: string; title: string; reason: string; discogsGenres?: string[] }[] = [];
  /** Makes suggestRecords() fail. 'lost-reply' adds the suggestions first, like a timed-out call whose function finished. */
  suggestFails: 'down' | 'not-enough-ratings' | 'lost-reply' | null = null;
  suggestCalls = 0;
  /** While set, suggestRecords() waits for it before doing anything (to see the running state). */
  suggestGate: Promise<void> | null = null;
  /** The suggestions on the "server". */
  suggestionRows: SuggestionRow[];
  identifyCalls = 0;
  funFactCalls: string[] = [];
  /** The photos on the "server", by storage path. */
  photos = new Map<string, ArrayBuffer>();
  private lastStamp = 0;
  private users: Record<string, string>;
  private profiles: Record<string, string>;
  private shelfFor: Record<string, string>;
  private recordRows: RecordRow[];
  private ratingRows: RatingRow[];
  private memberList: Member[];
  private sectionRows: SectionRow[];
  private inviteList: (Invite & { shelfId: string })[] = [];

  constructor(o: Options) {
    this.users = { ...o.users };
    this.profiles = { ...o.profiles };
    this.shelfFor = { ...o.shelfFor };
    this.recordRows = [...(o.records ?? [])];
    this.ratingRows = [...(o.ratings ?? [])];
    // Copies, so a change made on this "server" never reaches the test's own objects (or the next test).
    this.memberList = (o.members ?? []).map((m) => ({ ...m }));
    this.sectionRows = (o.sections ?? []).map((r) => ({ ...r }));
    this.suggestionRows = (o.suggestions ?? []).map((r) => ({ ...r }));
    this.signedIn = o.signedIn ?? null;
  }

  private guard() {
    if (!this.online) throw new BackendError(NO_SIGNAL);
  }

  async currentUser() {
    if (!this.online && this.sessionNeedsRefresh) throw new BackendError(NO_SIGNAL);
    return this.signedIn;
  }

  async sendCode(email: string) {
    this.guard();
    this.sentCodesTo.push(email);
  }

  async verifyCode(email: string, code: string) {
    this.guard();
    if (code !== '123456') throw new BackendError('That code didn’t work. Check it, or send a new one.');
    const userId = this.users[email] ?? crypto.randomUUID();
    this.users[email] = userId;
    this.signedIn = { userId, email };
    return this.signedIn;
  }

  async hasProfile(userId: string) {
    this.guard();
    return userId in this.profiles;
  }

  async bootstrap(displayName: string | null) {
    this.guard();
    const me = this.signedIn;
    if (!me) throw new BackendError('Not signed in');
    this.profiles[me.userId] = displayName ?? this.profiles[me.userId] ?? me.email.split('@')[0];
    let shelf = this.shelfFor[me.userId];
    if (!shelf) {
      shelf = crypto.randomUUID();
      this.shelfFor[me.userId] = shelf;
    }
    const mine = this.memberList.find((m) => m.shelfId === shelf && m.userId === me.userId);
    if (mine) mine.displayName = this.profiles[me.userId];
    else this.memberList.push({ shelfId: shelf, userId: me.userId, role: 'owner', displayName: this.profiles[me.userId], tracksSpending: true });
    return shelf;
  }

  async recordsSince(shelfId: string, since: string | null) {
    this.guard();
    return this.recordRows
      .filter((r) => r.shelf_id === shelfId && (since === null || r.updated_at > since))
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at)) as unknown as Record<string, unknown>[];
  }

  async ratings(shelfId: string) {
    this.guard();
    const ids = new Set(this.recordRows.filter((r) => r.shelf_id === shelfId).map((r) => r.id));
    return this.ratingRows.filter((r) => ids.has(r.record_id)) as unknown as Record<string, unknown>[];
  }

  async sections(shelfId: string) {
    this.guard();
    return this.sectionRows.filter((s) => s.shelf_id === shelfId).map((s) => ({ ...s })) as unknown as Record<string, unknown>[];
  }

  async suggestions(shelfId: string) {
    this.guard();
    return this.suggestionRows.filter((s) => s.shelf_id === shelfId).map((s) => ({ ...s })) as unknown as Record<string, unknown>[];
  }

  async members(shelfId: string) {
    this.guard();
    return this.memberList.filter((m) => m.shelfId === shelfId).map((m) => ({ ...m }));
  }

  async setTracksSpending(userId: string, on: boolean) {
    this.guard();
    for (const m of this.memberList) if (m.userId === userId) m.tracksSpending = on;
  }

  async invites(shelfId: string) {
    this.guard();
    return this.inviteList.filter((i) => i.shelfId === shelfId).map(({ email, acceptedAt }) => ({ email, acceptedAt }));
  }

  async invite(shelfId: string, email: string, _invitedBy: string) {
    this.guard();
    const clean = email.trim().toLowerCase();
    if (this.inviteList.some((i) => i.shelfId === shelfId && i.email === clean)) throw new BackendError('That email is already invited.');
    this.inviteList.push({ shelfId, email: clean, acceptedAt: null });
  }

  async signOut() {
    // Local sign-out happens even offline (mirrors supabaseBackend.signOut(), which removes the
    // stored login itself before throwing): the phone forgets who's signed in whether or not the
    // server heard about it.
    this.signedIn = null;
    this.guard();
  }

  async searchDiscogs(query: string | PressingQuery, opts?: { perPage?: 6 | 12 }): Promise<FoundRecord[]> {
    if (typeof query === 'string') {
      if (query.trim().length < 2) return [];
    } else if (!query.artist.trim() || !query.title.trim()) return [];
    this.guard();
    this.discogsCalls.push(typeof query === 'string' ? query.trim() : query);
    this.discogsPerPages.push(opts?.perPage);
    if (this.discogsFails === 'rate-limited') throw new BackendError(DISCOGS_MESSAGES.rateLimited);
    if (this.discogsFails === 'down') throw new BackendError(DISCOGS_MESSAGES.down);
    return this.discogsResults.map((r) => ({ ...r }));
  }

  async discogsPrices(releaseIds: number[]): Promise<{ prices: Record<number, PriceSet | null>; remaining: number | null }> {
    this.guard();
    this.priceCalls.push([...releaseIds]);
    await this.beforePrices?.(this.priceCalls.length - 1);
    if (this.pricesFail === 'rate-limited') throw new BackendError(DISCOGS_MESSAGES.busy);
    if (this.pricesFail === 'down') throw new BackendError(DISCOGS_MESSAGES.priceDown);
    if (this.pricesFail === 'seller-settings') throw new BackendError(DISCOGS_MESSAGES.sellerSettings);
    const prices: Record<number, PriceSet | null> = {};
    for (const id of releaseIds) prices[id] = this.priceSets.get(id) ?? null;
    return { prices, remaining: this.remaining };
  }

  async identifyRecord(_front: ArrayBuffer, _back: ArrayBuffer | null): Promise<Identified> {
    this.guard();
    this.identifyCalls += 1;
    if (this.claudeFails === 'down') throw new BackendError(CLAUDE_DOWN);
    return structuredClone(this.identified);
  }

  async findFunFact(r: { artist: string; title: string; year: number | null; label: string | null }): Promise<{ fact: string; sourceUrl: string } | null> {
    this.guard();
    const key = `${r.artist}|${r.title}`;
    this.funFactCalls.push(key);
    if (this.claudeFails === 'down') throw new BackendError(CLAUDE_DOWN);
    const found = this.funFacts.get(key);
    return found ? { ...found } : null;
  }

  async suggestRecords() {
    this.guard();
    this.suggestCalls += 1;
    if (this.suggestGate) await this.suggestGate;
    if (this.suggestFails === 'down') throw new BackendError(SUGGEST_DOWN);
    if (this.suggestFails === 'not-enough-ratings') throw new BackendError(NOT_ENOUGH_RATINGS);
    const shelfId = this.signedIn ? this.shelfFor[this.signedIn.userId] : undefined;
    if (!shelfId) throw new BackendError(SUGGEST_DOWN);
    const now = this.stamp();
    for (const s of this.suggested) {
      this.suggestionRows.push({
        id: crypto.randomUUID(), shelf_id: shelfId, artist: s.artist, title: s.title, reason: s.reason, discogs_release_id: null,
        discogs_genres: [...(s.discogsGenres ?? [])], discogs_styles: [], status: 'pending', decided_by: null, decided_at: null,
        round_at: now, created_at: now, updated_at: now,
      });
    }
    if (this.suggestFails === 'lost-reply') throw new BackendError(SUGGEST_DOWN);
    return { added: this.suggested.length };
  }

  private stamp(): string {
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    return new Date(this.lastStamp).toISOString();
  }

  /** Common start of every write: offline fails, a queued rejection fails once. */
  private beginWrite() {
    this.guard();
    if (this.rejectNext !== null) {
      const reason = this.rejectNext;
      this.rejectNext = null;
      throw new BackendError(reason);
    }
  }

  /** Common end of every write: a lost reply throws after the write has been kept. */
  private endWrite() {
    if (this.loseNextReply) {
      this.loseNextReply = false;
      throw new BackendError(NO_SIGNAL);
    }
  }

  async insertRecord(row: NewRecordRow) {
    this.beginWrite();
    let result: 'inserted' | 'already-there' = 'already-there';
    if (!this.recordRows.some((r) => r.id === row.id)) {
      const now = this.stamp();
      this.recordRows.push({ ...row, created_at: now, updated_at: now });
      result = 'inserted';
    }
    this.endWrite();
    return result;
  }

  async patchRecord(id: string, fields: RecordPatchRow) {
    this.beginWrite();
    const row = this.recordRows.find((r) => r.id === id);
    if (row) Object.assign(row, fields, { updated_at: this.stamp() });
    this.endWrite();
    return row ? ('patched' as const) : ('missing' as const);
  }

  async patchSuggestion(id: string, fields: SuggestionPatchRow) {
    this.beginWrite();
    const row = this.suggestionRows.find((s) => s.id === id);
    if (row) Object.assign(row, fields, { updated_at: this.stamp() });
    this.endWrite();
    return row ? ('patched' as const) : ('missing' as const);
  }

  /** What the database's claim trigger does after a section takes holiday or some Discogs genres. */
  private claim(row: SectionRow) {
    for (const other of this.sectionRows) {
      if (other.id === row.id || other.shelf_id !== row.shelf_id) continue;
      if (row.takes_holiday && other.takes_holiday) Object.assign(other, { takes_holiday: false, updated_at: this.stamp() });
      if (other.discogs_genres.some((g) => row.discogs_genres.includes(g))) {
        Object.assign(other, { discogs_genres: other.discogs_genres.filter((g) => !row.discogs_genres.includes(g)), updated_at: this.stamp() });
      }
    }
  }

  async insertSection(row: NewSectionRow) {
    this.beginWrite();
    let result: 'inserted' | 'already-there' = 'already-there';
    if (!this.sectionRows.some((s) => s.id === row.id)) {
      const added: SectionRow = { ...row, discogs_genres: [...row.discogs_genres], updated_at: this.stamp() };
      this.sectionRows.push(added);
      this.claim(added);
      result = 'inserted';
    }
    this.endWrite();
    return result;
  }

  async patchSection(id: string, fields: SectionPatchRow) {
    this.beginWrite();
    const row = this.sectionRows.find((s) => s.id === id);
    if (row) {
      Object.assign(row, fields, { updated_at: this.stamp() });
      this.claim(row);
    }
    this.endWrite();
    return row ? ('patched' as const) : ('missing' as const);
  }

  /** Like merge_section(): a `from` that's gone is done (a resend); the catch-all can't be merged away. */
  async mergeSection(fromId: string, intoId: string) {
    this.beginWrite();
    const from = this.sectionRows.find((s) => s.id === fromId);
    if (from) {
      const into = this.sectionRows.find((s) => s.id === intoId);
      if (!into || into.shelf_id !== from.shelf_id) throw new BackendError(REJECTED.sectionMissing);
      if (from.is_catch_all || from.id === into.id) throw new BackendError(REJECTED.other('P0001'));
      for (const r of this.recordRows) if (r.section_id === fromId) Object.assign(r, { section_id: intoId, updated_at: this.stamp() });
      into.discogs_genres = [...into.discogs_genres, ...from.discogs_genres.filter((g) => !into.discogs_genres.includes(g))];
      into.takes_holiday = into.takes_holiday || from.takes_holiday;
      into.updated_at = this.stamp();
      this.sectionRows = this.sectionRows.filter((s) => s.id !== fromId);
    }
    this.endWrite();
  }

  async setRating(recordId: string, userId: string, value: number) {
    this.beginWrite();
    const existing = this.ratingRows.find((r) => r.record_id === recordId && r.user_id === userId);
    if (existing) {
      existing.value = value;
      existing.updated_at = this.stamp();
    } else {
      this.ratingRows.push({ record_id: recordId, user_id: userId, value, updated_at: this.stamp() });
      // Mirrors the database trigger: a first rating moves a new arrival onto the shelf.
      const row = this.recordRows.find((r) => r.id === recordId);
      if (row?.status === 'new_arrival') Object.assign(row, { status: 'owned', updated_at: this.stamp() });
    }
    this.endWrite();
  }

  async uploadPhoto(path: string, bytes: ArrayBuffer) {
    this.beginWrite();
    this.photos.set(path, bytes.slice(0));
    this.endWrite();
  }

  async deletePhoto(path: string) {
    this.beginWrite();
    this.photos.delete(path);
    this.endWrite();
  }

  async downloadPhoto(path: string) {
    this.guard();
    return this.photos.get(path)?.slice(0) ?? null;
  }

  /** Test helper: a record as the "server" holds it. */
  recordRow(id: string): RecordRow | undefined {
    return this.recordRows.find((r) => r.id === id);
  }

  /** Test helper: a section as the "server" holds it. */
  sectionRow(id: string): SectionRow | undefined {
    return this.sectionRows.find((s) => s.id === id);
  }

  /** Test helper: a rating as the "server" holds it. */
  ratingRow(recordId: string, userId: string): RatingRow | undefined {
    return this.ratingRows.find((r) => r.record_id === recordId && r.user_id === userId);
  }

  /** Test helper: change a record on the "server" as if another phone had. */
  touchRecord(id: string, change: Partial<RecordRow>) {
    const row = this.recordRows.find((r) => r.id === id);
    if (!row) throw new Error(`No record ${id}`);
    Object.assign(row, change, { updated_at: new Date().toISOString() });
  }

  /** Test helper: remove a rating on the "server". */
  dropRating(recordId: string, userId: string) {
    this.ratingRows = this.ratingRows.filter((r) => !(r.record_id === recordId && r.user_id === userId));
  }
}

/** Kahrman's collection on a shelf, with the nine sections the server gives a shelf with imported records. */
export function collectionRows(shelfId: string, userId: string): { records: RecordRow[]; ratings: RatingRow[]; sections: SectionRow[] } {
  const { records, ratings } = importCollection(collection, { shelfId, userId, newId: () => crypto.randomUUID() });
  return { records: records.map(recordToRow), ratings: ratings.map(ratingToRow), sections: sectionRowsFor(shelfId, KAHRMANS_NINE) };
}

/** A set of sections as the server makes it for a shelf. */
export function sectionRowsFor(shelfId: string, set: SectionSeed[]): SectionRow[] {
  return sectionsFromSet(shelfId, set, '2026-01-01T00:00:00.000Z').map(sectionToRow);
}
