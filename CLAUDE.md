# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Curatorr is a self-hosted PWA that answers "what should we watch tonight?" from a Radarr library, with Plex Home or Jellyfin profiles. A household opens it from a phone home screen, picks a profile, answers up to four questions (genre → theme → mood → time) and gets a matching movie ranked by rating, new arrivals and the profile's taste, with alternatives queued. README.md covers the features, install, env vars and how scoring works; CONTRIBUTING.md is the same workflow as below, written for people.

## Commands

Requires Node 26, which Docker and CI run too. `engines`, `@types/node`, esbuild's `node26` target, CI, the Dockerfile and the docs move to a new major together. The server is typechecked against ES2025, `shared/` and `web/` against ES2023, since phones run them: a newer built-in, like `Set.prototype.union`, can only go in `server/`.

Node runs the server's TypeScript as it is, by leaving the types out, with no loader or build step in dev. So relative imports in `server/` and `shared/` name the `.ts` file, and syntax that isn't only types is out (enums, namespaces, `private readonly` constructor parameters): the typecheck refuses it (`erasableSyntaxOnly`).

```sh
npm install
npm run dev:demo     # API on :7979 with a seeded demo library + Vite UI on :5173 (proxies /api)
npm run dev          # same against real Radarr and Plex or Jellyfin; first start runs setup
npm test             # vitest: shared/, server/, and the modules in web/src/lib/ that load without a browser
npx vitest run shared/src/scoring.test.ts -t "penalises movies skipped"   # one file / one test
npm run typecheck    # tsc on shared, server, web and web's Node config files in turn, then on the tests (tsconfig.test.json)
npm run build        # web/dist (Vite + PWA) then server/dist (esbuild bundle)
npm run tags         # tagging report on config/curatorr.db; -- --movie <title> explains one, -- --tag <id> lists a tag
npm run eval         # ranking report on config/curatorr.db; -- --save <file> then -- --compare <file> measures a change
                     # -- --like <title> explains one "Something like…" list
                     # -- --parts shows what each part of the score does; -- --weights taste=0 reweighs parts (0 drops one)
                     # -- --watch <title> replays the evenings a movie was watched, with each part of the top 12
npm run plex-history # how far back Plex's own play history goes, and what it would add to the year in review; needs to reach Plex
                     # -- --url <address> when the one Curatorr has only works from its container
npm run icons        # regenerates the committed PWA icons from web/public/logo.svg and app-icon.svg, and the iPhone startup images
```

- **Built app:** run `CURATORR_DEMO=1 CONFIG_DIR=<tmp dir> PORT=7979 node server/dist/index.js`. The server serves `web/dist` and falls back to `index.html` for SPA routes.
- **Demo mode:** seeds `curatorr-demo.db` with about 95 movies and three profiles: Alex (owner, has started Back to the Future), Sam, and Kids (older_kid). A few files arrive days before each start (Alex's two requests reached Radarr a month earlier), and seeded watches are a week apart, with a few from a year or more ago for Watch again. Alex and Sam each saved a few movies with Watchlist, Parasite both of them. Alex's diary has this year and the last, mostly movies since deleted (`GONE` in `demo.ts`), some watched with Sam or Kids, so there's a year in review. In demo mode everyone counts as admin and no profile has a PIN.
- **Install scripts:** npm skips dependencies' install scripts unless `allowScripts` in the root `package.json` allows them. esbuild's is denied on purpose (it works without it). Approve a new one only after reviewing it, with `npm install-scripts approve <pkg>`.
- **Not configured:** there's no linter (the typecheck refuses unused imports and variables), no formatter, and no tests of web's screens beyond CI's browser check (only of the modules in `web/src/lib` that load without a browser: `api`, `criteria`, `deciding`, `format`, `marks`, `menuLayout`, `pictures`, `settings`, `url`, `why`, `year`, which must stay free of side effects at import). Match the surrounding style: 2-space indent, single quotes, lines up to about 120 characters, and sparse, explanatory comments.
- **CI** (`.github/workflows/ci.yml`) runs on pushes to `main` and `develop` and on pull requests:
  - `test (26)`: the typecheck, the tests (also in New Zealand's time zone) and the build;
  - `version`: the changelog check, and on `main` the release (see below);
  - `image-check`: everywhere but `main`, a build of the Docker image for both platforms, without pushing it. Then it starts the amd64 image in demo mode (`.github/scripts/start-image.sh`), which must become healthy, run as PUID:PGID, keep the database at mode 600 and exit with 0 on SIGTERM, and uses the app in Chrome while it runs (`browser-check.mjs`: a profile, "How was it?", the questions, a pick, Not tonight, Undo, Something like this, "What's wrong with these?", Back, "Which have you seen?", the year in review, deciding with a second phone, offline and back, with no console or Content-Security-Policy errors). A release tries the image it pushed the same way, on arm64 too but without the browser there, before `latest` moves to it.
  - The branch rules on GitHub ask for these three jobs by name. Rename one there at the same time, or every pull request waits for a check that never comes.
  - Actions are pinned to commit SHAs, with the release in a comment. Change both together.
- **Dependency updates:** Dependabot (`.github/dependabot.yml`) opens grouped pull requests against `develop`: monthly for npm and the Actions, weekly for the Dockerfile's base images, which are pinned by full version and digest (a moving tag like `26-alpine` never got past the wait). New versions wait a week first, security fixes don't. No entry names a `target-branch`, which would keep its settings from the security fixes. `node-security.yml` fails every Monday that Node has a security release the Dockerfile lacks (`node .github/scripts/node-security.mjs` checks it by hand), or that a package the image ships has a known vulnerability (`npm audit --omit=dev --audit-level=moderate`). It checks `develop`, and `main` for the latest release (the `released` job): when only that one fails, the fix is waiting for a release. When another package holds the fix back, `overrides` in the root `package.json` brings it in: raise it and run `npm update <pkg>`, since `npm install` keeps what the lockfile has. A new Node major is adopted by hand.
  - **By hand:** npm waits the same week (`min-release-age` in `.npmrc`). For an urgent fix, `npm update <pkg> --min-release-age=0` gets past it. Dependabot's security fixes pass that flag by themselves, and its other updates wait for the longer of the two, so change both together.

## Architecture

An npm workspace in three parts. `@curatorr/shared` is consumed as TypeScript source (no build step). Each part has a CLAUDE.md of its own, which Claude Code only loads once it reads or edits a file there, so read it before planning work on that part:

- **`shared/`** ([shared/CLAUDE.md](shared/CLAUDE.md)): pure, unit-tested logic used by both sides: the vocabulary, tagging, scoring and ranking, taste, "Something like…" and sagas.
- **`server/`** ([server/CLAUDE.md](server/CLAUDE.md)): Fastify 5 and SQLite: the routes and who may call them, migrations and backups, the library sync, what goes into a pick (`picking`), Plex, Jellyfin and Seerr, and sessions, PINs and groups.
- **`web/`** ([web/CLAUDE.md](web/CLAUDE.md)): the React 19 PWA: navigation, loading ahead, launch and offline, the UI conventions and what was decided with the maintainer, and how to check UI changes and retake the README's screenshots.

Guidance that only matters to one part goes in that part's file. This one is for what holds across them.

## Reports on a real library

`server/src/scripts/tags.ts` (`npm run tags`) and `server/src/scripts/eval.ts` (`npm run eval`) are read-only reports on a copy of a real database in `config/`. It holds Plex or Jellyfin tokens: never commit or upload it.

- Real TMDB keywords are much messier than the demo library's, so tune the vocabulary against `npm run tags` (coverage, unmatched keywords, idiom candidates), not the demo.
- `npm run eval` replays each watch with that evening's library, history and wizard questions (`evalReplay.ts` beside it: nothing from after the choice, so not that evening's own passes, nor the arrival of a file newer than the watch), and reports MRR and hit@k for new arrivals and the backlog, plus a staleness simulation. What the watches can't tell, whether the picks suit the answers, is under "Tonight": how often the first pick clearly fits the theme and mood asked for, where a movie does. It never reads `settings`. Measure ranking changes with `--save` and `--compare` rather than by feel.
- `--parts` reports what each part of the score (`RankedMovie.parts`) does: its spread among the matches, how well it alone picks out the watched movie, and how often it decides the first pick. `--weights part=x` ranks with parts reweighed, so with `--compare` it measures an ablation without touching the code. `--watch <title>` prints the evenings a movie was watched, with every part of its questions' top 12.
- `npm run plex-history` (`plexHistory.ts`, with the pure part in `plexHistoryDiary.ts`) is the only one that goes online: it reads the owner's token from `settings` and asks their Plex server for every play (`PlexServerClient.history`), to decide whether the year in review should import them. The token only goes to an address that answered as the same server (`identity()`), and nothing is changed there. A movie that has left Plex only has its title and release date in that history, no ids.
- The reports print the household's profile names and what they watched. Keep both out of commits, code and issues; label profiles A, B, C… with their watch counts instead.
- "Something like…" has no watches to replay, so `npm run eval` checks its lists from every movie a profile watched: picks sharing a genre or a theme, and movies crowding the top 3. `--like <title>` explains one list: what each pick shares with the movie, and how much of their likeness each shared keyword, theme, mood or genre makes up.

## Feedback model

The feedback kinds are `shown`, `skipped`, `seen`, `never`, `accepted` and `later`, and what "How was it?" gets back: `loved`, `fine`, `disliked` and `dismissed`.
- **Names:** `later` is the internal name for the UI's **Watchlist** button, `disliked` for **Not for me** and `dismissed` for ✕. Don't rename the kinds, the DB or the API.
- **Limits:** nobody marks, lists or answers about a movie their limits keep from them (`limitsFor` in `recommend.ts`, checked per person in `routes/picks.ts`): `POST /api/feedback` and `DELETE /api/watchlist/:movieId` answer 404 for it, and `GET /api/hidden` leaves it out.
- **Undo:** `DELETE /api/feedback/:id` deletes the row for `shown`, `skipped`, `accepted` and what "How was it?" got back, which it then asks again. For the marks (`seen`, `never`, `later`) it removes the movie's marks of that kind from the same evening, and with `?all=1` (Restore, in Settings) all of them, and reverts the media server only if those changed it: a movie to watch again can be marked `seen` a second time, and undoing that mustn't make it unwatched. The server is asked first: when it doesn't answer (`server: 'failed'`), the marks stay, so Undo can be tried again.
- **"How was it?":** the first question asks about the movies watched lately (`toAsk` in `shared/src/howWasIt.ts`), and the answers (`loved`, `fine`, `disliked`) weigh them in taste (decided with the maintainer).
  - **When it asks:** about the last two weeks and at most the last three movies, answered or not, so it never turns into a survey. With Plex or Jellyfin, once the history shows the movie watched, or a movie started in Curatorr was marked `seen` since (whoever watched along). Without either, once a movie they started should be over. Never about one only marked `seen`, which may have been years ago, or marked `never`.
  - **What an answer does:** it takes the place of the watch's weight of 1: `loved` 2, `fine` 0.5, `disliked` −0.5 (`VERDICT_WEIGHTS` in `taste.ts`). `disliked` also keeps the movie out of that person's picks for good, even with `app.includeWatched`, and out of the recent ones under "Something like…". Without a media server, any answer counts the movie as watched.
  - **One per person and movie:** `Store.saveReply` changes the row in place, and it keeps its date. `dismissed` only says not to ask again; taking an answer back in Settings saves it too, or the question would come back.
  - Answers stay in Curatorr: Plex and Jellyfin aren't told.
- **Watch again** (`shared/src/again.ts`): what someone has seen (watched, or marked `seen`) stays out of their own usual picks, and rests for ten months (`REST_DAYS`, 300 days, by the evening), so last December's Christmas movies are back this December. Then it can come back in three places (decided with the maintainer):
  - in a group's picks and "Something like…", when only some of them have seen it: −10 (`SEEN_BEFORE_PENALTY`), with a "Sam has seen this" chip. Someone who saw it lately keeps it out;
  - on a season's shortcut, when everyone picking has seen it, also at −10;
  - on the Watch again shortcut, when everyone picking has seen it and nobody said `fine`. No −10 there: `loved` gets +40 (`LOVED_BONUS`), shared among a group.
  - `app.watchAgain` (Settings → Picks, on by default) turns all three off, for the whole household: `picking` then knows of nobody having seen anything before, so a movie one of a group has seen is out again.
  - `never`, `disliked`, limits and the media server's match count there as everywhere.
  - `app.includeWatched` (Settings → Picks, off by default) lets watched movies into the usual picks and "Something like…" as well, after the same ten months, for everyone picking (decided with the maintainer: without the rest, last month's movies filled the picks). It works with `watchAgain` off too. Having been seen costs nothing there. A `seen` mark still keeps a movie out of the usual picks.
  - **When they last saw it** is the latest of the server's date and their `seen` marks. `accepted` and the verdicts only count without a media server, which would know better. No date at all means long ago.
- **"Which have you seen?"** (`/settings/seen/add`; `server/src/services/whichSeen.ts`): posters to tick, for what someone saw before Curatorr. A tick is a `seen` mark with `long_ago` set (migration v17, `FeedbackEvent.longAgo`): it says they've seen the movie, not when (decided with the maintainer). So it keeps the movie out of their own usual picks and mirrors to the media server like any `seen`, but it doesn't rest for ten months.
  - Whatever goes by a mark's date must leave these out, and the media server's copy of them too, which is dated the day of the tick (`seenEchoes` of the `longAgo` marks, as in `lastSeen`). In taste it weighs as any `seen`.
  - Undoing a `seen` from a pick leaves a tick from the same evening alone, and the other way around. Unticking is Restore (`?all=1`).
  - The first question offers it (`whichSeen`) to someone picking alone who has seen fewer than five movies, until they tick one or close it (`profiles.which_seen_closed_at`). "How was it?" goes first.
- **Genres ruled out** (Settings → Genres; `ruled_out`, migration v16) aren't feedback, but keep movies out as `never` does: a movie with any of them is never offered to that person, or to a group they're in, on any tile or under "Something like…", also when they saved or requested it.
  - It isn't a limit (`limitsFor`): such a movie can still be marked, listed, searched for to start "Something like…" from and asked about.
  - `npm run eval` doesn't replay it, since it isn't known when a genre was ruled out.
- **"What's wrong with these?"** (`shared/src/wrong.ts`, `GET /api/wrong`) isn't feedback either. After three passes on the same picks (`WRONG_AFTER`), saying they're too long, too heavy or too old is one more answer, for the next picks only (decided with the maintainer): it lives in the address (`PickLimits`: `under`, `heavy`, `from`), and nothing is saved. So "Why isn't this offered?" doesn't mention it, as it doesn't the genre or the time asked for.
- **Year in review** (`/year/:year`; `shared/src/yearReview.ts`, `server/src/services/yearReview.ts`) isn't feedback and changes no picks. It reads a diary Curatorr keeps (`diary`, migration v18; `services/diary.ts`), since the media server only tells the last time a movie was watched, and nothing once it has left the library. Decided with the maintainer:
  - It's a story to tap through, not a page. It's in Settings, and on the first question from 26 December to 31 January (`yearToOffer`) for someone picking alone, until they open or close it (`profiles.year_seen`), also under "How was it?". No switch in Settings.
  - Everyone only gets their own year. It names who watched the same movie the same evening, never what others watched without them, and leaves out what the profile's limits keep from it.
  - Only viewings with a date count: the media server's watches, and `accepted` once the movie was finished. Not `seen` marks, their copies on the server or ticks, and not an evening with more than six movies (`MOST_AN_EVENING`). Whatever else comes to mark movies watched must stay out the same way.
- **"Why isn't this offered?"** (Settings; `shared/src/why.ts`, `server/src/services/why.ts`) says what keeps a movie out, or where it ranks tonight and what lowers it. Whatever else comes to keep movies out of the picks, or to lower them, must be a reason there too: `why.test.ts` compares its answers with the picks for every demo movie.
  - Everyone gets their own answer, or their group's, with who marked or switched off what. A device signed in to Settings also gets every other profile's, but not while a profile with parental limits is on it (decided with the maintainer).
- **On watchlist:** each pick carries `onWatchlistOf`, who among those picking has it on their watchlist (the media server's, or `later` marks). Once that's everyone, the Watchlist button reads "On watchlist", and tapping it calls `DELETE /api/watchlist/:movieId`, which:
  - deletes the `later` marks;
  - takes the movie off the media server's watchlist when Curatorr put it there, or when `syncToServer` is on;
  - answers who still has it.

  The pick stays on screen, and Undo marks `later` again.
- **Taken off on the server:** while `syncToServer` is on, the media server's watchlist and Curatorr's are one. A profile read drops the `later` marks of movies that were on the server's watchlist when it began and aren't at its end (`Store.followWatchlistRemovals`).
  - The snapshot is taken before asking the server, so a movie saved during the read isn't mistaken for a removal.
  - Only movies still in the library count: one whose file is away keeps its mark.
  - `getWatchlist` pages until a short page, since a read cut short would pass for removals.
- **Watching together:**
  - `shown`, `skipped` and `accepted` are saved for every member, with one timestamp, so a group's pass also counts in each person's own picks (decided with the maintainer). Only a no under "Decide from every phone" is one person's.
  - The marks are saved for the `profileIds` the "For whom?" sheet (`ForWhom`) returns: Seen it starts with nobody ticked, Watchlist and Never with everyone. Each mark is mirrored to that person's media server account.
  - "How was it?" asks each person in turn, by name, only about movies everyone here watched in those two weeks, and `profileIds` names who answered.
  - Watchlist's sheet only offers those who don't have it yet. Taking it off asks whose ("Take it off whose watchlist?"), starting with nobody ticked.
  - `POST /api/feedback` returns `ids`, one per row, and Undo deletes each of them. `DELETE` accepts a row of the device's profile, or of anyone in the current group when it was made tonight.
  - **Afterwards:** `accepted` in a group also records a `together` row (migration v9; a second Watch within 6 hours reuses it).
    - Every 10 minutes, outside demo mode, `services/together.ts` (`settleTogether`, run by `scheduleTogether`, which `buildApp` starts) refreshes the members' histories: once each, only from when a movie can be nearly over until three hours after its end, and a last time after 12 hours.
    - Once one shows the movie watched since the pick, the others get `seen` and `applyMark`, unless they saw it within the last ten months. Whoever saw it longer ago gets a new `seen` too, or it would come back for them within days.
    - Rows close then, or after 12 hours.
- **Decide from every phone** (`shared/src/deciding.ts`, `server/src/services/deciding.ts`): a group's pick dealt to everyone in it, each swiping on their own phone, on their own profile. Decided with the maintainer:
  - The other phones are asked by themselves, without a code, and only while Curatorr is open there. There are no push notifications.
  - The first movie everyone who joined likes wins. Who's in the group decides what is dealt, and who joined decides what wins.
  - While they swipe, everyone only sees how far the others are. Who liked what shows once nothing matched.
  - A no is saved as `skipped` for that person alone, unlike a group's pass on one phone, and Undo deletes it. A yes saves nothing, and neither do cards nobody picked: they aren't `shown`.
  - Watch saves `accepted` and the `together` row for the whole group, joined or not, once, whichever phone it was tapped on.
  - It's kept in memory: over at the 4 am turnover, three hours after the last tap (`IDLE_MS`), or with a restart.
- **Ranking:**
  - **Requests and the Watchlist:** an unwatched Seerr request gets +12 in the wizard's picks (+8 in "Something like…") and a "You requested this" chip; otherwise the Watchlist gets +9 (+6). They don't stack, since Seerr can auto-request Watchlist items. `app.boostRequests` turns requests off.
    - On the Watchlist shortcut, a group's movie gets the +9 for each of them who has it on their watchlist, so what several saved leads. Elsewhere it counts once.
  - **Skips:** `skipped` costs −15 for 14 days, and each other skip in the last 90 days adds 14 more. For the rest of the evening (`dayStart`) points don't come into it: `RankedMovie.passed` puts the movie after the others of its tier, also for "Surprise me" and "Something like…", since a requested new arrival (+30) would lead again minutes later (decided with the maintainer).
  - **Shown picks:** `shown` costs −4 for one evening shown in the last 30 days, and each further evening costs 4 more than the one before: −12 after two, −24 after three, −40 after four, with no ceiling, so a well-rated pick passed over night after night makes way (decided with the maintainer). An evening it was started (`accepted`) doesn't count. It only counts after a 3-hour grace (`SHOWN_GRACE`), so the same answers give the same pick for those three hours (later the same evening, that evening counts too).
  - **New arrivals:** a movie whose file arrived lately gets up to +18 in the wizard's picks (+12 in "Something like…"), fading over about three weeks, with an "Added … ago" chip for about two weeks (while the +12 version is worth 6 or more). It doesn't matter who requested the movie: replayed watches showed a household watching each other's requests (decided with the maintainer).
    - The date is Radarr's import date of the first file Curatorr saw (`arrived_at`), so an upgrade doesn't make a movie new again. Radarr's added date is when a request was made, often before release, and is only the fallback.
  - **Retention:** `shown` and `skipped` older than 90 days are pruned when the server starts; `accepted` and the answers to "How was it?" are kept for taste.
- **README:** "How picks work" quotes these numbers and the other constants in `again.ts`, `personal.ts`, `ranking.ts`, `tastePoints.ts`, `taste.ts`, `howWasIt.ts`, `wrong.ts` and `yearReview.ts`. Update it in the same commit when they change.

## Branches, commits and releases

- **Branches:** work on `develop`. `main` only moves at a release, by fast-forwarding to `develop`, and pull requests target `develop`. Never force-push or rewrite pushed history.
- **Commit subjects:** Conventional Commits, and `feat`/`fix`/`perf` subjects are shown to users as What's new notes. So write them as plain user-facing sentences: `type(component): summary`, e.g. `fix(picks): keep the desktop buttons together`. Add a short body.
- **AI attribution:** don't add any to the maintainer's own commits and pull requests, `Co-Authored-By` trailers included: "Using AI" in CONTRIBUTING.md says it for the whole project. A contributor's pull request (from a fork) does say that AI helped, as that section asks.
- **Version:** the top `## x.y.z (date)` heading of CHANGELOG.md is the app version (`server/build.mjs` injects it; the web bundles the file). Its bullets are commit subjects, each linking to its commit. The maintainer writes releases as a `Release x.y.z` commit; don't edit CHANGELOG.md or bump versions unless asked. The same commit moves the version examples to the new version: the README's pinned image tags (`curatorr:x.y`, "the fixes for x.y" and `:x.y.z`) and the `placeholder` of the version field in `.github/ISSUE_TEMPLATE/bug_report.yml`.
- **Publishing:** when a new top version reaches `main`, CI builds the image without the Actions cache (any job on `develop` can write to that), pushes it as `X.Y.Z` and signs it, tries that very image, tags `vX.Y.Z`, publishes the section as a GitHub Release, and only then points `X.Y` and `latest` at the image. If one of these fails, `latest` stays on the last release: re-run the failed jobs to carry on. (Re-running all jobs does nothing once the release is out.) A push to `main` without a new version publishes nothing. Don't create tags or releases by hand.
- **Changelog check:** every run, on `develop` and pull requests too, checks that the first `## ` heading is the version, that its section isn't empty, and that it's the latest release or newer. An older one would move `latest` back, onto a database a newer build migrated. It also fails while the version examples don't show that version.
- **Popup:** it opens after an update only when an unseen release has a `feat` or a hand-written intro (`hasHeadlineNews`). Fix-only releases are listed under Settings → What's new.

## GitHub settings

What they should be. A cloud session can read the rules (`gh api repos/{owner}/{repo}/rulesets`), but not the Actions and security settings, so ask the maintainer about those. Change a setting there and here together.

- **`main` and `develop`:** nobody can force-push to them or delete them, and only the maintainer can push without a pull request. That needs an approval, its threads resolved and the three checks under CI above, and is squashed or rebased. CodeQL isn't a required check, since it doesn't run on Dependabot's pull requests.
- **Release tags (`v*`):** nobody can move or delete one, and releases are immutable.
- **Actions:** only GitHub's own and `docker/*`, pinned to a commit, with a token that can only read unless a job asks for more. Every run for an outside contributor waits for the maintainer's approval.
- **Security:** private vulnerability reporting, Dependabot's alerts (malware too) and security updates, secret scanning with push protection, and CodeQL's default setup.
- **Issues:** through the forms only, questions too. The wiki, projects and discussions are off.
