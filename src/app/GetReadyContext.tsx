import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db } from '@/data/db';
import { getReady, readyTargets } from '@/data/getReady';
import { useBackend } from './BackendContext';
import { useCurrentShelf } from './CurrentShelf';

type GetReadyValue = { run: () => void; running: boolean; done: number; total: number; message: string | null };

const GetReadyContext = createContext<GetReadyValue | null>(null);

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * Runs Get ready for the signed-in shelf: one run at a time, app-wide, so it carries on across screens. It pauses
 * while the app is in the background, and stops (quietly) when this provider goes at sign-out.
 */
export function GetReadyProvider({ children }: { children: ReactNode }) {
  const backend = useBackend();
  const { shelfId } = useCurrentShelf();
  const [state, setState] = useState({ running: false, done: 0, total: 0, message: null as string | null });
  const running = useRef(false);
  const stopped = useRef(false);
  // Waits in progress (a sleep, or for the app to come back), ended early when the provider goes.
  const waits = useRef(new Set<() => void>());

  useEffect(() => {
    stopped.current = false;
    const pending = waits.current;
    return () => {
      stopped.current = true;
      for (const end of [...pending]) end();
    };
  }, []);

  /** A wait that ends when `listen` says so, or at once when the provider goes. */
  const waitFor = useCallback((listen: (end: () => void) => () => void) => {
    if (stopped.current) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const end = () => {
        unlisten();
        waits.current.delete(end);
        resolve();
      };
      const unlisten = listen(end);
      waits.current.add(end);
    });
  }, []);

  const run = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setState({ running: true, done: 0, total: 0, message: null });
    const sleep = (ms: number) =>
      waitFor((end) => {
        const timer = setTimeout(end, ms);
        return () => clearTimeout(timer);
      });
    const whenVisible = () =>
      visible()
        ? Promise.resolve()
        : waitFor((end) => {
            const onChange = () => {
              if (visible()) end();
            };
            document.addEventListener('visibilitychange', onChange);
            return () => document.removeEventListener('visibilitychange', onChange);
          });
    void (async () => {
      try {
        const records = await db.records.where('shelfId').equals(shelfId).toArray();
        const result = await getReady(
          { db, backend, now: Date.now, sleep, whenVisible, stopped: () => stopped.current },
          readyTargets(records),
          (done, total) => {
            if (!stopped.current) setState((s) => ({ ...s, done, total }));
          },
        );
        if (!stopped.current) setState({ running: false, done: result.done, total: result.total, message: result.stopMessage });
      } catch (e) {
        // getReady handles Discogs' answers itself; this is the phone failing to read its own records.
        console.error('Get ready failed', e instanceof Error ? e.name : 'error');
        if (!stopped.current) setState((s) => ({ ...s, running: false }));
      } finally {
        running.current = false;
      }
    })();
  }, [backend, shelfId, waitFor]);

  const value = useMemo(() => ({ ...state, run }), [state, run]);
  return <GetReadyContext.Provider value={value}>{children}</GetReadyContext.Provider>;
}

export function useGetReady(): GetReadyValue {
  const value = useContext(GetReadyContext);
  if (!value) throw new Error('useGetReady() needs <GetReadyProvider> around it.');
  return value;
}
