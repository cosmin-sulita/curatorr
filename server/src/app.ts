import { existsSync } from 'node:fs';
import path from 'node:path';
import { APP_HEADER } from '@curatorr/shared';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyRequest } from 'fastify';
import { scheduleBackups } from './backups.ts';
import { compressAnswers } from './compress.ts';
import { config } from './config.ts';
import type { AppContext } from './context.ts';
import { openDb } from './db.ts';
import { seedDemo } from './demo.ts';
import { HttpError, UpstreamError } from './http.ts';
import { decidingRoutes } from './routes/deciding.ts';
import { imageRoutes } from './routes/images.ts';
import { jellyfinRoutes } from './routes/jellyfin.ts';
import { pickRoutes } from './routes/picks.ts';
import { profileRoutes } from './routes/profiles.ts';
import { radarrRoutes } from './routes/radarr.ts';
import { settingsRoutes } from './routes/settings.ts';
import { setupRoutes } from './routes/setup.ts';
import { statusRoutes } from './routes/status.ts';
import { LibrarySync } from './services/library.ts';
import { pruneFeedback } from './services/marks.ts';
import { scheduleTogether } from './services/together.ts';
import { scheduleUpdateChecks } from './services/updates.ts';
import { Store } from './store.ts';

/**
 * The app's pages run only its own scripts, and load only from Curatorr, except pictures (TMDB's, Plex's avatars).
 * There's no frame-ancestors: dashboards like Organizr show the app in a frame.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // The launch screen's markup and motion's animations set styles inline.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

/**
 * Whether another site's page sent this, going by what browsers say of it. Over plain http they leave Sec-Fetch-Site
 * out, and the page's own address has to do: it's Curatorr's, unless a proxy asks for Curatorr by another name. The
 * app's header tells those apart. Radarr's webhook and curl say nothing, and pass.
 */
function fromAnotherSite(req: FastifyRequest): boolean {
  const { origin, host, 'sec-fetch-site': site } = req.headers;
  if (site) return site === 'cross-site' || site === 'same-site';
  if (!origin || req.headers[APP_HEADER]) return false;
  if (!URL.canParse(origin)) return true;
  const page = new URL(origin);
  // Read as the page's own address is, which leaves out a default port.
  return ![host, req.host].some((h) => h && URL.parse(`${page.protocol}//${h}`)?.host === page.host);
}

export async function buildApp(
  opts: {
    configDir?: string;
    demo?: boolean;
    logger?: boolean;
    /** Told of each route as it's added: the access test checks every one is classified. */
    onRoute?: (method: string, url: string) => void;
    /**
     * Start the background timers: library syncs, settling movies watched together and backups (not in demo mode),
     * and the update check. Closing the app stops them. Tests leave them off.
     */
    schedule?: boolean;
  } = {},
) {
  const demo = opts.demo ?? config.demo;
  const configDir = opts.configDir ?? config.configDir;

  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel },
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: true,
  });
  const db = openDb(configDir, demo ? 'curatorr-demo.db' : 'curatorr.db', { backups: !demo, log: app.log });
  const store = new Store(db, demo);
  pruneFeedback(store);
  if (demo) seedDemo(store);

  const { onRoute } = opts;
  if (onRoute) {
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) onRoute(method, route.url);
    });
  }
  // JSON bodies only. Any web page can post a form as text/plain, and one on a sibling subdomain would
  // send Curatorr's cookies with it.
  app.removeContentTypeParser('text/plain');
  const library = new LibrarySync(store, app.log);
  library.retag();
  const ctx: AppContext = { store, library };

  await app.register(cookie, { secret: store.get('cookieSecret') });
  // Every response is what it says it is, and links out don't carry Curatorr's address. Framing stays
  // allowed: dashboards like Organizr show the app in a frame.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'same-origin');
  });
  // Another site's page mustn't change anything here with the browser's cookies, and one on a sibling subdomain
  // or another port of the same machine gets them sent along. Reading stays open to anyone, since no other site can
  // read the answers.
  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (fromAnotherSite(req)) throw new HttpError(403, 'Requests from other sites are refused');
  });
  // The picking answers go compressed to browsers that accept it; nothing holding a secret does (compress.ts).
  compressAnswers(app);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message, ...err.details });
    }
    if (err instanceof UpstreamError) {
      req.log.warn({ err: err.message }, 'upstream error');
      return reply.code(502).send({ error: err.message });
    }
    const e = err as { validation?: unknown; statusCode?: number; message?: string };
    if (e.validation || (e.statusCode && e.statusCode < 500)) {
      return reply.code(e.statusCode ?? 400).send({ error: e.message });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'Something went wrong' });
  });

  const routeModules = [
    statusRoutes,
    setupRoutes,
    jellyfinRoutes,
    profileRoutes,
    pickRoutes,
    decidingRoutes,
    settingsRoutes,
    radarrRoutes,
    imageRoutes,
  ];
  for (const routes of routeModules) {
    await routes(app, ctx);
  }

  if (existsSync(path.join(config.webDist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      // The build puts .br and .gz copies beside the text files; browsers that accept one get it.
      preCompressed: true,
      setHeaders(reply, filePath) {
        // Named as asked for, not as the compressed copy sent.
        const name = path.basename(filePath).replace(/\.(br|gz)$/, '');
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          reply.header('cache-control', 'public, max-age=31536000, immutable');
        } else if (name === 'index.html' || name === 'sw.js' || name.endsWith('.webmanifest')) {
          reply.header('cache-control', 'no-cache');
        }
        if (name === 'index.html') reply.header('content-security-policy', CONTENT_SECURITY_POLICY);
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply
        .header('cache-control', 'no-cache')
        .header('content-security-policy', CONTENT_SECURITY_POLICY)
        .sendFile('index.html');
    });
  } else {
    app.log.warn(`web build not found at ${config.webDist}; serving the API only`);
  }

  const stops: (() => void)[] = [() => library.stop()];
  if (opts.schedule) {
    if (!demo) {
      library.schedule();
      stops.push(scheduleTogether(store, app.log), scheduleBackups(store, configDir, app.log));
    }
    // Needs nothing but GitHub, so the demo looks too.
    stops.push(scheduleUpdateChecks(store, app.log));
  }

  app.addHook('onClose', async () => {
    for (const stop of stops) stop();
    db.close();
  });

  return { app, ctx };
}
