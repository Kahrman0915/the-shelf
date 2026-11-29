import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeBackend, collectionRows } from '@/test/fakeBackend';
import type { ShelfSource } from './backend';
import { ShelfDB, clearPhone, writeSession } from './db';
import { savePostcards } from './outbox';
import { RowError, sectionToRow, suggestionToRow, type RecordRow, type SuggestionRow } from './rowMapping';
import type { Section } from './schema';
import { forgetLastPull, pullShelf } from './sync';

const K = '11111111-1111-4111-8111-111111111111';
const WHEN = '2026-11-11T10:00:00.000Z';
const SHELF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let db: ShelfDB;
let backend: FakeBackend;
let rows: { records: RecordRow[]; ratings: ReturnType<typeof collectionRows>['ratings'] };

beforeEach(async () => {
  db = new ShelfDB(`sync-${crypto.randomUUID()}`);
  await writeSession(db, { userId: K, email: 'kahrman@example.com', shelfId: SHELF });
  rows = collectionRows(SHELF, K);
  backend = new FakeBackend({
    records: rows.records,
    ratings: rows.ratings,
    members: [{ shelfId: SHELF, userId: K, role: 'owner', displayName: 'Kahrman', tracksSpending: true }],
  });
});

afterEach(async () => {
  await db.delete();
});

describe('pullShelf', () => {
  it('fills an empty phone with the shelf, its ratings and its people', async () => {
    await pullShelf(db, backend, SHELF);
    expect(await db.records.count()).toBe(11);
    expect(await db.ratings.count()).toBe(6);
    expect(await db.members.toArray()).toEqual([{ shelfId: SHELF, userId: K, role: 'owner', displayName: 'Kahrman', tracksSpending: true }]);
  });

  it('picks up a change made on another phone', async () => {
    await pullShelf(db, backend, SHELF);
    const pershing = rows.records.find((r) => r.import_key === 'ahmad-jamal-pershing')!;
    backend.touchRecord(pershing.id, { notes: 'Megan says play side B first' });
    await pullShelf(db, backend, SHELF);
    expect((await db.records.get(pershing.id))?.notes).toBe('Megan says play side B first');
  });

  it('drops a rating that was removed on the server', async () => {
    await pullShelf(db, backend, SHELF);
    const rated = rows.ratings[0];
    backend.dropRating(rated.record_id, rated.user_id);
    await pullShelf(db, backend, SHELF);
    expect(await db.ratings.count()).toBe(5);
  });

  it('keeps soft-deleted records so every phone learns about the delete', async () => {
    await pullShelf(db, backend, SHELF);
    const gone = rows.records[0];
    backend.touchRecord(gone.id, { deleted_at: new Date().toISOString() });
    await pullShelf(db, backend, SHELF);
    expect((await db.records.get(gone.id))?.deletedAt).not.toBeNull();
  });

  it('writes nothing when the server sends a row it doesn’t understand', async () => {
    const bad = new FakeBackend({ records: [{ ...rows.records[0], section_id: 'polka' }], ratings: [], members: [] });
    await expect(pullShelf(db, bad, SHELF)).rejects.toBeInstanceOf(RowError);
    expect(await db.records.count()).toBe(0);
  });

  it('keeps what is on the phone when there is no signal', async () => {
    await pullShelf(db, backend, SHELF);
    backend.online = false;
    await expect(pullShelf(db, backend, SHELF)).rejects.toThrow('No signal');
    expect(await db.records.count()).toBe(11);
  });

  it('a pull keeps my waiting patch on top', async () => {
    const rec = rows.records[0];
    backend.touchRecord(rec.id, { disc_grade: 'NM' });
    await pullShelf(db, backend, SHELF);
    await savePostcards(db, [{ kind: 'record.patch', shelfId: SHELF, recordId: rec.id, userId: K, createdAt: WHEN, fields: { discGrade: 'VG+' } }]);
    backend.touchRecord(rec.id, { notes: 'From the other phone' });
    await pullShelf(db, backend, SHELF);
    const after = await db.records.get(rec.id);
    expect([after?.discGrade, after?.notes]).toEqual(['VG+', 'From the other phone']);
  });

  it('a pull keeps my waiting rating and its shelf move', async () => {
    const rec = rows.records.find((r) => !rows.ratings.some((x) => x.record_id === r.id))!;
    backend.touchRecord(rec.id, { status: 'new_arrival' });
    await pullShelf(db, backend, SHELF);
    await savePostcards(db, [{ kind: 'rating.set', shelfId: SHELF, recordId: rec.id, userId: K, createdAt: WHEN, fields: { value: 4 } }]);
    backend.touchRecord(rec.id, { notes: 'Still new on the server' });
    await pullShelf(db, backend, SHELF);
    expect((await db.records.get(rec.id))?.status).toBe('owned');
    expect((await db.ratings.get([rec.id, K]))?.value).toBe(4);
  });

  it('a postcard that no longer applies is set aside, and the pull still lands', async () => {
    const [first, second] = rows.records;
    await pullShelf(db, backend, SHELF);
    const bad = await db.outbox.add({ kind: 'record.patch', shelfId: SHELF, recordId: first.id, userId: K, createdAt: WHEN, fields: { artist: '' }, state: 'waiting', reason: null });
    await db.outbox.add({ kind: 'record.patch', shelfId: SHELF, recordId: second.id, userId: K, createdAt: WHEN, fields: { notes: 'Mine' }, state: 'waiting', reason: null });
    backend.touchRecord(first.id, { notes: 'From the other phone' });
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await pullShelf(db, backend, SHELF);

    const setAside = await db.outbox.get(bad);
    expect(setAside?.state).toBe('rejected');
    expect(setAside?.reason).toBe('This change doesn’t fit the record any more.');
    expect(warned).toHaveBeenCalledWith(expect.stringMatching(/^Record rules broken: artist/));
    warned.mockRestore();
    expect((await db.records.get(first.id))?.notes).toBe('From the other phone');
    expect((await db.records.get(first.id))?.artist).toBe(first.artist);
    expect((await db.records.get(second.id))?.notes).toBe('Mine');
  });

  /** The backend, with the records fetch held until `release()`. */
  function heldSource(): { source: ShelfSource; release: () => void } {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const source: ShelfSource = {
      recordsSince: async (shelfId, since) => {
        await gate;
        return backend.recordsSince(shelfId, since);
      },
      ratings: (shelfId) => backend.ratings(shelfId),
      members: (shelfId) => backend.members(shelfId),
      sections: (shelfId) => backend.sections(shelfId),
      suggestions: (shelfId) => backend.suggestions(shelfId),
    };
    return { source, release };
  }

  it('a pull that lands after the phone was cleared writes nothing', async () => {
    const { source, release } = heldSource();
    const pulling = pullShelf(db, source, SHELF);
    await clearPhone(db);
    release();
    await pulling;
    expect(await db.records.count()).toBe(0);
    expect(await db.ratings.count()).toBe(0);
    expect(await db.members.count()).toBe(0);
    expect(await db.meta.count()).toBe(0);
  });

  it('a pull that lands after someone else’s shelf was opened writes nothing', async () => {
    const { source, release } = heldSource();
    const pulling = pullShelf(db, source, SHELF);
    const OTHER_SHELF = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await clearPhone(db);
    await writeSession(db, { userId: '22222222-2222-4222-8222-222222222222', email: 'meg@example.com', shelfId: OTHER_SHELF });
    release();
    await pulling;
    expect(await db.records.count()).toBe(0);
    expect(await db.members.count()).toBe(0);
  });
});

describe('pullShelf: sections', () => {
  const S1 = '00000000-0000-4000-8000-000000000001';
  const S2 = '00000000-0000-4000-8000-000000000002';
  const section = (id: string, over: Partial<Section> = {}): Section => ({
    id, shelfId: SHELF, name: 'Rock', color: 'rock', position: 1, discogsGenres: ['Rock'], takesHoliday: false, isCatchAll: false, legacyGenre: 'misc', updatedAt: WHEN, ...over,
  });
  const withSections = (...sections: Section[]) => new FakeBackend({ records: rows.records, ratings: rows.ratings, members: [], sections: sections.map(sectionToRow) });

  it('brings the shelf’s sections with the records', async () => {
    await pullShelf(db, withSections(section(S1), section(S2, { name: 'Jazz', position: 0 })), SHELF);
    expect((await db.sections.toArray()).map((s) => s.name).sort()).toEqual(['Jazz', 'Rock']);
  });

  it('drops a section that was deleted on the server', async () => {
    await pullShelf(db, withSections(section(S1), section(S2, { name: 'Jazz' })), SHELF);
    await pullShelf(db, withSections(section(S1)), SHELF);
    expect((await db.sections.toArray()).map((s) => s.id)).toEqual([S1]);
  });

  it('leaves another shelf’s sections on the phone alone', async () => {
    const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await db.sections.put(section(S2, { shelfId: OTHER }));
    await pullShelf(db, withSections(section(S1)), SHELF);
    expect((await db.sections.toArray()).map((s) => s.id).sort()).toEqual([S1, S2]);
  });

  it('keeps a queued section.create on top of the pull', async () => {
    await savePostcards(db, [{ kind: 'section.create', shelfId: SHELF, recordId: S2, userId: K, createdAt: WHEN, fields: section(S2, { name: 'Mine' }) }]);
    await pullShelf(db, withSections(section(S1)), SHELF);
    expect((await db.sections.toArray()).map((s) => s.id).sort()).toEqual([S1, S2]);
  });

  it('writes nothing when a section row is not understood', async () => {
    const bad = withSections(section(S1, { color: 'mauve' as Section['color'] }));
    await expect(pullShelf(db, bad, SHELF)).rejects.toBeInstanceOf(RowError);
    expect(await db.sections.count()).toBe(0);
    expect(await db.records.count()).toBe(0);
  });
});

describe('pullShelf: suggestions', () => {
  const G1 = '00000000-0000-4000-8000-0000000000a1';
  const G2 = '00000000-0000-4000-8000-0000000000a2';
  const row = (id: string, over: Partial<SuggestionRow> = {}): SuggestionRow => suggestionToRow({
    id, shelfId: SHELF, artist: 'Sade', title: 'Love Deluxe', reason: 'Because you like Diamond Life.', discogsReleaseId: null, discogsGenres: [], discogsStyles: [],
    status: 'pending', decidedBy: null, decidedAt: null, roundAt: WHEN, createdAt: WHEN, updatedAt: WHEN, ...over,
  } as never);
  const withSuggestions = (...suggestions: SuggestionRow[]) => new FakeBackend({ records: rows.records, ratings: rows.ratings, members: [], suggestions });

  it('brings the shelf’s suggestions with a pull', async () => {
    await pullShelf(db, withSuggestions(row(G1), row(G2, { title: 'Stronger Than Pride' })), SHELF);
    expect((await db.suggestions.toArray()).map((s) => s.id).sort()).toEqual([G1, G2]);
  });

  it('drops a suggestion that was removed on the server', async () => {
    await pullShelf(db, withSuggestions(row(G1), row(G2)), SHELF);
    await pullShelf(db, withSuggestions(row(G1)), SHELF);
    expect((await db.suggestions.toArray()).map((s) => s.id)).toEqual([G1]);
  });

  it('leaves another shelf’s suggestions on the phone alone', async () => {
    const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await pullShelf(db, withSuggestions(row(G2)), SHELF);
    await db.suggestions.put({ ...(await db.suggestions.get(G2))!, shelfId: OTHER, id: '00000000-0000-4000-8000-0000000000a3' });
    await pullShelf(db, withSuggestions(row(G1)), SHELF);
    expect((await db.suggestions.toArray()).map((s) => s.id).sort()).toEqual([G1, '00000000-0000-4000-8000-0000000000a3']);
  });

  it('keeps a waiting suggestion.patch to dismissed on top of a pull that still says pending', async () => {
    await pullShelf(db, withSuggestions(row(G1)), SHELF);
    await savePostcards(db, [{ kind: 'suggestion.patch', shelfId: SHELF, recordId: G1, userId: K, createdAt: WHEN, fields: { status: 'dismissed', decidedBy: K, decidedAt: WHEN } }]);
    await pullShelf(db, withSuggestions(row(G1)), SHELF);
    expect(await db.suggestions.get(G1)).toMatchObject({ status: 'dismissed', decidedBy: K, decidedAt: WHEN });
  });

  it('writes nothing when a suggestion row is not understood', async () => {
    const bad = withSuggestions(row(G1, { reason: 'x'.repeat(141) }));
    await expect(pullShelf(db, bad, SHELF)).rejects.toBeInstanceOf(RowError);
    expect(await db.suggestions.count()).toBe(0);
    expect(await db.records.count()).toBe(0);
  });
});

describe('forgetLastPull', () => {
  it('makes the next pull ask for everything', async () => {
    await pullShelf(db, backend, SHELF);
    await forgetLastPull(db, SHELF);
    expect(await db.meta.get(`lastPulledAt:${SHELF}`)).toBeUndefined();
  });
});
