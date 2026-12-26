import { APP_HEADER, type WizardOption } from '@curatorr/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage, firstPictures, ProxySignInError } from './api';

describe('api', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Answers every request with this, and keeps the requests. */
  function answerWith(body: string, init: ResponseInit = {}) {
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => new Response(body, init));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const failure = (path = '/api/status') => api(path).then(() => null, (err: unknown) => err);

  it("tells a proxy's sign-in from an answer of Curatorr's, instead of showing an empty app", async () => {
    // Its page in place of the answer, or a bare refusal...
    answerWith('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'content-type': 'text/html' } });
    const err = await failure();
    expect(err).toBeInstanceOf(ProxySignInError);
    expect(errorMessage(err)).toBe('Something in front of Curatorr, like a proxy, wants you to sign in first.');
    answerWith('401 Unauthorized', { status: 401 });
    expect(await failure()).toBeInstanceOf(ProxySignInError);

    // ...or a redirect to its own address, which a fetch that followed it would report as "can't be reached".
    const redirected = { type: 'opaqueredirect', status: 0, ok: false, json: () => Promise.reject(new SyntaxError()) };
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => redirected);
    vi.stubGlobal('fetch', fetch);
    expect(await failure()).toBeInstanceOf(ProxySignInError);
    expect(fetch.mock.calls[0]![1].redirect).toBe('manual');
  });

  it("takes Curatorr's own refusals for what they are", async () => {
    answerWith(JSON.stringify({ error: 'PIN required', needPin: true }), { status: 403 });
    const err = await failure('/api/profiles');
    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(ProxySignInError);
  });

  it('says something when an error comes without words of its own', async () => {
    // A proxy in front of a container that's starting; HTTP/2 has no reason phrase either.
    answerWith('<h1>Bad gateway</h1>', { status: 502 });
    expect(errorMessage(await failure())).toBe("Curatorr isn't answering right now (error 502).");
    answerWith(JSON.stringify({ error: 'Profile not found' }), { status: 404 });
    expect(errorMessage(await failure())).toBe('Profile not found');
  });

  it("marks changes as the app's own", async () => {
    const fetch = answerWith('{}');
    await api('/api/profiles/logout', { method: 'POST' });
    await api('/api/status');
    expect(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get(APP_HEADER))).toEqual(['1', null]);
  });
});

it("loads the first question's pictures ahead at the sizes it shows, the one it asks about first", () => {
  const tmdb = (path: string) => `https://image.tmdb.org/t/p/${path}`;
  const option = (id: string) => ({ id, images: [tmdb(`w1280/${id}.jpg`)] }) as WizardOption;
  const heat = { id: 1, title: 'Heat', year: 1995, posterUrl: tmdb('w500/heat.jpg') };
  const question = { step: 'genre' as const, total: 40, skip: false, options: [option('drama')], shelves: [option('new')] };
  expect(firstPictures({ ...question, howWasIt: [{ profileId: 1, movie: heat, daysAgo: 1 }] })).toEqual([
    tmdb('w185/heat.jpg'),
    tmdb('w780/new.jpg'),
    tmdb('w780/drama.jpg'),
  ]);
  expect(firstPictures(question)).toEqual([tmdb('w780/new.jpg'), tmdb('w780/drama.jpg')]);
});
