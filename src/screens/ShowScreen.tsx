import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBackend } from '@/app/BackendContext';
import { useCurrentShelf } from '@/app/CurrentShelf';
import { SyncNotice, useSyncStatus } from '@/app/SyncContext';
import { useUndo } from '@/app/UndoContext';
import { boughtNew, perform, type NewBuy } from '@/data/actions';
import { db } from '@/data/db';
import { wantFunFact } from '@/data/funFacts';
import type { FoundRecord } from '@/data/backend';
import { useSections, useSectionsById, useShelfItems, useTracksSpending } from '@/data/hooks';
import { spineColor } from '@/domain/labels';
import { matchFound, roleOf } from '@/domain/matchFound';
import { collectionTag, showResults } from '@/domain/shelf';
import { BuyNewSheet } from '@/ui/BuyNewSheet';
import { FoundCard } from '@/ui/FoundCard';
import { GetReadyLine } from '@/ui/GetReadyLine';
import { SpineRow } from '@/ui/SpineRow';
import { messageFor } from '@/ui/useSavedOffer';

/** Discogs results are dropped when the app comes back to the front after this long. */
const STALE_MS = 60 * 60 * 1000;
const MAX_CARDS = 12;
const MAX_QUERY = 200;
const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted';
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Record-show mode: one hand, fast. Search first; every result says where it stands.
 *  The query lives in the URL so "Back to search" from a price check can restore it. */
export function ShowScreen() {
  const { shelfId, userId } = useCurrentShelf();
  const tracksSpending = useTracksSpending();
  const items = useShelfItems(shelfId, userId);
  const sections = useSections(shelfId);
  const sectionsById = useSectionsById(shelfId);
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const navigate = useNavigate();
  const { runNow } = useSyncStatus();
  const { offer } = useUndo();
  const backend = useBackend();
  const [buying, setBuying] = useState(false);
  // The Discogs answer, held with the words it answered: it shows only while the box still holds them.
  const [found, setFound] = useState<{ query: string; results: FoundRecord[]; at: number } | null>(null);
  const [searching, setSearching] = useState<string | null>(null);
  const [message, setMessage] = useState<{ query: string; text: string } | null>(null);
  const [online, setOnline] = useState(isOnline);
  // Only the latest search may answer.
  const latest = useRef(0);
  const results = items ? showResults(items, query) : [];

  useEffect(() => {
    const update = () => setOnline(isOnline());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      latest.current++;
    };
  }, []);

  useEffect(() => {
    const dropStale = () => {
      if (document.visibilityState !== 'visible') return;
      setFound((f) => (f && Date.now() - f.at > STALE_MS ? null : f));
    };
    document.addEventListener('visibilitychange', dropStale);
    return () => document.removeEventListener('visibilitychange', dropStale);
  }, []);

  const words = query.trim();
  const canSearch = online && searching !== words && words.length >= 2;
  const discogs = found?.query === words ? found.results : [];
  const failure = message?.query === words ? message.text : null;
  const records = (items ?? []).map((i) => i.record);

  async function searchDiscogs(e?: FormEvent) {
    e?.preventDefault();
    if (!canSearch) return;
    const asked = words;
    const mine = ++latest.current;
    setSearching(asked);
    setMessage(null);
    try {
      const answer = await backend.searchDiscogs(asked, { perPage: 12 });
      if (mine !== latest.current) return;
      setFound({ query: asked, results: answer.slice(0, MAX_CARDS), at: Date.now() });
      if (answer.length === 0) setMessage({ query: asked, text: 'Discogs didn’t find that.' });
    } catch (err) {
      if (mine !== latest.current) return;
      setFound(null);
      setMessage({ query: asked, text: messageFor(err) });
    } finally {
      if (mine === latest.current) setSearching(null);
    }
  }

  function open(card: FoundRecord) {
    const role = roleOf(matchFound(records, card));
    const q = query ? `?q=${encodeURIComponent(query)}` : '';
    // Navigation state is saved in the browser's history, so the Discogs thumbnail stays out of it.
    const pressing: FoundRecord = { ...card, thumb: null };
    if (role.record && (role.tag === 'Want list' || role.tag === 'Upgrade')) {
      navigate(`/price/${role.record.id}${q}`, { state: { pressing } });
    } else {
      navigate(`/price/pressing/${card.releaseId}${q}`, { state: { found: pressing, buyable: role.buyHere } });
    }
  }

  function setQuery(next: string) {
    setSearchParams(next === '' ? {} : { q: next }, { replace: true });
  }

  async function onSave(buy: NewBuy) {
    const newId = crypto.randomUUID();
    const result = boughtNew(buy, { me: userId, now: new Date().toISOString(), shelfId, newId });
    await perform(db, result.postcards, runNow);
    // The record is saved: a failure to queue its fun fact mustn't make the save look failed.
    await wantFunFact(db, newId).catch(console.error);
    const undo = result.undo;
    if (undo) offer('In New arrivals', () => perform(db, undo, runNow));
    setBuying(false);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col pb-[calc(3rem+env(safe-area-inset-bottom))]">
      <header className="flex items-end justify-between gap-4 px-4 pt-[max(3rem,calc(env(safe-area-inset-top)+1.5rem))] pb-6">
        <h1 className="font-display text-[56px] leading-[52px] tracking-[0.01em]">At the show</h1>
        <Button asChild variant="outline" className="h-12 rounded-lg border-[1.5px] border-line-strong bg-transparent px-5 text-[15px] font-semibold">
          <Link to="/">Home</Link>
        </Button>
      </header>
      <SyncNotice />
      <GetReadyLine />
      <form role="search" onSubmit={(e) => void searchDiscogs(e)}>
        <label className="relative mx-4 mb-4 block">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-6 -translate-y-1/2 text-ink-muted" />
          <Input
            type="search"
            aria-label="Search your records"
            placeholder="Artist, title or catalog"
            enterKeyHint="search"
            autoFocus
            maxLength={MAX_QUERY}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-14 rounded-lg border-[1.5px] border-line-strong bg-surface-sunk pl-12 text-lg"
          />
        </label>
      </form>
      {query.trim() === '' ? (
        <p className="px-4 text-ink-muted">Do you own it? Is it on the want list? Type an artist, title or catalog number.</p>
      ) : (
        <>
          <h2 className={`${LABEL} px-4 pb-2`}>Yours</h2>
          {results.length === 0 ? (
            <p className="px-4 pb-4 text-ink-muted">Not in your collection or want list.</p>
          ) : sectionsById === undefined ? null : (
            <div className="border-t border-line">
              {results.map((item) => (
                <SpineRow
                  key={item.record.id}
                  record={item.record}
                  rating={item.myRating}
                  color={spineColor(item.record, sectionsById, 'all')}
                  tag={collectionTag(item.record)}
                  onOpen={() => navigate(`/price/${item.record.id}${query ? `?q=${encodeURIComponent(query)}` : ''}`)}
                />
              ))}
            </div>
          )}
          <div className="flex min-h-12 items-center justify-between gap-3 px-4 pt-4">
            <h2 className={LABEL}>On Discogs</h2>
            {online ? (
              <Button type="button" disabled={!canSearch} onClick={() => void searchDiscogs()} className="h-12 shrink-0 rounded-lg px-5 text-base font-semibold">
                {searching === words ? 'Searching Discogs…' : 'Search Discogs'}
              </Button>
            ) : (
              <p className="text-[15px] text-ink-muted">Needs signal to search Discogs.</p>
            )}
          </div>
          {/* Always mounted, so a screen reader announces the text when it arrives. */}
          <div role="status" aria-live="polite" className="px-4">
            {failure && <p className="pt-2 text-[15px] leading-[22px] text-ink-muted">{failure}</p>}
          </div>
          {discogs.length > 0 && (
            <div className="flex flex-col gap-2 px-4 pt-2">
              <ul className="flex flex-col gap-2">
                {discogs.map((card) => (
                  <li key={card.releaseId}>
                    <FoundCard found={card} tag={roleOf(matchFound(records, card)).tag} onOpen={() => open(card)} />
                  </li>
                ))}
              </ul>
              <a
                href={`https://www.discogs.com/search/?q=${encodeURIComponent(words)}&type=release`}
                target="_blank"
                rel="noopener"
                className="flex min-h-12 w-fit items-center text-[15px] text-ink-muted underline underline-offset-2"
              >
                Data provided by Discogs
              </a>
            </div>
          )}
          <div className="flex flex-col items-start gap-4 px-4 pt-4">
            {results.length === 0 && discogs.length === 0 ? (
              <Button className="h-12 rounded-lg px-6 font-display text-[22px] tracking-[0.04em]" onClick={() => setBuying(true)}>
                Bought it
              </Button>
            ) : (
              <Button variant="outline" className="h-12 rounded-lg border-[1.5px] border-line-strong bg-transparent px-5 text-[15px] font-semibold" onClick={() => setBuying(true)}>
                Not here? Bought it
              </Button>
            )}
          </div>
        </>
      )}
      <BuyNewSheet open={buying} showPricePaid={tracksSpending} initialArtist={query.trim()} sections={sections} onOpenChange={setBuying} onSave={onSave} />
    </main>
  );
}
