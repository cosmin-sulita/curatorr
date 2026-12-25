import type { Profile, RestrictionProfile } from '@curatorr/shared';
import clsx from 'clsx';
import { Check, Lock, Settings, Users } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { useState } from 'react';
import { PinPad } from '../components/PinPad';
import { BottomBar, Shell } from '../components/Shell';
import { Title } from '../components/Title';
import { Avatar, Button, Notice, Spinner } from '../components/ui';
import { ApiError, errorMessage, useProfiles, useSelectProfile, useSelectTogether, useStatus } from '../lib/api';
import { listNames, serverCopy, serverName } from '../lib/format';
import { Link, navigate } from '../lib/router';

/** Who a parental limit is for, as Curatorr applies it (custom Plex limits and Jellyfin ages map to these). */
export const RESTRICTION_LABEL: Record<NonNullable<RestrictionProfile>, string> = {
  little_kid: 'Kids',
  older_kid: 'Older kids',
  teen: 'Teens',
};

/** For what went wrong, under the profiles: a household can have more of them than fit on a phone. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

export function ProfilesScreen() {
  const { data: profiles, isLoading, isFetching, error, refetch } = useProfiles();
  const { data: status } = useStatus();
  const select = useSelectProfile();
  const selectTogether = useSelectTogether();
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  // Watching together: who's ticked, in the order they were. Null while picking one profile.
  const [picked, setPicked] = useState<number[] | null>(null);
  const pending = select.isPending || selectTogether.isPending;

  /** The last failure goes once there's something else on: another choice, or the pad closed. */
  const forget = () => {
    if (pending) return;
    select.reset();
    selectTogether.reset();
  };

  const askPin = (profile: Profile | undefined, err: ApiError, pin?: string) => {
    if (!profile) return;
    setPinError(pin ? err.message : null);
    setPinFor(profile);
  };

  const choose = (profile: Profile, pin?: string) => {
    if (pending) return;
    select.mutate(
      { id: profile.id, pin },
      {
        onSuccess: () => {
          setPinFor(null);
          navigate('/');
        },
        onError: (err) => {
          if (err instanceof ApiError && err.data.needPin) askPin(profile, err, pin);
          // Couldn't be checked: said on the pad, which covers the screen.
          else if (pin) setPinError(errorMessage(err));
        },
      },
    );
  };

  // A protected profile asks for its PIN, then the group starts again with it.
  const start = (pin?: { id: number; pin: string }) => {
    if (pending || !picked || picked.length < 2) return;
    selectTogether.mutate(
      { ids: picked, pin },
      {
        onSuccess: () => {
          setPinFor(null);
          navigate('/');
        },
        onError: (err) => {
          if (err instanceof ApiError && err.data.needPin) {
            // Once one person's PIN went through, the next person's pad opens clean: it's only wrong when it's theirs.
            const theirs = pin && pin.id === err.data.profileId ? pin.pin : undefined;
            askPin(profiles?.find((p) => p.id === err.data.profileId), err, theirs);
          } else if (pin) {
            setPinError(errorMessage(err));
          }
        },
      },
    );
  };

  const toggle = (id: number) => {
    forget();
    setPicked((ids) => (ids?.includes(id) ? ids.filter((x) => x !== id) : [...(ids ?? []), id]));
  };
  const pickedNames = (picked ?? []).flatMap((id) => profiles?.find((p) => p.id === id)?.name ?? []);
  const startLabel = pickedNames.length >= 2 ? `Start with ${listNames(pickedNames)}` : 'Pick two or more people';
  const tapped = profiles?.find((p) => p.id === select.variables?.id);
  const failure = [select.error, selectTogether.error].find((e) => e && !(e instanceof ApiError && e.data.needPin));
  // What went wrong stands next to what was tapped: over Start for a group, under the profiles for one of them.
  const startButtons = (className: string) => (
    <div className={className}>
      {failure && !pinFor && (
        <div className="w-full max-md:mb-2">
          <Notice>{errorMessage(failure)}</Notice>
        </div>
      )}
      <Button variant="primary" size="lg" className="w-full md:w-auto" disabled={pickedNames.length < 2} loading={selectTogether.isPending} onClick={() => start()}>
        {failure ? 'Try again' : startLabel}
      </Button>
      <Button
        variant="ghost"
        size="lg"
        className="w-full md:w-auto"
        onClick={() => {
          setPicked(null);
          forget();
        }}
      >
        Cancel
      </Button>
    </div>
  );

  return (
    <>
      <Shell>
        <div className="flex flex-col items-center pt-10 sm:pt-20">
          <Title className="text-center text-5xl sm:text-6xl">{picked ? "Who's watching together?" : "Who's watching?"}</Title>
          <p className="mt-3 max-w-sm text-center text-muted">
            {picked
              ? `Picks skip what any of you has watched in ${serverName(status?.server)}, within everyone's limits.`
              : `Picks skip the movies this person has already watched in ${serverName(status?.server)}.`}
          </p>

          {isLoading && <Spinner className="mt-16 size-8" />}
          {error && !profiles && (
            <div className="mt-10 flex flex-col items-center gap-4">
              <Notice>{errorMessage(error)}</Notice>
              <Button onClick={() => refetch()} loading={isFetching}>
                Try again
              </Button>
            </div>
          )}
          {profiles && profiles.length === 0 && (
            <div className="mt-16 max-w-sm text-center">
              <h2 className="font-display text-4xl">No profiles yet</h2>
              <p className="mt-4 text-muted">
                {`In Settings, ${serverCopy(status?.server).admins} can import ${serverCopy(status?.server).home} users.`}
              </p>
            </div>
          )}

          <ul className="mt-12 grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:grid-cols-4">
            {profiles?.map((p) => {
              const busy = select.isPending && select.variables?.id === p.id;
              const ticked = Boolean(picked?.includes(p.id));
              return (
                <li key={p.id}>
                  {/* Not `disabled` while a pick is pending: that would drop focus, which the PIN pad gives back. */}
                  <button
                    onClick={() => (picked ? toggle(p.id) : choose(p))}
                    aria-disabled={pending}
                    aria-pressed={picked ? ticked : undefined}
                    className="group flex w-32 flex-col items-center gap-3 rounded-2xl p-2 text-center transition press aria-disabled:cursor-wait"
                  >
                    <span className="relative">
                      <Avatar
                        name={p.name}
                        src={p.avatarUrl}
                        className={clsx(
                          'size-24 ring-4 transition group-hover:ring-accent-2 group-focus-visible:ring-focus sm:size-28',
                          ticked ? 'ring-accent' : 'ring-transparent',
                          ((select.isPending && !busy) || (picked && !ticked)) && 'opacity-60',
                        )}
                      />
                      {busy && (
                        <span className="absolute inset-0 grid place-items-center rounded-full bg-ink/60">
                          <Spinner className="size-8 text-white" />
                        </span>
                      )}
                      {ticked && (
                        <span className="absolute -top-1 -right-1 grid size-8 place-items-center rounded-full bg-accent ring-4 ring-ink">
                          <Check className="size-4 text-white" aria-hidden />
                        </span>
                      )}
                      {p.locked && (
                        <span className="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full bg-raised ring-4 ring-ink">
                          <Lock className="size-4 text-muted" aria-hidden />
                        </span>
                      )}
                    </span>
                    <span className="font-semibold text-fg">{p.name}</span>
                    {p.restrictionProfile && (
                      <span className="-mt-2 text-xs text-faint">{RESTRICTION_LABEL[p.restrictionProfile]}</span>
                    )}
                    {/* The lock badge is decorative; this says the same after the name. */}
                    {p.locked && <span className="sr-only">PIN protected</span>}
                  </button>
                </li>
              );
            })}
          </ul>

          {!picked && failure && !pinFor && (
            <div ref={intoView} className="mt-8 flex max-w-md flex-col items-center gap-3">
              <Notice>{errorMessage(failure)}</Notice>
              {tapped && <Button onClick={() => choose(tapped)}>Try again</Button>}
            </div>
          )}

          {/* Watching together: the device's own profile starts ticked. */}
          {!picked && (profiles?.length ?? 0) >= 2 && (
            <Button
              className="mt-12"
              onClick={() => {
                forget();
                setPicked(status?.profile && profiles?.some((p) => p.id === status.profile!.id) ? [status.profile.id] : []);
              }}
            >
              <Users className="size-4" /> Watching together
            </Button>
          )}
          {picked && startButtons('mt-12 hidden flex-wrap justify-center gap-3 md:flex')}

          {/* This screen has no Settings button in its header, and picking someone can depend on what's in there: the
              owner signing in with Plex again, say. */}
          {!picked && (
            <Link
              to="/settings"
              className="press-dim mt-10 inline-flex min-h-11 items-center gap-2 px-3 text-sm font-semibold text-muted transition hover:text-fg"
            >
              <Settings className="size-4" aria-hidden /> Settings
            </Link>
          )}
          {/* Phones: room for the bar. */}
          {picked && <div className="h-36 md:hidden" aria-hidden />}
        </div>
      </Shell>

      {/* Phones: Start stays under the thumb. Outside Shell, like every fixed bar. */}
      {picked && <BottomBar>{startButtons('flex flex-col gap-1')}</BottomBar>}

      {/* Outside Shell: its <main> is a stacking context below the header. */}
      <AnimatePresence>
        {pinFor && (
          <PinPad
            profile={pinFor}
            title={`Enter ${pinFor.name}'s ${serverCopy(status?.server).pin}`}
            subtitle="Asked again once this device switches to someone else."
            error={pinError}
            busy={pending}
            onCancel={() => {
              setPinFor(null);
              setPinError(null);
              // What the pad said goes with it.
              forget();
            }}
            onSubmit={(pin) => (picked ? start({ id: pinFor.id, pin }) : choose(pinFor, pin))}
          />
        )}
      </AnimatePresence>
    </>
  );
}

