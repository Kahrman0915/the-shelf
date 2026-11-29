import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { Button } from '@/components/ui/button';
import { db } from '@/data/db';
import { AddWantScreen } from '@/screens/AddWantScreen';
import { AddScreen } from '@/screens/AddScreen';
import { ArrivalsScreen } from '@/screens/ArrivalsScreen';
import { EditScreen } from '@/screens/EditScreen';
import { NameScreen } from '@/screens/NameScreen';
import { PriceCheckScreen } from '@/screens/PriceCheckScreen';
import { PressingPriceScreen } from '@/screens/PressingPriceScreen';
import { SectionsScreen } from '@/screens/SectionsScreen';
import { WantListScreen } from '@/screens/WantListScreen';
import { SettingsScreen } from '@/screens/SettingsScreen';
import { ShelfScreen } from '@/screens/ShelfScreen';
import { ShowScreen } from '@/screens/ShowScreen';
import { SignInScreen } from '@/screens/SignInScreen';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { OpeningSplash } from '@/ui/ShelfIntro';
import { RecordScreen } from '@/screens/RecordScreen';
import { useBackend } from './BackendContext';
import { CurrentShelfProvider } from './CurrentShelf';
import { GetReadyProvider } from './GetReadyContext';
import { SignOutButton } from './SignOutButton';
import { isShowPath } from './routes';
import { SyncProvider } from './SyncContext';
import { UndoBar, UndoProvider } from './UndoContext';
import { useFunFacts } from './useFunFacts';
import { useSession } from './useSession';

const MODE_KEY = 'shelf:mode';

function readMode(): string | null {
  try {
    return localStorage.getItem(MODE_KEY);
  } catch {
    return null;
  }
}

/** Home is midnight; show mode (search and price check) is paper. The last mode is remembered on this phone. */
function useModeTheme() {
  const { pathname } = useLocation();
  const show = pathname === '/settings' || pathname.startsWith('/settings/') || isShowPath(pathname);
  useEffect(() => {
    if (show) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = 'midnight';
    try {
      localStorage.setItem(MODE_KEY, show ? 'show' : 'home');
    } catch {
      // Private browsing: the app still works, it just won't remember the mode.
    }
  }, [show]);
}

const previousPersonMessage = (n: number) =>
  n === 1
    ? '1 change from the previous person on this phone hasn’t been sent. Continuing deletes it.'
    : `${n} changes from the previous person on this phone haven’t been sent. Continuing deletes them.`;

/** Works the fun-fact queue for as long as someone is signed in. */
function FunFactRunner() {
  useFunFacts();
  return null;
}

/** Sends the app to show mode once at startup, so tapping Home later isn't bounced back. */
function RedirectOnce({ to, onDone }: { to: string; onDone: () => void }) {
  useEffect(() => {
    onDone();
  }, [onDone]);
  return <Navigate to={to} replace />;
}

export default function App() {
  const backend = useBackend();
  const { session, verified, chooseName, retry, signOut, signOutAndDelete, continueAndDelete, goBack } = useSession(backend, db);
  const { pathname } = useLocation();
  // Read once, before useModeTheme overwrites the stored mode.
  const [startInShow, setStartInShow] = useState(() => readMode() === 'show' && pathname === '/');
  useModeTheme();
  // The short opening plays once per app start, for someone already signed in. Anyone who passes through
  // sign-in or naming has just watched the full one there, so they skip it.
  const [opening, setOpening] = useState(true);
  const openingDone = useCallback(() => setOpening(false), []);
  const sawSignIn = session.state === 'signed-out' || session.state === 'needs-name';
  useEffect(() => {
    if (sawSignIn) setOpening(false);
  }, [sawSignIn]);

  if (session.state === 'loading') return null;
  if (session.state === 'signed-out') return <SignInScreen backend={backend} onVerified={verified} />;
  if (session.state === 'previous-unsent') {
    return (
      <>
        {/* Not the sign-in screen: Go back mounts a fresh one, rather than one stuck on its code step. */}
        <main className="min-h-dvh" />
        <ConfirmDialog
          open
          message={previousPersonMessage(session.count)}
          confirmLabel="Continue and delete"
          cancelLabel="Go back"
          danger="confirm"
          onConfirm={() => void continueAndDelete()}
          onCancel={() => void goBack()}
        />
      </>
    );
  }
  if (session.state === 'needs-name') return <NameScreen onSubmit={chooseName} />;
  if (session.state === 'error') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <h1 className="font-display text-[44px] leading-[44px]">Couldn’t open your shelf</h1>
        <p className="text-ink-muted">{session.message}</p>
        <Button className="h-12 rounded-lg font-display text-[22px] tracking-[0.04em]" onClick={retry}>
          Try again
        </Button>
        <SignOutButton signOut={signOut} signOutAndDelete={signOutAndDelete} variant="ghost" className="h-12" />
      </main>
    );
  }

  return (
    <CurrentShelfProvider value={{ shelfId: session.shelfId, userId: session.user.userId, email: session.user.email, signOut, signOutAndDelete }}>
      <SyncProvider backend={backend} shelfId={session.shelfId}>
        <FunFactRunner />
        <GetReadyProvider>
          <UndoProvider>
            <Routes>
              <Route
                path="/"
                element={startInShow ? <RedirectOnce to="/show" onDone={() => setStartInShow(false)} /> : <ShelfScreen />}
              />
              <Route path="/add" element={<AddScreen />} />
              <Route path="/want" element={<WantListScreen />} />
              <Route path="/want/add" element={<AddWantScreen />} />
              <Route path="/show" element={<ShowScreen />} />
              <Route path="/arrivals" element={<ArrivalsScreen />} />
              <Route path="/record/:id" element={<RecordScreen />} />
              <Route path="/record/:id/edit" element={<EditScreen />} />
              <Route path="/price/pressing/:releaseId" element={<PressingPriceScreen />} />
              <Route path="/price/:id" element={<PriceCheckScreen />} />
              <Route path="/settings" element={<SettingsScreen />} />
              <Route path="/settings/sections" element={<SectionsScreen />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <UndoBar />
            {opening && <OpeningSplash onDone={openingDone} />}
          </UndoProvider>
        </GetReadyProvider>
      </SyncProvider>
    </CurrentShelfProvider>
  );
}
