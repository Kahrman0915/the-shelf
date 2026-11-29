// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';
import { addUser, asUser, freshDb } from './harness';

type U = { id: string; email: string };
let db: PGlite;
let kahrman: U, megan: U;

const as = (u: U | null, sql: string, params: unknown[] = []) => asUser(db, u, () => db.query(sql, params));
const flag = async (u: U) => (await db.query<{ tracks_spending: boolean }>('select tracks_spending from public.profiles where id = $1', [u.id])).rows[0].tracks_spending;

beforeEach(async () => {
  db = await freshDb();
  kahrman = await addUser(db, 'kahrman@example.com');
  megan = await addUser(db, 'megan@example.com');
  for (const [u, name] of [[kahrman, 'Kahrman'], [megan, 'Megan']] as const) {
    await db.query('insert into public.profiles (id, display_name) values ($1, $2)', [u.id, name]);
  }
});

describe('profiles.tracks_spending', () => {
  it('is on by default', async () => {
    expect(await flag(kahrman)).toBe(true);
  });

  it('lets a member turn their own off, and back on', async () => {
    await as(kahrman, 'update public.profiles set tracks_spending = false where id = $1', [kahrman.id]);
    expect(await flag(kahrman)).toBe(false);
    await as(kahrman, 'update public.profiles set tracks_spending = true where id = $1', [kahrman.id]);
    expect(await flag(kahrman)).toBe(true);
  });

  it('changes nothing when setting someone else’s', async () => {
    await as(megan, 'update public.profiles set tracks_spending = false where id = $1', [kahrman.id]);
    expect(await flag(kahrman)).toBe(true);
  });

  it('is not readable by anon', async () => {
    await expect(as(null, 'select tracks_spending from public.profiles')).rejects.toThrow();
  });
});
