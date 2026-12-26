import type { BlobatarOptions } from 'blobatar';
import { blobatarUri } from 'blobatar/uri';
import clsx from 'clsx';
import { LoaderCircle, Search } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FormEvent,
  type ImgHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { CROSS_ORIGIN, probeCached, retryWithoutCors } from '../lib/pictures';

export {
  CROSS_ORIGIN,
  PICTURE,
  probeCached,
  preloadImages,
  retryWithoutCors,
  sized,
  warmImages,
  type Priority,
} from '../lib/pictures';

/** `selected`: a toggle that's on, like the Watchlist button on a pick that's already on the watchlist. */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'selected';
type Size = 'sm' | 'md' | 'lg';

/** Button styling, shared with links that look like buttons. */
export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return clsx(
    'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition select-none press',
    'disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' && 'h-9 px-3 text-sm',
    size === 'md' && 'h-11 px-4 text-[15px]',
    size === 'lg' && 'h-14 px-6 text-base',
    variant === 'primary' && 'bg-accent-gradient text-white shadow-lg shadow-accent/25 hover:brightness-110',
    variant === 'secondary' && 'bg-raised text-fg ring-1 ring-line hover:bg-[#2a3150]',
    variant === 'ghost' && 'text-muted hover:bg-white/5 hover:text-fg',
    variant === 'danger' && 'bg-red-500/10 text-red-300 ring-1 ring-red-500/30 hover:bg-red-500/20',
    variant === 'selected' && 'bg-indigo-500/15 text-indigo-100 ring-1 ring-indigo-400/40 hover:bg-indigo-500/25',
    className,
  );
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={buttonClass(variant, size, className)}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <LoaderCircle role="status" aria-label="Loading" className={clsx('animate-spin text-muted', className ?? 'size-6')} />
  );
}

/** Over something tapped whose screen takes a moment to open, like the avatar's on "Who's watching?". */
export function Pending({ className = 'rounded-2xl' }: { className?: string }) {
  return (
    <span className={clsx('absolute inset-0 grid place-items-center bg-ink/60', className)}>
      <Spinner className="size-7 text-white" />
    </span>
  );
}

/** A picture that arrives this soon after it's shown came from the device's storage, not the network. */
const QUICK_MS = 100;

type ImgProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src?: string | null };

/**
 * An image that fades in when loaded and degrades to a tinted block when missing. A new address is a new picture: it
 * fades in or fails on its own, and loads with CORS again even if the last one had to go without.
 */
export function Img(props: ImgProps) {
  return <Picture key={props.src ?? ''} {...props} />;
}

function Picture({ src, className, alt = '', style, ...rest }: ImgProps) {
  // Starting out loaded means a preloaded or just-shown image appears at once instead of fading in.
  const [loaded, setLoaded] = useState(() => probeCached(src));
  const [shownAt] = useState(() => performance.now());
  // One read from storage appears at once too, after the app was closed for instance: its change to visible skips
  // the transitions (the caller's included), which come back a frame later for hovers.
  const [instant, setInstant] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!instant) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)));
    return () => cancelAnimationFrame(frame);
  }, [instant]);
  if (!src || failed) return <div className={clsx('bg-raised', className)} aria-hidden />;
  return (
    <img
      {...rest}
      src={src}
      alt={alt}
      crossOrigin={CROSS_ORIGIN}
      decoding="async"
      onLoad={() => {
        if (!loaded && performance.now() - shownAt < QUICK_MS) setInstant(true);
        setLoaded(true);
      }}
      onError={(e) => {
        if (!retryWithoutCors(e.currentTarget)) setFailed(true);
      }}
      style={instant ? { ...style, transition: 'none' } : style}
      className={clsx('bg-raised transition-opacity duration-500', loaded ? 'opacity-100' : 'opacity-0', className)}
    />
  );
}

/**
 * A square plate, since Avatar already clips it round and a circle inside the clip leaves a halo. One tone and
 * four friendly shapes for everyone; the name still picks the hue, the shape among those four and the rest.
 */
const BLOBATAR_OPTIONS: BlobatarOptions = {
  background: 'square',
  traits: { shape: [0.11, 0.35, 0.54, 0.933], tone: 0.71 },
};

export function Avatar({ name, src, className }: { name: string; src: string | null; className?: string }) {
  // The address that failed: a new photo gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className={clsx('relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full', className)}>
      {src && src !== failedSrc ? (
        <img src={src} alt="" className="size-full object-cover" onError={() => setFailedSrc(src)} />
      ) : (
        // No photo: a blobatar seeded by the name, the same creature on every device.
        <img src={blobatarUri(name, BLOBATAR_OPTIONS)} alt="" aria-hidden className="size-full" />
      )}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-fg">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-faint">{hint}</span>}
    </label>
  );
}

/** A field for an address: the keyboard with "/" and ".", typed as is, with no capital or correction. */
export const urlField = {
  inputMode: 'url',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  autoComplete: 'off',
} as const;

/** A field for a key, a name or a search: typed as is, with no capital or correction. */
export const plainField = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const;

/**
 * Return in a form's field goes on to the next field, as the keyboard's Next key (`enterKeyHint="next"`) says it will.
 * A field without it submits the form, so the last one's key says Go.
 */
export function nextFieldOnEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  const fields = [...(e.currentTarget.form?.elements ?? [])].filter(
    (el): el is HTMLInputElement =>
      el instanceof HTMLInputElement && !el.disabled && !['hidden', 'radio', 'checkbox'].includes(el.type),
  );
  const next = fields[fields.indexOf(e.currentTarget) + 1];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

/** 16px text: iOS zooms the page in on a field with smaller text. */
export const inputClass =
  'h-11 w-full rounded-xl bg-ink px-3.5 text-base text-fg ring-1 ring-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-accent';

/** A search box for titles. Search on the keyboard puts it away, so the results show. */
export function SearchField({
  value,
  onChange,
  onSearch,
  label,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Called on the keyboard's Search key, before the keyboard goes. */
  onSearch?: () => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch?.();
    input.current?.blur();
  };
  return (
    <form role="search" onSubmit={submit} className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-faint" aria-hidden />
      {/* 16px text, or iOS zooms in on focus. */}
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        enterKeyHint="search"
        autoComplete="off"
        // Titles are names: no correcting them into other words.
        {...plainField}
        className="h-12 w-full rounded-xl bg-surface pr-3.5 pl-11 text-base text-fg ring-1 ring-line placeholder:text-faint focus:ring-2 focus:ring-accent focus:outline-none"
      />
    </form>
  );
}

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={clsx(
        // Selectable, so an error can be copied into a search or an issue.
        'selectable rounded-xl px-3.5 py-2.5 text-sm',
        tone === 'error' ? 'bg-red-500/10 text-red-300 ring-1 ring-red-500/25' : 'bg-accent/10 text-indigo-200 ring-1 ring-accent/25',
      )}
    >
      {children}
    </p>
  );
}

/**
 * Safari (on iPhones too) draws `<input type="checkbox" switch>` as the system's own switch, which ticks under the
 * finger on an iPhone. Other browsers would show a checkbox, so they get the switch drawn here.
 */
const nativeSwitch = 'switch' in HTMLInputElement.prototype;

export function Toggle({
  checked,
  onChange,
  label,
  describedBy,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  /** The id of what says what it does, for screen readers. */
  describedBy?: string;
}) {
  if (nativeSwitch) {
    return (
      // The label is the tap area, 64×44 around the switch whatever size the browser draws it; its negative margins
      // keep the row laid out as with the drawn switch.
      <label className="-mx-2 -my-2 grid min-h-11 min-w-16 shrink-0 place-items-center">
        <input
          type="checkbox"
          // React doesn't know the attribute yet.
          ref={(el) => el?.setAttribute('switch', '')}
          role="switch"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-label={label}
          aria-describedby={describedBy}
          className="relative accent-accent"
        />
      </label>
    );
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={() => onChange(!checked)}
      className={clsx(
        // The ::before box makes the tap area 64×44 without changing how the switch looks.
        "relative h-7 w-12 shrink-0 rounded-full transition before:absolute before:-inset-2 before:content-['']",
        // Off, the track keeps a visible edge (3:1), or the knob alone doesn't show which side it's on.
        checked ? 'bg-accent-gradient' : 'bg-raised ring-1 ring-white/35',
      )}
    >
      <span
        className={clsx('absolute top-1 size-5 rounded-full bg-white shadow transition-all', checked ? 'left-6' : 'left-1')}
      />
    </button>
  );
}
