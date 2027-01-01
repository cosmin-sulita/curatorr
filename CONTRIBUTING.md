# Contributing to Curatorr

Questions, bug reports, ideas and pull requests are welcome. For anything bigger than a small fix, please open an issue first, so we can agree on the approach before you spend time on it. Security problems are the exception: report them privately, as [SECURITY.md](SECURITY.md) explains.

## Development setup

You need Node 26, the version Docker and CI run. Docker isn't needed for development.

```sh
npm install
npm run dev:demo   # API on :7979 with a demo library, UI on http://localhost:5173
npm run dev        # the same against your real Radarr and Plex or Jellyfin; setup runs on first start
```

npm skips dependencies' install scripts unless `allowScripts` in `package.json` allows them. esbuild's is denied on purpose, since esbuild works without it. If a new dependency needs its script, review it and run `npm install-scripts approve <package>`.

npm also waits a week before it picks a new version (`min-release-age` in `.npmrc`), since a hijacked package is usually caught by then. What the lockfile has installs either way. For a security fix that can't wait, run `npm update <package> --min-release-age=0`.

The demo library has about 95 movies and three profiles (Alex, Sam and Kids). In demo mode everyone counts as the admin and no profile has a PIN. `npm run dev` keeps its database in `config/`, which git ignores.

```sh
npm test           # vitest, for shared/, server/ and web's lib/ (not its screens)
npm run typecheck  # tsc on shared, server, web, web's config files and the tests
npm run build      # web/dist, then server/dist
npm run icons      # regenerates the committed icons and iPhone startup images from the SVGs in web/public
```

The repo is an npm workspace:

- `shared/`: types, the theme and mood vocabulary, tagging and ranking. Pure functions, unit tested, used by both sides.
- `server/`: the Fastify API, the Radarr, Plex, Jellyfin and Seerr clients, SQLite storage and the library sync.
- `web/`: the React + Vite + Tailwind PWA.

Node runs the server's TypeScript as it is, leaving the types out, with no build step in development. So in `server/` and `shared/`:

- relative imports name the `.ts` file (`./clock.ts`);
- syntax that isn't only types is out: enums, namespaces and `private` or `readonly` constructor parameters. The typecheck refuses it;
- phones run `shared/` too, so built-ins newer than ES2023 (`Set.prototype.union`, say) can only go in `server/`.

[CLAUDE.md](CLAUDE.md) covers the workflow, the feedback model and the releases in more detail. [shared/CLAUDE.md](shared/CLAUDE.md), [server/CLAUDE.md](server/CLAUDE.md) and [web/CLAUDE.md](web/CLAUDE.md) map the code of each part and record the reasons behind its less obvious decisions. They're written for AI coding agents, but they work for people too.

## Before you open a pull request

- `npm run typecheck`, `npm test` and `npm run build` pass. CI runs all three for every pull request, builds and starts the Docker image too, and uses the app in it with a browser. It also runs the tests in New Zealand's time zone: `TZ=Pacific/Auckland npm test`.
- New behaviour in `shared/` or `server/` comes with tests. When you fix a mis-tagged movie, add it to `shared/src/tagger.fixtures.ts`.
- Database changes go in a new migration at the end of the list in `server/src/db.ts`. Never edit an old one.
- UI changes work on a phone (390×844) and on a desktop (1440×900), and touch targets stay at least 44pt. The demo library is the quickest way to check. CI's browser check runs against a built demo (`CURATORR_DEMO=1 CONFIG_DIR=<a temporary folder> node server/dist/index.js`) with `node .github/scripts/browser-check.mjs http://localhost:7979`. It takes the Chrome you have installed, or Edge with `BROWSER=msedge`.
- There's no linter or formatter, so match the surrounding code: 2-space indent, single quotes, lines up to about 120 characters, and sparse comments that explain why.
- If you change how picks are scored, update "How picks work" in the README as well, since it quotes the numbers.

## Using AI

Curatorr is built with AI coding agents, and the CLAUDE.md files are there for them. Pull requests made with AI help are welcome too, if you say so in the pull request, understand every change well enough to explain it, and have tried it in the running app. One that nobody has read or tested gets closed.

## Branches and commits

- Branch from `develop` and open pull requests against it. `main` only moves when a release is made.
- Commit subjects are [Conventional Commits](https://www.conventionalcommits.org/) with a scope naming the area: `type(scope): summary`, e.g. `fix(picks): keep the desktop buttons together`. Add a short body saying why.
- `feat`, `fix` and `perf` subjects are shown to people in the app's What's new, so write them as plain sentences about what changed for them. `chore`, `ci`, `docs`, `refactor` and `test` only appear in the changelog.

## Tuning tags and ranking against a real library

The demo library's keywords are tidy, and real TMDB keywords aren't. To tune the vocabulary or the ranking against your own library, copy `curatorr.db` (with its `-wal` and `-shm` files) from Curatorr's config folder into `config/`. The database holds your Plex or Jellyfin tokens, so never commit or share it. Both reports only read it.

- `npm run tags` shows how the theme and mood vocabulary fits: coverage, untagged movies, keywords nothing matches, and terms found inside longer keywords (idiom candidates), compared with the tags the server last stored. `-- --movie <title>` explains one movie's tags, and `-- --tag <id>` lists what a theme or mood gains and loses.
- `npm run eval` replays the library's watch history through the working copy's ranking. Each watch is ranked with the library and history as they were that evening, for the questions the wizard offered then, separately for movies that had just arrived and for the backlog. It also simulates evenings of ignored picks, to show how quickly the first pick rotates. It never reads the settings table.

Measure a ranking change rather than tuning it by feel: save a run with `npm run eval -- --save run.json` before the change, then compare with `npm run eval -- --compare run.json` after it.

To find where the ranking falls short, `npm run eval -- --parts` shows what each part of the score does: its spread, how well it alone picks out what was watched, and how often it decides the first pick. `npm run eval -- --weights taste=0 --compare run.json` measures a change of weight without touching the code, and `npm run eval -- --watch <title>` replays the evenings a movie was watched, with every part of its questions' top 12. `npm run eval -- --like <title>` explains a movie's "Something like…" list: what each pick shares with it. The comments at the top of `server/src/scripts/tags.ts` and `eval.ts` list every option. These reports show your profiles' names and what they watched: keep both out of commits and issues.

## Releases

For maintainers:

1. On `develop`, add a section at the top of [CHANGELOG.md](CHANGELOG.md): a `## x.y.z (YYYY-MM-DD)` heading, then one bullet per commit since the last release, newest first, in the form `- fix(picks): keep the desktop buttons together ([8f2ad71](https://github.com/cosmin-sulita/curatorr/commit/8f2ad71))`. `git log vPREV..HEAD --format='%h %s'` lists them. A paragraph under the heading is shown as the release's intro in What's new.
2. Move the version examples to the new version: the pinned image tags in the [README](README.md) and the version field's `placeholder` in [bug_report.yml](.github/ISSUE_TEMPLATE/bug_report.yml). Commit all of it as `Release x.y.z`.
3. Fast-forward `main` to `develop` and push both.

The heading is the app's version, and CI does the rest. It pushes the image to `ghcr.io/cosmin-sulita/curatorr` as `x.y.z`, starts that image and uses the app in it, then tags `vx.y.z`, publishes the section as a GitHub Release and points `x.y` and `latest` at the image. If one of these fails, `latest` stays on the last release: re-run the failed jobs, or push a fix the same way. CI checks the heading on `develop` already: it must be the first `## ` heading, with notes under it, and newer than the last release, and the version examples must match it. Bump the minor version when there's a new feature, and the patch version for fixes only.
