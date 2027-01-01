<p align="center"><img src="web/public/logo.svg" width="72" alt=""></p>

<h1 align="center">Curatorr</h1>

<p align="center">
  <a href="https://github.com/cosmin-sulita/curatorr/actions/workflows/ci.yml"><img src="https://github.com/cosmin-sulita/curatorr/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/cosmin-sulita/curatorr/releases/latest"><img src="https://img.shields.io/github/v/release/cosmin-sulita/curatorr" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/cosmin-sulita/curatorr" alt="License"></a>
</p>

<p align="center"><b>What should we watch tonight?</b><br>A few quick questions, then the best movie you already own.</p>

Curatorr asks a few quick questions (genre, theme, mood, how much time you have) and then suggests the best movie *you already own*, using your Radarr library. Picks weigh what critics and audiences thought of each movie with what just arrived and what each person tends to watch. Turn one down and the next is already waiting.

It's a self-hosted, installable PWA built for the *arr stack, with a look borrowed from Seerr.

## Features

- **Radarr is the source of truth.** Only downloaded movies are suggested. Genres, TMDB keywords, ratings, posters and trailers all come from Radarr, so no extra API keys are needed.
- **Plex Home or Jellyfin profiles.** Each person picks their profile, and movies they already watched in Plex or Jellyfin stay out of their usual picks. Parental restrictions, Plex PINs and which libraries each person can open carry over. Jellyfin has no PINs, so a Jellyfin administrator can give a profile one in Curatorr's Settings. Changes made there apply at the next library sync.
- **Watching together.** Tap **Watching together** on Who's watching? and tick two or more people for one pick for all of you: a movie that's new to everyone or, a little lower, one that some of you saw over ten months ago, saying who. It keeps to everyone's parental limits and blends your tastes, so nobody gets their least favourite. The group lasts the evening.
- **Decide from every phone.** Watching together, tap it on the pick, and everyone with Curatorr open on their own phone is asked to join. You all swipe the same movies: right if you'd watch it, left if not. The first one you all like wins. If there's none, you see which came closest and who liked them, to settle on one or go through 12 more.
- **Smart questions.** The wizard only offers answers that match at least three movies in your library and leave some out. It skips questions that wouldn't narrow anything down, and stops asking once a dozen movies or fewer are left, since the picks show them all. Or tap **Surprise me** to skip the questions and get one of the ten best picks, drawn again each evening.
- **Just arrived.** A tile on the first question goes straight to the best of what arrived in your library this past month, each pick saying when it came.
- **In season.** In October a **Halloween** tile goes straight to a spooky pick, movies set on Halloween first. In December a **Christmas** tile does the same for Christmas movies. Last year's come back too.
- **From your watchlist.** A tile goes straight to a pick from the movies you saved, in Curatorr or on your Plex Watchlist or Jellyfin favourites. Watching together, it draws on everyone's, puts what several of you saved first, and says whose watchlist each movie is on.
- **Watch again.** A tile for the movies you saw over ten months ago, the ones you loved first. Movies you called Fine or Not for me stay off it, and Never still means never. The server owner can turn this off in Settings, and then no movie you've seen comes back, not in season or when you're watching together either.
- **Something like…** Start from a movie you loved (what you watched lately is listed first, or search the library) and get the unwatched movies that share the most keywords and themes with it. Or tap **Something like this** on a pick that's nearly right.
- **Ranked by critics, audiences and you.** The Rotten Tomatoes critics' score counts as much as the IMDb audience rating, so a crowd-pleaser the critics panned still gets its chance. Movies that just arrived rank higher for a few weeks, and each person's picks lean toward what they watched lately, saying "Because you watched …" when that made the difference.
- **How was it?** The first question also asks about the last movies you watched: **Loved it**, **Fine** or **Not for me**. A movie you loved counts double, and a pick can say "Because you loved …". One that wasn't for you brings fewer like it, and never comes up again itself. Watching together, it asks each of you by name. Settings lists your answers, to change or take back.
- **Ends at 23:40.** Beside the length, each pick says when it would be over if you started it now, by the clock of the phone or computer you're on. The server owner can turn this off in Settings.
- **Not tonight / Watchlist / Seen it / Never.** Swipe or tap, and undo any of them. "Not tonight" keeps a movie behind the other matches until 4 am, then lowers it for two weeks, and longer each time you pass on it again. "Watchlist" saves it for the Watchlist tile and ranks it higher in your other picks; on a pick that's already on your watchlist, the button reads "On watchlist", and tapping it takes the movie off. "Seen it" takes it out of your usual picks and "Never" hides it for good, until you restore it in Settings. Hold a poster under "Other good picks" (or right-click it) to do the same with that movie, or to get something like it. A pick you're shown but don't play slips a little each evening, so the same few movies don't come back every night.
- **What's wrong with these?** After three "Not tonight"s you can say what's wrong with the picks: too long, too heavy or too old. You get others without it, and can add another reason if those don't fit either. It only counts for these picks, and Back returns to the ones from before.
- **Which have you seen?** Someone new to Curatorr can tick the posters of movies they've already seen, the best known first, so those don't fill their first evenings. The first question offers it until they've ticked one or closed it, and Settings → Seen it → Add movies has it for everyone.
- **Never offer a genre.** Switch off the genres you never want to watch, like horror, under Settings → Genres. Their movies stay out of your picks, whatever other genres they have, and out of any group you're in.
- **Why isn't this offered?** Search for a movie in Settings and see everything that keeps it out of your picks, with a link to where you can undo it. If nothing does, it says where the movie ranks tonight and what lowers it. Watching together, it answers for all of you, by name. The server owner, or a Jellyfin administrator, sees everyone's answers. On a profile with parental limits, a movie outside them isn't found.
- **Year in review.** Your year as a story to tap through: how many movies and hours, your busiest month, your top moods, who you watched with, what you loved, every movie by month, and a ticket that sums it all up, made for a screenshot. The first question offers it around New Year, and Settings has it all year, with the years before.
- **Sagas in order.** A sequel only comes up once its earlier part is watched; until then Curatorr suggests part 1 instead. Once a saga is started, the next part ranks higher, unless the last one wasn't for you. On a long night, "Start a saga" suggests part 1 of the best collections you haven't started. Only parts you own count (a part you marked "Never" doesn't hold back the rest), and big franchises (over 10 films, like James Bond) count as standalone movies.
- **Stays in sync with Plex or Jellyfin.** "Seen it" marks the movie watched for that person, "Watchlist" adds it to their Plex Watchlist or their Jellyfin favourites, and "On watchlist" takes it off there. Undo puts things back. The server owner can turn this off in Settings. Movies on someone's Plex Watchlist or in their Jellyfin favourites, even ones added in another app, rank higher for them, and the ones in the library show on their Watchlist in Settings. While Curatorr updates the server, a movie taken off there leaves Curatorr's watchlist too.
- **Remembers what you asked for.** Connect Seerr during setup or in Settings, and the movies each person requested rank higher for them once downloaded and while still unwatched, labelled "You requested this". Requests are matched to profiles by Plex account or Jellyfin user. The server owner can turn this off in Settings.
- **Watch on Plex** opens the movie's page in the Plex app on phones, where your server is listed as a place to play it. On desktop it goes straight to the movie in Plex Web. **Watch on Jellyfin** opens the movie in Jellyfin's web app, on phones too, since the Jellyfin apps don't open links. Without Plex or Jellyfin, the button is **We're watching this**: it remembers the movie for your taste, and asks how it was once it should be over. Any answer takes it out of the picks, and so does Seen it.

## Screenshots

<p align="center">
  <img src="docs/screenshots/wizard.webp" width="260" alt="The first question, What kind of movie tonight?, with How was The Dark Knight?, Something like…, the Just arrived, Christmas, Watchlist and Watch again shortcuts and Surprise me">
  <img src="docs/screenshots/pick.webp" width="260" alt="Tonight's pick: Avengers: Endgame, which ends at 23:40, with its ratings, its Time Travel theme and a Watch on Plex button">
  <img src="docs/screenshots/like.webp" width="260" alt="Something like Inception: Everything Everywhere All at Once, labelled You requested this and Added 6 days ago">
</p>

## Requirements

- A Docker host (`linux/amd64` or `linux/arm64`).
- [Radarr](https://radarr.video) v3 or newer. Curatorr only reads from it.
- [Plex Media Server](https://www.plex.tv) or [Jellyfin](https://jellyfin.org) 10.9 or newer, optional but recommended. Either one brings the profiles, watched status, parental restrictions, Watchlist sync and the Watch button. Curatorr uses one of them, chosen during setup.
- [Seerr](https://github.com/seerr-team/seerr), optional, and only together with Plex or Jellyfin.
- HTTPS, through your reverse proxy, to install the app on phones.

## Try the demo

```sh
docker run --rm -p 7979:7979 -e CURATORR_DEMO=1 ghcr.io/cosmin-sulita/curatorr:latest
```

Then open http://localhost:7979. The demo library has about 95 movies and three profiles, needs no Radarr, Plex or Jellyfin, and is gone when you stop the container.

## Install with Docker

1. Create a folder of its own for Curatorr, e.g. `/srv/curatorr`, and run the commands below from inside it. Curatorr keeps its data in that folder.
2. Save [`docker-compose.yml`](docker-compose.yml) there and start it with `docker compose up -d`:

   ```yaml
   services:
     curatorr:
       image: ghcr.io/cosmin-sulita/curatorr:latest
       container_name: curatorr
       restart: unless-stopped
       ports:
         - "7979:7979"
       environment:
         - TZ=Etc/UTC   # your time zone, e.g. Europe/Berlin
         - PUID=1000
         - PGID=1000
       volumes:
         - ./:/config
   ```

   Or with plain Docker:

   ```sh
   docker run -d --name curatorr --restart unless-stopped -p 7979:7979 \
     -e TZ=Etc/UTC -e PUID=1000 -e PGID=1000 \
     -v ./:/config \
     ghcr.io/cosmin-sulita/curatorr:latest
   ```

   Set `PUID`/`PGID` to the user that owns the data folder (run `id` on the host).
3. Open `http://<host-ip>:7979` and follow the setup:
   1. **Radarr**: its address (e.g. `http://192.168.1.10:7878`) and API key (Radarr → Settings → General → Security).
   2. **Plex or Jellyfin**: choose the one you watch with, or skip this step if you use neither.
      - **Plex**: sign in with the account that owns the server, then pick the server and its movie libraries. Plex Home users are imported as profiles.
      - **Jellyfin**: its address (e.g. `http://192.168.1.10:8096`) and an administrator's username and password, then its movie libraries. Every Jellyfin user who isn't disabled becomes a profile. Curatorr keeps a sign-in of its own (listed as Curatorr under Dashboard → Devices), not the password. If people open Jellyfin at a different address from the one Curatorr uses (`https://jellyfin.example.com`, say), enter that too, for Watch on Jellyfin.
   3. **Seerr** (optional, and only with Plex or Jellyfin, since requests are matched to profiles by their account): its address (e.g. `http://192.168.1.10:5055`) and API key (Seerr → Settings → General → API Key).
   4. **Finish**: the library syncs right away, then every 6 hours (configurable). Settings → Profiles can hide the profiles nobody watches with (the Plex owner's always shows).
4. Optional, so new downloads show up within minutes: copy the address under **Settings → New downloads within minutes** in Curatorr. In Radarr, open Settings → Connect, add a **Webhook**, tick **On File Import**, **On Movie Delete** and **On Movie File Delete**, paste the address as its URL, press **Test**, then save. Curatorr's settings then show that Radarr called. If Radarr reaches Curatorr at a different address from your browser, use that one, keeping the part from `/api/radarr/webhook` on.

### Updating

Run `docker compose pull && docker compose up -d`. Everything Curatorr stores is in `/config`. Phones and browsers that already have the app open switch to the new version the next time it comes back to the foreground, or straight away from the **Update** button in the header.

Before an update changes the database, Curatorr copies it into the data folder's `backups`, as it does once a week. It keeps the three newest copies (see [Going back to a backup](#troubleshooting)).

`latest` is always the newest release. To update on your own schedule, pin a version instead: `ghcr.io/cosmin-sulita/curatorr:1.9` gets only the fixes for 1.9, and `:1.9.0` stays exactly that release. Updates to the Node and Alpine base image come with releases too. The [releases](https://github.com/cosmin-sulita/curatorr/releases) list what changed, and so does the app, under Settings → What's new.

Curatorr also tells you when a new release is out. It asks GitHub for the latest release when it starts and every 6 hours. When that's newer than the one running, the Plex server owner or a Jellyfin administrator sees a dot on the Settings button, and Settings names the new version, with a link to what changed. The request carries nothing about you or your library.

### HTTPS and installing the app

Browsers only install a PWA over HTTPS. Put Curatorr behind your reverse proxy (Nginx Proxy Manager, Caddy, Traefik, Cloudflare Tunnel…) and point it at `http://<host-ip>:7979`. For Caddy:

```
curatorr.example.com {
    reverse_proxy 192.168.1.10:7979
}
```

Then open the HTTPS address on your phone and choose **Add to Home Screen** (iOS Safari) or **Install app** (Android Chrome). Until you dismiss it, the first question shows a tip with these steps (an **Install** button on Android).

If your proxy asks people to sign in, let `/api/radarr/webhook` through. Radarr can't sign in, and the secret in the webhook's address protects that path. **New address** in Settings replaces a secret that got out. When that sign-in runs out, the installed app offers to open it again.

> [!WARNING]
> **Exposing it to the internet?** Anyone who can reach Curatorr can pick a profile and browse your library. If the address is public, finish setup first, then add your proxy's authentication or keep it on your LAN / VPN. What Curatorr protects by itself:
>
> - **Profiles with a PIN** ask for it on each device, and again once that device has switched to someone else: the Plex PIN, or with Jellyfin one an administrator set in Settings → Profiles. Jellyfin profiles without one are open to anyone who reaches Curatorr.
> - **Settings** are protected once you sign in with Plex or connect Jellyfin during setup: from then on only the Plex server owner, or a Jellyfin administrator, can change them. Without either there's no owner to sign in, so anyone who reaches Curatorr can change its settings.
> - **A device you hand to a kid**: picking a profile with parental limits signs it out of Settings.

## How picks work

1. **Eligible movies**: downloaded in Radarr, found in Plex or Jellyfin, not watched by this profile, not marked "Seen it"/"Never" or "Not for me", in none of the genres they switched off (movies seen long ago have places of their own, and can be let into the usual picks, see 10), and one this person can open there: in a library they have, and allowed by their parental restrictions. Curatorr goes by what Plex or Jellyfin lists for each person, so ratings from any country work.
2. **Tags**: each movie gets *themes* (Superheroes, Heists & Cons, Time Travel, Prison & Escape, Family Ties… 43 in all) and *moods* (Light & Fun, Feel-Good, Edge of Your Seat, Dark & Heavy, Mind-Bending, Something Epic, Moving). They come from its genres and TMDB keywords, with the plot as a fallback when keywords are sparse or match nothing. Generic keywords (*army*, *computer*) and TMDB's tone words (*amused*, *hopeful*) only back up a stronger signal, and idioms don't count, in keywords or in the plot (*cat and mouse* isn't about cats, a *dark future* doesn't make a movie dark, and *haunted by his past* isn't a ghost story). Tags are refreshed on every sync and whenever Curatorr starts. The vocabulary lives in [`shared/src/taxonomy.ts`](shared/src/taxonomy.ts).
3. **Score**: half the Rotten Tomatoes critics' score, half the IMDb audience rating as a percentage: (IMDb − 3) × 20, so 7.0 counts as 80% (TMDB's rating less 0.3 stands in when there's no IMDb one). A missing score counts as 50. Then:
   - up to + 15 for how clearly it fits the theme you picked, and + 9 for the mood. A borderline match gets about a third of that, so a clear example comes before one rated a little better;
   - up to ± 12 for taste (see below);
   - up to + 18 for a movie that just arrived in the library, fading over a few weeks. It counts from when the file arrived, so a movie requested before its release is new when it lands, whoever in the household requested it;
   - \+ 12 if they requested it in Seerr and haven't watched it yet, otherwise + 9 if it's on their watchlist;
   - \+ 6 for the next part of a saga they've started, unless the part before it wasn't for them;
   - − 10 for a movie someone picking has seen before, where those come back (see 10);
   - − 15 if you passed on it in the last two weeks. Each other pass in the last three months keeps it down two weeks longer;
   - − 4 if it was shown and not played on an earlier evening in the last month, and more for each further evening: − 12 after two, − 24 after three, − 40 after four. So a well-rated movie you keep passing on makes way for others. A pick shown in the last three hours doesn't count yet, so going back and answering the same way gives the same pick that evening.

   A movie you passed on this evening comes after everything else that matches until 4 am, whatever its score.

   A small daily shuffle keeps near-ties from always landing on the same movie. It turns over at 4 am in the `TZ` you set, so it never changes mid-evening. **Surprise me** goes further: it deals the ten best picks in an order drawn for each person each evening, so its first pick isn't always the top-ranked movie.
4. **Taste**: what a profile watched (in Plex or Jellyfin, started from Curatorr, or marked "Seen it") is summed up the way "Something like…" compares movies, with recent watches counting most. "Seen it" says you've seen a movie, not that you liked it, so it counts for less than a watch, also once Curatorr has marked the movie watched in Plex or Jellyfin. What they say when asked decides instead: a movie they loved counts as two watches, a fine one as half a watch, and one that wasn't for them as half a watch *against* the movies like it. Movies that resemble it rank higher than the other matches, and ones that don't, lower. A movie you started and gave up on isn't compared with itself, so it doesn't climb for that. It counts for little until a profile has watched a few movies, and tonight's watches only count from tomorrow, so picks don't shift mid-evening. A pick it helped says "Because you watched …" or "Because you loved …".
5. **How was it?**: the first question asks about movies watched in the last two weeks, the last three at most, once Plex or Jellyfin shows them watched. With neither, it asks about a movie you said you're watching, once it should be over, and any answer takes that movie out of the picks as "Seen it" does. Movies only marked "Seen it", on a pick or in "Which have you seen?", aren't asked about, since that may have been years ago. "Not for me" keeps a movie out of the picks for good, even while watched ones are included, and out of the recent ones under "Something like…". ✕ means it won't ask about that movie again. **How was it?** under Settings → Your lists has every answer, to change or take back. The answers stay in Curatorr: Plex and Jellyfin aren't told.
6. **Close matches**: if fewer than six movies match every answer, the list is topped up with other movies of that genre and length, clearly labelled: first those matching the theme *or* the mood, then the rest. A movie with the opposite mood loses up to 9 points there, so a Dark & Heavy one comes late when you asked for Light & Fun.
7. **Something like…**: eligible movies are compared with the one you loved by their TMDB keywords, themes, moods and genres. A rare keyword in common (*time loop*) counts for more than a common one. TMDB's tone words (*absurd*, *suspenseful*) don't count: they say how a movie feels, which the moods already cover, and they're added unevenly. A movie TMDB has few keywords for counts as having as many as a typical one, so a theme or two in common doesn't make it a close match. Likeness decides the order: the closest match gets the full 100 points and the others their share, so the rating (worth up to 30), skips, shown picks and the daily shuffle as above, and requests (+ 8), the watchlist (+ 6), new arrivals (up to + 12) and the next part of a saga (+ 4), only reorder movies about as alike. The exception is a movie you've passed on over several evenings, which keeps dropping. Other parts of the same saga are left out, and movies that only share a genre or a mood are labelled as loose matches.
8. **Watching together**: a movie is out if everyone in the group has seen it (watched it, or marked it "Seen it"), if one of you saw it in the last ten months, or if anyone marked it "Never", said it wasn't for them or switched off one of its genres. One that only some of you saw longer ago ranks 10 points lower than one that's new to all of you, and says "Sam has seen this". It must be one everyone can open in Plex or Jellyfin, so everyone's parental limits apply. A saga goes on from the last part everyone has seen; a part only some of you have seen doesn't hold the rest back, and can come up again itself after ten months. Anyone's watchlist and requests count, and the chip says whose ("On Sam's watchlist"). Taste counts half the group's average and half its least keen member, leaving out anyone with no watch history yet. "Not tonight" and picks shown and not played count for everyone in the group, in their own picks too. "Seen it", "Watchlist" and "Never" ask who they're for, and "How was it?" asks each of you in turn, about movies you've all watched. The group lasts until 4 am. Once you tap Watch on Plex (or Jellyfin), Curatorr checks everyone's history there for the next 12 hours. When one account shows the movie watched, it's marked "Seen it" for the others too, so it rests for them as well, and watched in Plex or Jellyfin unless you've turned off updating it.

   **Decide from every phone** deals the same 12 movies, in the same order, as you'd get on one phone (or however many there are). The first one that everyone who joined likes wins, as soon as the last of you has swiped it. Nobody waits for someone who didn't join, but their limits, marks and taste still count. A no is that person's own "Not tonight", so it only counts in picks they're part of. Nothing is saved about a yes, and these movies don't count as shown. Once all of you are through without a match, or one of you taps Don't wait, the movies someone liked are listed, most likes first. Watch counts for everyone in the group, as it does on one phone. It's over at 4 am, three hours after the last tap, or when Curatorr restarts.
9. **Shortcuts**: tiles on the first question that go straight to a pick, ranked as above, without the questions. **Just arrived** has the movies whose file arrived in the last 30 days. Its tile shows when there are at least three of them, and no more than half of what's left to watch, so a library you just imported isn't all "new". A sequel that just arrived brings in its first part if you haven't seen it, as answers do.

   **Halloween** (in October, until 4 am after its last night) has horror and the movies tagged Vampires, Zombies or clearly Supernatural (more than one keyword says so: *Coco*'s afterlife isn't enough), plus any set on Halloween (a *halloween* or *trick or treating* keyword). Those get + 5 and a "Set on Halloween" chip. **Christmas** (in December) has the movies with a *christmas* or *santa claus* keyword. A season's tile needs three of its movies that the person may watch; a first part only comes along if it fits the season too.

   **Watchlist** has the movies on your watchlist that can come up in your picks, so not the ones you've already seen. Its tile needs three of them. Watching together, it has everyone's, and a movie gets the watchlist's + 9 once for each of you who saved it, so what you all want comes first. A sequel you saved brings in its first part if you haven't seen it.
10. **Watch again**: ten months (300 days) after you last watched a movie or marked it "Seen it", it can come back in three places: on the season's tile, so last December's Christmas movies are there this December, on the **Watch again** tile, and in a group's picks when someone else hasn't seen it. A movie Plex or Jellyfin has no date for counts as seen long ago, and so does one ticked in "Which have you seen?", so those can come back from the start. It doesn't come back in your own usual picks, and one marked "Never" or "Not for me" doesn't come back at all. With Settings → Offer movies to watch again turned off, none of them do, and a movie one of you has seen stays out of the group's picks.

    The **Watch again** tile shows once there are three movies on it that everyone picking has seen, leaving out any that someone called Fine. Those get + 40 if you said you loved them (watching together, each of you brings an equal share of it) instead of the − 10, so they come first until you've passed them over for a few evenings. Chips say who loved a movie and when it was last watched. Watching it again, or tapping "Seen it", starts the ten months over, for everyone who watched along.

    **Settings → Include movies already watched** lets watched movies into everyone's usual picks and "Something like…" too, ranked like any other, without the − 10. It's off unless the server owner turns it on. The same ten months apply: a movie one of you watched since then stays out. So does one marked "Seen it", until it's restored in Settings.

11. **Which have you seen?**: a page of posters to tick, the ones most people have rated on IMDb first, as far as Radarr says. It lists up to 300 movies the person could be offered, every part of a saga included, and a search finds the rest of what they may see. The first question offers it to someone picking on their own who has seen fewer than five of your movies, once Curatorr has read their history. A tick is a "Seen it" from long ago: it's on that list in Settings, counts as much for taste, and marks the movie watched in Plex or Jellyfin, dated the day it was ticked, unless you've turned off updating it. Unticking it takes all of that back. "Something like…" lists these movies after the ones watched lately.
12. **What's wrong with these?**: offered after three "Not tonight"s on the same picks, if saying it would leave at least three movies you haven't passed on. *Too long* leaves out movies over 2h15, or over 1h45, and *too old* those from before a certain decade: the mildest limit that would have left out at least half of the ones you passed on, or else any of them. *Too heavy* comes up once you've passed on a heavy movie, and leaves out all of them: Dark & Heavy ones, and Moving ones that aren't also Light & Fun or Feel-Good. Movies whose length or year isn't known stay in. It works like one more answer, also on the shortcuts, "Surprise me" and "Something like…": close matches keep to it too, and nothing about it is saved. Your passes count as they always do.

**Year in review** changes no picks. Curatorr keeps a diary for it: each movie a person watched, when, and a few facts about it, so a movie you've since deleted from Radarr still counts. The diary stays in Curatorr's own database.

- **What counts:** what Plex or Jellyfin says was watched, and movies started in Curatorr and finished. Movies only marked "Seen it", or ticked in "Which have you seen?", don't, since that doesn't say when. Nor does an evening with more than six movies, which were ticked in bulk rather than watched. A movie marked unwatched in Plex or Jellyfin within two weeks comes out again; later it stays, since by then it's usually to watch it again.
- **When there's one:** once you've watched at least five movies in a year. The first question offers it from 26 December to 31 January, to someone picking on their own, until they've opened or closed it. A movie watched past midnight on New Year's Eve still belongs to the old year, until 4 am.
- **Who you watched with** is whoever watched the same movie on the same evening. The review is only about the profile on the device, and says nothing of what others watched without them. Movies a profile's parental limits keep from it are left out.
- **Before the diary:** it starts with the last time you watched each movie still in your library. So the first review can miss movies you watched again or deleted before you had this version, and its last card says so.

## Configuration

Everything is set in the web UI. A few environment variables exist for special cases:

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `7979` | Port the server listens on |
| `HOST` | `0.0.0.0` | Address the server listens on |
| `CONFIG_DIR` | `/config` | Where the SQLite database lives |
| `PUID` / `PGID` | `1000` | User the app runs as |
| `TZ` | `UTC` | Your time zone: picks change for the next evening at 4 am in it |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `CURATORR_DEMO` | unset | `1` runs a demo library with no Radarr, Plex or Jellyfin |

## Troubleshooting

- **A movie never comes up.** Look it up under Settings → Why isn't this offered?, which says what keeps it out, and for whom. It has to be downloaded in Radarr and, with Plex or Jellyfin, found in one of the libraries you picked. It's left out for anyone who watched it there or marked it "Seen it", unless they saw it over ten months ago and pick on the season's tile, on Watch again or with someone who hasn't seen it (with Settings → Include movies already watched on, ones watched over ten months ago come up everywhere). It's also left out for anyone who marked it "Never", said it was "Not for me", switched off one of its genres, or can't open it there, because of their parental restrictions or which libraries they have. Settings has what they marked and said, under Your lists, and the genres they switched off, under Genres, to take back. A sequel waits until they've watched the last part before it that you own; marking that part "Seen it" lets the sequel through. With Radarr's webhook (step 4 of the install), new downloads show up a couple of minutes after Radarr imports them, once Plex or Jellyfin has added them too. Without it they show up after the next sync, or straight away with Settings → Sync now.
- **An amber dot on the Settings button.** Curatorr hasn't been able to sync your library for over a day: Settings → Library says why. Only the owner, or a Jellyfin administrator, sees it.
- **A new PIN or parental limit doesn't apply yet.** Curatorr reads them from Plex or Jellyfin at each library sync, or straight away with Settings → Profiles → Refresh profiles. A device that picked the profile before it had a PIN asks for it then. Until Curatorr has read which movies someone with limits can open, which takes a few seconds the first time they're picked, it goes by the movies' ratings, and by the strictest limit, Younger kid, for custom Plex restrictions.
- **Someone's profile is gone.** Profiles follow the people in your Plex Home or on your Jellyfin server. When someone leaves, or their Jellyfin account is disabled, Curatorr keeps their profile and marks for 90 days, and shows them again once they're back.
- **Watch on Plex opens the Plex app, but not the movie.** Links on phones need the movie's library to use the **Plex Movie** agent. Libraries on an older agent get a link that the redesigned Plex apps ignore.
- **Watch on Jellyfin goes to the wrong address.** It uses the address Curatorr reaches Jellyfin at, unless you enter the one people open it at: Settings → Connections → Jellyfin → Change.
- **Settings ask you to sign in.** Only the Plex account that owns the server, or with Jellyfin one of its administrators, can change settings, so sign in with that one.
- **"Plex no longer accepts the owner's sign-in."** That happens after a new Plex password, or after signing out of all devices in Plex. The owner signs in with Plex again: **Settings** under Who's watching?, or Settings → Connections → Plex → Change → Sign in again on a device that's still signed in. Everyone's profile then works as before.
- **A PIN or a sign-in got out.** Change it where it's kept: a Plex PIN in Plex, a Jellyfin password in Jellyfin, and a Jellyfin profile's PIN in Curatorr, under Settings → Profiles. Then use Settings → Sign out all other devices. Every other phone and browser then has to sign in to settings, and enter the PINs it had, again.
- **"Too many wrong passwords" when signing in to Settings with Jellyfin.** Jellyfin can disable an account after a few wrong passwords, so Curatorr passes on two in a row at most (fewer if Jellyfin disables accounts after three or less), then waits until you've signed in to Jellyfin itself. Sign in once in any Jellyfin app, then try again in Curatorr. An account Jellyfin disables after one or two wrong passwords gets none passed on at all: sign in as another administrator, or allow more tries in Jellyfin.
- **"Jellyfin no longer accepts Curatorr's sign-in."** Curatorr reads Jellyfin with the sign-in of the administrator who connected it, which ends when that account is removed or disabled, or the device is removed under Dashboard → Devices. Any Jellyfin administrator can sign in to Settings and connect it again: Settings → Connections → Jellyfin → Change.
- **Jellyfin with single sign-on.** Curatorr signs in to Jellyfin with a username and password, so it can't connect as an administrator who only signs in through a single sign-on plugin.
- **Going back to a backup.** Stop the container. In the data folder, delete `curatorr.db` with its `-wal` and `-shm` files, copy the one you want from `backups` (named after its day) to `curatorr.db`, and start the container again. Everything is then as it was that day, and the next sync catches up with Radarr and with Plex or Jellyfin. A backup holds the same sign-ins and keys as the database, so keep it as private.
- **Starting over.** Stop the container and delete `curatorr.db` (with its `-wal` and `-shm` files) from the data folder, and `backups` too if you don't want the old data back. Setup runs again on the next start.

## Contributing

Questions, bug reports and ideas are welcome [as issues](https://github.com/cosmin-sulita/curatorr/issues/new/choose), and so are pull requests. [ROADMAP.md](ROADMAP.md) lists what's planned and what isn't. [CONTRIBUTING.md](CONTRIBUTING.md) covers the development setup, the conventions and how to tune tags and ranking against your own library. Please report security problems privately, as [SECURITY.md](SECURITY.md) explains. To try it from source (Node 26):

```sh
npm install
npm run dev:demo   # API on :7979 with the demo library, UI on http://localhost:5173
```

To build the image yourself: `docker build -t curatorr .`

## License

[MIT](LICENSE)

Curatorr isn't affiliated with Radarr, Plex, Jellyfin, Seerr, Rotten Tomatoes, IMDb or TMDB. Ratings and artwork come from Radarr.
