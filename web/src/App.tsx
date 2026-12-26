import type { AppStatus } from '@curatorr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DecidingInvite } from './components/DecidingInvite';
import { CenteredState, Frame, Shell } from './components/Shell';
import { Button, buttonClass, Notice, Spinner } from './components/ui';
import { WhatsNew } from './components/WhatsNew';
import {
  afterLibraryChange,
  errorMessage,
  isNetworkError,
  likeSeedsQuery,
  profilesQuery,
  PROXY_SIGN_IN,
  ProxySignInError,
  refreshPicking,
  useStatus,
  wizardQuery,
} from './lib/api';
import { DECIDE } from './lib/deciding';
import { useLocation } from './lib/router';
import { isStep } from './lib/wizard';
import { yearFrom } from './lib/year';
import { DecideScreen } from './screens/Decide';
import { GenresScreen } from './screens/Genres';
import { LikeScreen } from './screens/Like';
import { isMarkList, VERDICT_LIST, WHICH_SEEN } from './lib/marks';
import { MarksScreen } from './screens/Marks';
import { PickScreen } from './screens/Pick';
import { ProfilesScreen } from './screens/Profiles';
import { SettingsScreen } from './screens/Settings';
import { SetupScreen } from './screens/Setup';
import { VerdictsScreen } from './screens/Verdicts';
import { WhichSeenScreen } from './screens/WhichSeen';
import { WhyMovieScreen, WhyScreen } from './screens/Why';
import { WizardScreen } from './screens/Wizard';
import { YearReviewScreen } from './screens/YearReview';

export function App() {
  const { path, search } = useLocation();
  const status = useStatus();
  const opening = useOpening(path, status.data);
  const offline = useOffline(status);
  useLibraryRefresh(status.data?.library.lastSync);
  useHistoryRefresh(status.data);

  if ((status.isLoading && !offline) || opening) return <Launch />;

  const proxied = status.error instanceof ProxySignInError;
  if (!status.data && proxied) {
    return (
      <Frame bare>
        <Shell>
          <CenteredState title="Sign in first">
            <p className="text-muted">{errorMessage(status.error)} Then you come back here.</p>
            <ProxySignIn />
          </CenteredState>
        </Shell>
      </Frame>
    );
  }

  // Only when nothing has loaded yet. A later check that fails (say, coming back to the app while
  // Wi-Fi reconnects) leaves the screen as it is, and its own requests say what went wrong.
  if (!status.data) {
    return (
      <Frame bare>
        <Shell>
          <CenteredState title="Can't reach Curatorr">
            {/* A server error adds something; a network error would only repeat the title. */}
            {status.error && !isNetworkError(status.error) && <Notice>{errorMessage(status.error)}</Notice>}
            <p className="text-muted">
              Check that the Curatorr container is running and your device is on the right network. Curatorr keeps
              trying, and opens as soon as it answers.
            </p>
            <Button onClick={() => status.refetch()} loading={status.isFetching}>
              Try again
            </Button>
          </CenteredState>
        </Shell>
      </Frame>
    );
  }

  const { screen, bare, covered } = screenFor(path, search, status.data);
  return (
    <>
      <Frame bare={bare} covered={covered}>
        {/* The proxy's sign-in ran out with the app open: what's on screen stays, but nothing else will load. */}
        {proxied && (
          <div role="alert" className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-safe-4 pb-4 sm:px-safe-6">
            <p className="min-w-48 flex-1 text-sm text-muted">{errorMessage(status.error)}</p>
            <ProxySignIn />
          </div>
        )}
        <DecidingInvite status={status.data} path={path} covered={covered || bare} />
        {screen}
      </Frame>
      <WhatsNew setupComplete={status.data.setupComplete} wait={path === DECIDE} />
    </>
  );
}

/** A plain link, so the browser itself goes there and the proxy can show its page. */
function ProxySignIn() {
  return (
    <a href={PROXY_SIGN_IN} className={buttonClass('primary')}>
      Sign in
    </a>
  );
}

/**
 * A library sync the app saw finish (Sync now, or one it noticed running) changes what the questions offer: they
 * refresh, instead of showing counts from before it for up to five minutes.
 */
function useLibraryRefresh(lastSync: number | null | undefined) {
  const qc = useQueryClient();
  const seen = useRef(lastSync);
  useEffect(() => {
    if (lastSync === undefined) return;
    if (seen.current !== undefined && lastSync !== seen.current) afterLibraryChange(qc);
    seen.current = lastSync;
  }, [lastSync, qc]);
}

/**
 * Opening the app reads what was watched in the background, so picks can show first that are from before it. Once a
 * read changed something (the movie on screen got watched, say), they're fetched again.
 */
function useHistoryRefresh(status: AppStatus | undefined) {
  const qc = useQueryClient();
  const seen = useRef<{ viewers: string; changedAt: number | null } | null>(null);
  const viewers = [status?.profile, ...(status?.together ?? [])].map((p) => p?.id).join();
  const changedAt = status?.history.changedAt ?? null;
  useEffect(() => {
    if (!viewers) return;
    const before = seen.current;
    seen.current = { viewers, changedAt };
    // Someone else picking has picks of their own already.
    if (before?.viewers === viewers && changedAt != null && changedAt !== before.changedAt) refreshPicking(qc);
  }, [viewers, changedAt, qc]);
}

/** While Curatorr can't be reached, the app tries again this often, as well as on coming back to the foreground. */
const RETRY_OFFLINE_MS = 10_000;

/**
 * True once the status has failed with nothing loaded: Curatorr can't be reached, away from home say. The screen that
 * says so stays up while the app keeps trying, instead of each try bringing back the launch screen, and the app opens
 * once Curatorr answers. Coming back to the foreground or onto a network tries at once (the status query does that).
 */
function useOffline(status: ReturnType<typeof useStatus>) {
  const [offline, setOffline] = useState(false);
  const { data, isError, refetch } = status;
  useEffect(() => {
    if (data) setOffline(false);
    else if (isError) setOffline(true);
  }, [data, isError]);
  useEffect(() => {
    if (!offline) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refetch({ cancelRefetch: false });
    }, RETRY_OFFLINE_MS);
    return () => clearInterval(timer);
  }, [offline, refetch]);
  return offline;
}

/**
 * What shows while the app opens: the logo, where an iPhone's startup image (web/scripts/splash.mjs) and index.html
 * already draw it, so opening never moves it. The spinner only comes after a moment, under it: a quick launch shows
 * the logo alone.
 */
function Launch() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="grid min-h-dvh place-items-center">
      <div className="relative">
        <img src="/logo.svg" alt="Curatorr" className="size-24" />
        {slow && <Spinner className="absolute top-full left-1/2 mt-8 size-6 -translate-x-1/2 text-muted" />}
      </div>
    </div>
  );
}

/**
 * At launch, the app stays on the launch screen until its first screen has what it shows (loaded alongside the
 * status, see loadFirstScreen): the first question with the "Something like…" posters, or "Who's watching?" with the
 * profiles. So it opens once, whole, instead of showing the header with a spinner of its own. Later screens load as
 * they always do.
 */
function useOpening(path: string, status: AppStatus | undefined) {
  const [opened, setOpened] = useState(false);
  // Without a profile every address but Settings shows "Who's watching?"; with one, / and /ask/genre show the first
  // question (see screenFor).
  const firstScreen = path !== '/settings' && (!status?.profile || path === '/' || path === '/ask/genre');
  const atStart = !opened && status?.setupComplete === true && firstScreen;
  const question = atStart && Boolean(status?.profile);
  const genre = useQuery({ ...wizardQuery('genre', {}), enabled: question });
  const seeds = useQuery({ ...likeSeedsQuery(''), enabled: question });
  const profiles = useQuery({ ...profilesQuery, enabled: atStart && !status?.profile });
  const waiting = atStart && (question ? genre.isPending || seeds.isPending : profiles.isPending);
  useEffect(() => {
    if (status && !waiting) setOpened(true);
  }, [status, waiting]);
  return waiting;
}

/** The screen for this address, and whether the top bar leaves out Settings and the profile, or is out of sight. */
function screenFor(
  path: string,
  search: URLSearchParams,
  s: AppStatus,
): { screen: ReactNode; bare?: boolean; covered?: boolean } {
  if (!s.setupComplete) return { screen: <SetupScreen />, bare: true };
  if (path === '/settings') return { screen: <SettingsScreen /> };
  if (!s.profile || path === '/profiles') return { screen: <ProfilesScreen />, bare: true };
  // Each set of picks gets a screen of its own, so "Something like this" from a pick's poster starts afresh.
  if (path === '/pick') return { screen: <PickScreen key={search.toString()} search={search} /> };
  if (path === DECIDE) return { screen: <DecideScreen /> };
  if (path === '/like') return { screen: <LikeScreen search={search} /> };
  const year = yearFrom(path);
  if (year) return { screen: <YearReviewScreen key={year} year={year} />, covered: true };
  // The profile's lists, opened from Settings.
  const list = /^\/settings\/([a-z]+)$/.exec(path)?.[1];
  if (isMarkList(list)) return { screen: <MarksScreen list={list} /> };
  if (list === VERDICT_LIST.id) return { screen: <VerdictsScreen /> };
  if (path === WHICH_SEEN) return { screen: <WhichSeenScreen search={search} /> };
  if (list === 'genres') return { screen: <GenresScreen /> };
  if (list === 'why') return { screen: <WhyScreen search={search} /> };
  const why = /^\/settings\/why\/(\d+)$/.exec(path)?.[1];
  if (why) return { screen: <WhyMovieScreen key={why} movieId={Number(why)} /> };

  const step = /^\/ask\/([a-z]+)$/.exec(path)?.[1];
  if (isStep(step)) return { screen: <WizardScreen step={step} search={search} /> };
  return { screen: <WizardScreen step="genre" search={new URLSearchParams()} /> };
}
