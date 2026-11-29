import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Switch } from 'radix-ui';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useBackend } from '@/app/BackendContext';
import { useCurrentShelf } from '@/app/CurrentShelf';
import { SignOutButton } from '@/app/SignOutButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Invite } from '@/data/backend';
import { db } from '@/data/db';
import { useMembers, useStorageKept, useTracksSpending } from '@/data/hooks';
import { NEEDS_SIGNAL } from '@/ui/useSavedOffer';
import { shareInvite, type ShareResult } from '@/ui/shareInvite';

const SECTION = 'font-display text-[28px] leading-7 tracking-[0.02em]';
// A try, because a test (or a webview) can swap navigator for an object whose onLine throws.
const isOnline = () => {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SettingsScreen() {
  const backend = useBackend();
  const { shelfId, userId, signOut, signOutAndDelete } = useCurrentShelf();
  const storageKept = useStorageKept();
  const members = useMembers(shelfId);
  const isOwner = members?.some((m) => m.userId === userId && m.role === 'owner') ?? false;
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const tracksSpending = useTracksSpending();
  const [savingSpending, setSavingSpending] = useState(false);
  const [spendingError, setSpendingError] = useState<string | null>(null);
  const [online, setOnline] = useState(isOnline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [shared, setShared] = useState<{ email: string; result: ShareResult } | null>(null);

  useEffect(() => {
    const update = () => setOnline(isOnline());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  async function setTracksSpending(on: boolean) {
    setSavingSpending(true);
    setSpendingError(null);
    try {
      await backend.setTracksSpending(userId, on);
      await db.members.update([shelfId, userId], { tracksSpending: on });
    } catch (e) {
      setSpendingError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingSpending(false);
    }
  }

  async function sendLink(to: string) {
    setShared({ email: to, result: await shareInvite(to) });
  }

  const loadInvites = useCallback(async () => {
    try {
      setInvites(await backend.invites(shelfId));
      setInvitesError(null);
    } catch (e) {
      setInvitesError(e instanceof Error ? e.message : String(e));
    }
  }, [backend, shelfId]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!EMAIL.test(clean)) {
      setError('That doesn’t look like an email address.');
      return;
    }
    setBusy(true);
    setError(null);
    setAdded(null);
    try {
      await backend.invite(shelfId, clean, userId);
      setEmail('');
      setAdded(clean);
      await loadInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const waiting = invites?.filter((i) => i.acceptedAt === null) ?? [];

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-8 px-4 pt-[max(1.5rem,calc(env(safe-area-inset-top)+1rem))] pb-[calc(3rem+env(safe-area-inset-bottom))]">
      <Button asChild variant="ghost" className="h-12 w-fit rounded-lg px-3 text-[15px] font-semibold">
        <Link to="/">
          <ArrowLeft className="size-5" />
          Back to the shelf
        </Link>
      </Button>
      <h1 className="font-display text-[56px] leading-[52px] tracking-[0.01em]">Shelf settings</h1>

      <section className="flex flex-col gap-3">
        <h2 className={SECTION}>On this shelf</h2>
        <ul className="flex flex-col border-t border-line">
          {(members ?? []).map((m) => (
            <li key={m.userId} className="flex min-h-12 items-center justify-between border-b border-line">
              <span className="text-[17px] font-bold">{m.displayName}</span>
              {m.role === 'owner' && <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">Owner</span>}
            </li>
          ))}
        </ul>
        <div className="flex min-h-12 items-center justify-between gap-3">
          <label htmlFor="tracks-spending" className="text-[17px] font-semibold text-ink">
            Keep track of what I paid
          </label>
          <Switch.Root
            id="tracks-spending"
            checked={tracksSpending}
            disabled={!online || savingSpending}
            onCheckedChange={(on) => void setTracksSpending(on)}
            className="relative h-12 w-14 flex-none rounded-full bg-line-strong data-[state=checked]:bg-bourbon disabled:opacity-60"
          >
            <Switch.Thumb className="block size-6 translate-x-1 rounded-full bg-surface-raised transition-transform data-[state=checked]:translate-x-7" />
          </Switch.Root>
        </div>
        {!online && <p className="text-[15px] text-ink-muted">{NEEDS_SIGNAL}</p>}
        {spendingError && (
          <p role="alert" className="text-base text-brick-ink">
            {spendingError}
          </p>
        )}
      </section>

      <Link to="/settings/sections" className="flex h-12 items-center justify-between border-y border-line text-[17px] font-bold">
        Sections
        <ChevronRight className="size-5 text-ink-muted" aria-hidden />
      </Link>

      <section className="flex flex-col gap-3">
        <h2 className={SECTION}>Invite someone</h2>
        {isOwner ? (
          <form onSubmit={sendInvite} noValidate className="flex flex-col gap-3">
            <label className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">Their email</span>
              <Input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 rounded-lg border-[1.5px] border-line-strong bg-surface-sunk text-base" />
            </label>
            <p className="text-[15px] leading-[22px] text-ink-muted">
              The app doesn’t email them. Add their email, then send them the link. They join this shelf when they sign in with that email.
            </p>
            <Button type="submit" disabled={busy} className="h-12 rounded-lg font-display text-[22px] tracking-[0.04em]">
              {busy ? 'Adding…' : 'Add to shelf'}
            </Button>
            {added && (
              <p role="status" className="text-[15px] leading-[22px]">
                Added. Now send {added} the link.
              </p>
            )}
            {error && (
              <p role="alert" className="text-base text-brick-ink">
                {error}
              </p>
            )}
          </form>
        ) : (
          <p className="text-ink-muted">Only the shelf’s owner can invite people.</p>
        )}
        {invitesError && <p className="text-[15px] text-ink-muted">Invites need signal. {invitesError}</p>}
        {waiting.length > 0 && (
          <ul className="flex flex-col border-t border-line">
            {waiting.map((i) => (
              <li key={i.email} className="flex flex-col gap-2 border-b border-line py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-base">{i.email}</span>
                    <span className="text-[13px] text-ink-muted">Hasn’t signed in yet</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void sendLink(i.email)}
                    aria-label={`Send the link to ${i.email}`}
                    className="h-12 shrink-0 rounded-lg border-[1.5px] border-line-strong bg-transparent px-4 text-[15px] font-semibold"
                  >
                    Send link
                  </Button>
                </div>
                {shared?.email === i.email && shared.result !== 'shared' && shared.result !== 'cancelled' && (
                  <p role="status" className="text-[15px] leading-[22px] text-ink-muted">
                    {shared.result === 'copied'
                      ? 'Copied. Paste it in a message to them.'
                      : `Couldn’t open sharing. Send them ${window.location.origin} and tell them to sign in with ${i.email}.`}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SignOutButton
          signOut={signOut}
          signOutAndDelete={signOutAndDelete}
          variant="outline"
          className="h-12 rounded-lg border-[1.5px] border-line-strong bg-transparent text-[15px] font-semibold"
        />
        <p className="text-[15px] leading-[22px] text-ink-muted">Signing out clears the shelf from this phone. It stays safe in your account.</p>
        {storageKept === false && (
          <p className="text-[15px] leading-[22px] text-ink-muted">This phone may clear unsent changes if it runs low on space.</p>
        )}
      </section>

      <p className="text-[13px] leading-5 text-ink-muted">
        Photos you take to add a record are sent to Anthropic’s Claude to read the sleeve. They aren’t stored there.
      </p>

      <p className="text-[13px] leading-5 text-ink-muted">
        This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.
      </p>
    </main>
  );
}
