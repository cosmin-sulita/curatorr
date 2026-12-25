import { APP_HEADER } from '@curatorr/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage } from './api';

describe('api', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Answers every request with this, and keeps the requests. */
  function answerWith(body: string, init: ResponseInit = {}) {
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => new Response(body, init));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const failure = (path = '/api/status') => api(path).then(() => null, (err: unknown) => err);

  it("refuses a web page where Curatorr's answer should be, instead of showing an empty app", async () => {
    answerWith('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'content-type': 'text/html' } });
    const err = await failure();
    expect(err).toBeInstanceOf(ApiError);
    expect(errorMessage(err)).toBe("Something else answered in Curatorr's place, like a proxy's sign-in page.");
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
