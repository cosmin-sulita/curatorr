import { afterEach, describe, expect, it } from 'vitest';
import { requestJson, UpstreamError } from './http.ts';
import { RadarrClient } from './integrations/radarr.ts';
import { fakeServer } from './testing.ts';

describe('what a failed request says', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });
  const answering = async (handler: Parameters<typeof fakeServer>[0]) => {
    const { base, close } = await fakeServer(handler);
    closers.push(close);
    return base;
  };
  const failure = (url: string, timeoutMs = 2_000) =>
    requestJson('Radarr', url, { timeoutMs }).then(
      () => 'no failure',
      (err) => (err instanceof UpstreamError ? err.message : `not an UpstreamError: ${err}`),
    );

  it('says so when a web page answers instead of the app, as behind a proxy that asks to sign in', async () => {
    const base = await answering((_, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>Sign in</title>');
    });
    expect(await failure(`${base}/api/v3/movie`)).toBe(
      `Radarr: ${base} answered, but not as Radarr. Check the address, and whether something in front of it asks to sign in`,
    );
  });

  it("says so when it answers with something else than a list of movies", async () => {
    const base = await answering((_, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
    });
    await expect(new RadarrClient(base, 'key').movies()).rejects.toThrow('answered, but not as Radarr');
  });

  it('explains localhost, which is the container itself in Docker', async () => {
    const { base, close } = await fakeServer(() => {});
    await close();
    const { port } = new URL(base);
    expect(await failure(`http://localhost:${port}/api`)).toBe(
      `Radarr: could not reach http://localhost:${port}: nothing answers at that address (ECONNREFUSED). ` +
        `In Docker, localhost is Curatorr's own container: use the computer's address, like http://192.168.1.10:${port}`,
    );
  });

  it('puts an unknown name and a slow answer in plain words', async () => {
    expect(await failure('http://radarr.invalid:7878/api')).toMatch(
      /^Radarr: could not reach http:\/\/radarr\.invalid:7878: there's no such name on this network \((ENOTFOUND|EAI_AGAIN)\)$/,
    );
    const silent = await answering(() => {});
    expect(await failure(silent, 100)).toContain(`could not reach ${silent}: it didn't answer in time`);
    // Cut off halfway through the answer, too.
    const slow = await answering((_, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('[');
    });
    expect(await failure(slow, 100)).toContain(`could not reach ${slow}: it didn't answer in time`);
  });
});
