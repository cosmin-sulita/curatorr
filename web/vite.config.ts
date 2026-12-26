import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const THIRTY_DAYS = 60 * 60 * 24 * 30;
const LICENSES = 'licenses.md';
/** The background, as the theme has it (`--color-ink`), for the manifest and the page before its styles load. */
const INK = /--color-ink:\s*(#[0-9a-f]{6});/i.exec(readFileSync(new URL('src/styles.css', import.meta.url), 'utf8'))?.[1];
if (!INK) throw new Error('No --color-ink in src/styles.css');

/** Puts the theme's background into index.html, where it stands as __INK__. */
function ink(): Plugin {
  return { name: 'curatorr:ink', transformIndexHtml: (html) => html.replaceAll('__INK__', INK!) };
}

/**
 * build.license only covers what the JavaScript imports. The Archivo font comes in through CSS, and the
 * service worker bundles Workbox, so their notices go in the same file.
 */
function moreLicenses(): Plugin {
  const require = createRequire(import.meta.url);
  const entry = (title: string, pkg: string) => {
    const { version, license } = require(`${pkg}/package.json`) as { version: string; license: string };
    const text = readFileSync(require.resolve(`${pkg}/LICENSE`), 'utf8').trim();
    return `## ${title} - ${version} (${license})\n\n${text}\n`;
  };
  return {
    name: 'curatorr:more-licenses',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const file = bundle[LICENSES];
        if (file?.type !== 'asset') return this.error(`${LICENSES} wasn't generated`);
        file.source = [
          String(file.source).trimEnd(),
          entry('@fontsource-variable/archivo', '@fontsource-variable/archivo'),
          // Every workbox-* module carries this same notice.
          entry('workbox-core and the other Workbox modules in the service worker', 'workbox-core'),
        ].join('\n\n');
      },
    },
  };
}

/**
 * Brotli and gzip copies of the text files, beside them in dist, for the server to send to browsers that accept them.
 * Browsers only offer brotli over HTTPS, so gzip covers the plain-HTTP address on the home network.
 */
function precompress(): Plugin {
  return {
    name: 'curatorr:precompress',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        for (const file of Object.values(bundle)) {
          if (!/\.(js|css|html|svg|md)$/.test(file.fileName)) continue;
          const content = file.type === 'chunk' ? file.code : file.source;
          const source = typeof content === 'string' ? Buffer.from(content) : Buffer.from(content);
          // Too small to gain from it.
          if (source.length < 1024) continue;
          const br = brotliCompressSync(source, { params: { [zlib.BROTLI_PARAM_QUALITY]: zlib.BROTLI_MAX_QUALITY } });
          this.emitFile({ type: 'asset', fileName: `${file.fileName}.br`, source: br });
          this.emitFile({ type: 'asset', fileName: `${file.fileName}.gz`, source: gzipSync(source, { level: 9 }) });
        }
      },
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    moreLicenses(),
    precompress(),
    ink(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'logo.svg'],
      manifest: {
        name: 'Curatorr',
        short_name: 'Curatorr',
        description: "Pick tonight's movie from your own library.",
        theme_color: INK,
        background_color: INK,
        display: 'standalone',
        start_url: '/',
        scope: '/',
        categories: ['entertainment'],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        // Only the app's own screens (screenFor in App.tsx) open from the phone. A proxy's sign-in comes back through an
        // address of its own on this host (/oauth2/callback, /outpost.goauthentik.io/…, /cdn-cgi/access/…), which has
        // to reach it.
        navigateFallbackAllowlist: [/^\/((ask|settings|year)(\/[^?]*)?|pick|like|decide|profiles)?(\?|$)/],
        // Archivo's Latin subset is the one the app shows. The others load from the server when a title needs them.
        globPatterns: ['**/*.{js,css,html,svg,png,ico}', '**/archivo-latin-wdth-*.woff2'],
        // iOS fetches the startup images itself, when the app is added to the home screen.
        globIgnores: ['**/node_modules/**/*', 'splash/**'],
        runtimeCaching: [
          {
            // Loaded with CORS (CROSS_ORIGIN in components/ui.tsx), so each is kept at its real size. A movie
            // can come in up to five sizes (PICTURE in components/ui.tsx, plus the pick's poster and backdrop):
            // every one of a 750-movie library's would be about 270 MB, though small sizes for many movies and
            // big ones for picks is what fills it. The name changed with CORS, since a CORS request can't use
            // the opaque copies the old store held (main.tsx deletes it).
            urlPattern: /^https:\/\/image\.tmdb\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tmdb-pictures',
              expiration: { maxEntries: 4000, maxAgeSeconds: THIRTY_DAYS },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /^https:\/\/plex\.tv\/users\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'avatars', cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/image/') || url.pathname.startsWith('/api/demo/art/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'library-images',
              expiration: { maxEntries: 600, maxAgeSeconds: THIRTY_DAYS },
            },
          },
          { urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkOnly' },
        ],
      },
    }),
  ],
  server: {
    proxy: { '/api': 'http://localhost:7979' },
  },
  build: {
    target: 'es2022',
    // The minified bundle drops the libraries' licence comments, so their notices ship in a file of their own.
    license: { fileName: LICENSES },
  },
});
