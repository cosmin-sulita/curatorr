# Roadmap

What could come to Curatorr next. Nothing here has a date, and plans can change. What's already out is in the [changelog](CHANGELOG.md).

Want to build one of these, or have another idea? [Open an issue](https://github.com/cosmin-sulita/curatorr/issues/new/choose) first, so we can agree on the approach.

## Next

- **"How was it?"** After someone watches a movie, Curatorr asks them: Loved it, Fine or Not for me. Right now every finished watch counts as one they liked, so even a movie they hated brings more like it.
- **"Ends at 23:40".** Beside the length, the pick says when the movie would be over if you started it now.
- **A Watchlist tile.** A shortcut on the first question, like Just arrived, to a pick from your watchlist, or from everyone's when you're watching together. Right now the Watchlist only ranks a movie higher.
- **"Something like this" on the pick itself.** Right now it's only in the menu of the posters under "Other good picks".

## After that

- **Watch again.** Movies you've seen can come back where they make sense:
  - on the Christmas and Halloween tiles, which by default leave out everything you've ever watched, yearly classics included;
  - on a tile of their own, for old favourites;
  - when you're watching together, if only some of you have seen it.

  "Never" still means never.
- **Never offer a genre.** Each person can rule out genres, like horror, from their own picks and from any group they're in.

## Maybe later

Ideas with no plan yet.

- **Decide from every phone.** When you're watching together, everyone swipes the same shortlist on their own phone, and the first movie you all like wins.
- **"Which have you seen?"** Someone new taps the posters of movies they've already seen, so those don't fill their first evenings. Reading a Letterboxd export could do the same.
- **"What's wrong with these?"** After a few passes, say what's wrong (too long, too heavy, too old) and get different picks.
- **Play on the TV.** Start the pick on a TV that has Jellyfin open. Jellyfin only: as far as we know, Plex has no supported way to do this.
- **"Why isn't this offered?"** Search for a movie in Settings and see what keeps it out of each person's picks.
- **4K, HDR and languages.** Ask for a movie in 4K or HDR, or in a certain language.
- **Year in review.** What you watched, your top moods and who you watched with.
- **Tonight's pick on a dashboard.** A private address that Home Assistant or Homepage can read it from.

## Not planned

- **TV series.** Curatorr answers one question: which movie to watch tonight. Series would need different ones.
- **Emby.** Curatorr works with Plex and Jellyfin.
- **Translations.** The app stays in English for now.
- **"Your request has arrived" notifications.** Seerr already sends those.
- **Anything that needs another API key.** Radarr and your media server already give Curatorr what it needs.
