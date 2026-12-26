import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { Button, Field, inputClass, Notice, Spinner, urlField } from '../components/ui';
import { useAction } from '../lib/action';
import { afterAccessChange, errorMessage, keys, type ServerLibrary } from '../lib/api';
import { usePlexSignIn } from '../lib/plexAuth';
import { choosePlexServer, plexServers, savePlexLibraries } from '../lib/settings';
import { LibraryPicker, UserImport } from './MediaServer';

type Stage = 'signin' | 'server' | 'libraries' | 'users';

/** Sign in with Plex → pick server → pick libraries → import Plex Home users. `saved`: the server and libraries so far. */
export function PlexConnect({
  signedIn,
  saved,
  onDone,
}: {
  signedIn: boolean;
  saved?: { machineId: string | null; sectionIds: string[] };
  onDone: () => void;
}) {
  const [stage, setStage] = useState<Stage>(signedIn ? 'server' : 'signin');
  const [libraries, setLibraries] = useState<ServerLibrary[]>([]);
  const [machineId, setMachineId] = useState<string | null>(null);
  const signIn = usePlexSignIn('setup', () => setStage('server'));

  if (stage === 'signin') {
    return (
      <div className="space-y-4">
        <p className="text-muted">
          Curatorr uses Plex to know who has watched what, and to open a pick straight in Plex. Sign in with the account that
          owns your Plex server.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="lg" onClick={signIn.start} loading={signIn.waiting}>
            {signIn.waiting ? 'Waiting for Plex…' : 'Sign in with Plex'}
          </Button>
          {/* For a Plex window closed without signing in, which Curatorr can't tell. Settings has a Cancel of its own. */}
          {signIn.waiting && (
            <Button variant="ghost" size="lg" onClick={signIn.cancel}>
              Stop waiting
            </Button>
          )}
        </div>
        {signIn.manualUrl && (
          <Notice tone="info">
            Your browser blocked the sign-in window.{' '}
            <a
              className="press-dim font-semibold underline transition"
              href={signIn.manualUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open Plex sign-in
            </a>{' '}
            and come back here when you're done.
          </Notice>
        )}
        {signIn.error && <Notice>{signIn.error}</Notice>}
      </div>
    );
  }

  if (stage === 'server') {
    return (
      <ServerPicker
        onPicked={(libs, machine) => {
          setLibraries(libs);
          setMachineId(machine);
          setStage('libraries');
        }}
        onSignInAgain={() => setStage('signin')}
      />
    );
  }

  if (stage === 'libraries') {
    return (
      <LibraryPicker
        libraries={libraries}
        // Every Plex server numbers its libraries from 1, so the saved ones only mean something on the same server.
        initial={saved && saved.machineId === machineId ? saved.sectionIds : undefined}
        onSave={savePlexLibraries}
        onSaved={() => setStage('users')}
        onBack={() => setStage('server')}
        backLabel="Choose another server"
      />
    );
  }

  return <UserImport server="plex" onDone={onDone} />;
}

function ServerPicker({
  onPicked,
  onSignInAgain,
}: {
  onPicked: (libs: ServerLibrary[], machineId: string) => void;
  onSignInAgain: () => void;
}) {
  const servers = useQuery({
    queryKey: keys.plexServers,
    queryFn: plexServers,
    staleTime: 0,
  });
  const [choice, setChoice] = useState<{ machineId: string; url: string; name: string } | null>(null);
  const [manual, setManual] = useState('');
  const { busy: saving, error, run } = useAction();

  const firstOk = servers.data?.flatMap((s) => s.connections.filter((c) => c.ok).map((c) => ({ ...c, server: s })))[0];
  const selected =
    choice ?? (firstOk ? { machineId: firstOk.server.machineId, url: firstOk.url, name: firstOk.server.name } : null);

  const typed = manual.trim();
  const save = () => {
    const target = typed ? { url: typed } : selected;
    if (!target) return;
    void run(async () => {
      const res = await choosePlexServer(target);
      onPicked(res.libraries, res.machineId);
    });
  };

  if (servers.isLoading) {
    return (
      <div className="flex items-center gap-3 text-muted">
        <Spinner className="size-5" /> Looking for your Plex servers and testing how to reach them…
      </div>
    );
  }
  if (servers.error) {
    return (
      <div className="space-y-3">
        <Notice>{errorMessage(servers.error)}</Notice>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => servers.refetch()} loading={servers.isFetching}>
            Try again
          </Button>
          <Button variant="ghost" onClick={onSignInAgain}>
            Sign in again
          </Button>
        </div>
      </div>
    );
  }
  if (!servers.data?.length) {
    return (
      <div className="space-y-3">
        <Notice>This Plex account doesn't own any servers.</Notice>
        <Button onClick={onSignInAgain}>Sign in again</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-muted">
        {firstOk
          ? 'Choose the server Curatorr should read from. Addresses that answered are marked.'
          : 'None of these addresses answered Curatorr. Enter one that it can reach.'}
      </p>
      {servers.data.map((s) => (
        // A fieldset is as wide as its longest line unless told otherwise: without min-w-0, a plex.direct address
        // pushes it past the card on a phone instead of being shortened.
        <fieldset key={s.machineId} className="min-w-0 rounded-2xl bg-ink/60 p-4 ring-1 ring-line">
          <legend className="px-1 font-semibold">{s.name}</legend>
          <div className="mt-1 space-y-1">
            {s.connections.map((c) => {
              const active = selected?.machineId === s.machineId && selected.url === c.url && !manual;
              return (
                <label
                  key={c.url}
                  className={clsx(
                    'flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition',
                    active ? 'bg-accent/15 ring-1 ring-accent/50' : 'hover:bg-white/5',
                  )}
                >
                  <input
                    type="radio"
                    name="plex-connection"
                    className="accent-indigo-500"
                    checked={active}
                    onChange={() => {
                      setManual('');
                      setChoice({ machineId: s.machineId, url: c.url, name: s.name });
                    }}
                  />
                  <span className={clsx('size-2 shrink-0 rounded-full', c.ok ? 'bg-emerald-400' : 'bg-faint')} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{c.url}</span>
                  <span className="shrink-0 text-xs text-faint">
                    {c.ok ? `${c.ms} ms` : 'no answer'}
                    {c.local ? ', local' : c.relay ? ', relay' : ''}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <Field label="Or enter an address" hint="For example http://192.168.1.10:32400 when Plex runs on the same NAS.">
        <input
          className={inputClass}
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="http://"
          {...urlField}
          // Not a form: Done only puts the keyboard away, to show the button under the field.
          enterKeyHint="done"
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Field>
      {error && <Notice>{error}</Notice>}
      <Button variant="primary" size="lg" onClick={save} loading={saving} disabled={!selected && !typed}>
        Use this server
      </Button>
    </div>
  );
}

/** The server owner signs in with Plex to manage Curatorr on this device; everything reloads as the owner. */
export function OwnerSignIn() {
  const qc = useQueryClient();
  const signIn = usePlexSignIn('login', () => afterAccessChange(qc));
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={signIn.start} loading={signIn.waiting}>
          {signIn.waiting ? 'Waiting for Plex…' : 'Sign in with Plex'}
        </Button>
        {/* For a Plex window closed without signing in, which Curatorr can't tell. */}
        {signIn.waiting && (
          <Button variant="ghost" onClick={signIn.cancel}>
            Cancel
          </Button>
        )}
      </div>
      {signIn.manualUrl && (
        <p className="mt-3 text-sm text-muted">
          Pop-up blocked.{' '}
          <a
            className="press-dim font-semibold text-indigo-300 underline transition"
            href={signIn.manualUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open Plex sign-in
          </a>
        </p>
      )}
      {signIn.error && (
        <div className="mt-3">
          <Notice>{signIn.error}</Notice>
        </div>
      )}
    </>
  );
}
