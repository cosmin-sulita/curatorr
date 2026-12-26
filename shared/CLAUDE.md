# shared/

Pure, unit-tested logic used by both sides, consumed as TypeScript source (no build step). Paths start from `shared/src/` or the repo root, and a file named without its folder can be deeper. The commands, the feedback model and the rules for commits and releases are in the root [CLAUDE.md](../CLAUDE.md). So is how to measure a change to the vocabulary or the ranking with `npm run tags` and `npm run eval`.

- `taxonomy.ts`: the genre, theme, mood and time vocabulary, the first question's shortcuts (`SHELVES`: `JUST_ARRIVED` and the `SEASONS`), plus wizard constants (`STEP_ORDER`, `MIN_OPTION_COUNT = 3`, and the answers `NO_PREFERENCE` and `SAGA_TIME`). The picks routes refuse an answer that isn't in the vocabulary (400), as they do an unknown shortcut.
- `tagger.ts`: turns TMDB genres, keywords and overview into themes and moods. `explainTags` keeps the evidence behind each tag.
  - Each keyword counts once per tag, through its best term, and each term counts once.
  - Weak terms only back up a strong term, an implying genre or the plot (for moods: a genre lean, a strong term or the runtime bonus). TMDB's tone words (amused, hopeful…) are weak for Light & Fun and Feel-Good because they're noisy.
  - Per-tag `exclude` lists stop idioms ("cat and mouse" isn't Animals), and `overviewExclude` does the same for the plot ("haunted by his past" isn't Supernatural); some themes need two signals (`threshold: 3`).
  - `tagger.fixtures.ts` holds real movies with clear-cut expected tags. Keep it passing and add a case when you fix a mis-tag.
- `scoring.ts` gathers the picking modules: `clock.ts` (`pickingDay`, `dayStart`, `daysBefore`: local hours, so the nights the clocks change turn over at 4 am too), `quality.ts`, `eligibility.ts` (`eligibleMovies`), `criteria.ts`, `shelves.ts` (shortcuts and seasons), `personal.ts` (skips, shown, wanted, arrivals, jitter), `tastePoints.ts`, `ranking.ts` (`rankMovies`) and `facets.ts` (`wizardOptions`: counts, images, and the `skip` rule for questions with no real choice or once the picks can show every movie left). `rankMovies` starts from the quality score and adds:
  - the theme/mood bonus, taste points (`tastePoints`) and the new-arrival bonus (`arrivalTime`: the file's `arrivedAt`, else `addedAt`);
  - skip and showing penalties, the watchlist and request bonuses and the next-saga bonus;
  - a jitter seeded per profile per day.
  - What the profile wants (the request or watchlist bonus, the new-arrival bonus, the next-saga bonus) counts `WANTED_WEIGHT` (1.5) times its bonus in these picks: replayed watches favoured those far more than the same points of rating (decided with the maintainer). `rankSimilar` adds them as they are.
  - For "Surprise me" (no answers, `isSurprise`), `surpriseOrder` then deals the ten best in an order drawn per profile per evening. `rankMovies` itself leaves `{}` in rank order; `recommendFor` and `npm run eval` apply the draw.
  - **Shortcuts** (`Criteria.shelf`): `matchesShelf` keeps a shortcut's movies, ranked as usual and not shuffled.
    - Given `now`, `wizardOptions` returns them as `shelves` on the genre step. `npm run eval` reports each as a row of its own.
    - **Just arrived** (`'new'`) is the movies that arrived in the last `JUST_ARRIVED_DAYS` (30), by `arrivalTime`. Its tile needs at least 3 of them and at most half of the pool, so a library imported last week isn't all "new". Every pick on it says when it arrived.
    - **Seasons** (`SEASONS`):
      - **Halloween** is October and **Christmas** is December, by `pickingDay`, so the last night lasts until 4 am (`seasonFor`).
      - A season has keywords that set a movie on the holiday itself (found inside longer keywords through `keywordPhrases`), plus genres and themes that fit it. Each theme has the tag score it counts from. Halloween is Horror, Vampires, Zombies, and Supernatural from score 4, since one keyword is as often a family movie's (Coco led the demo's Halloween; decided with the maintainer); Monsters is left out because of its sharks and kaiju.
      - Keyword matches get `SEASON_BONUS` (5) and the season's chip.
      - The tile needs at least 3 movies, with no half rule.
    - **Sagas:** a new sequel still brings in its unwatched first part, as answers do. On a season, the first part must fit the season too.
- `taste.ts`: a profile's taste vector, summed from the `similar.ts` signatures of what it watched (compared with the same `cosine`, but without its floor for short signatures, which measured no better): media server watches and `accepted` count fully, `seen` 0.3, with a 60-day half-life. Confidence grows with history and is 0 without any. Only events before the day's 4 am turnover (`dayStart`) count, so an evening's picks don't move. A movie started and given up on can still be picked, so `affinity` leaves its own part out. Its "Because … watched" (`because`) only names movies everyone picking may see (`explainable`, from `picking`'s limits).
  - "Seen it" marks the movie watched on the media server too, and the next sync reads that back as a watch. `seenEchoes` spots it (the mark changed the server, `serverSynced`, and the watch is dated within 10 minutes of it), and it counts as the mark. `npm run eval` doesn't replay it either.
- `similar.ts`: "Something like…". `rankSimilar` ranks eligible movies by cosine similarity to a liked movie (keywords weighted by rarity, plus themes, moods and genres). It reuses `personalAdjustment` from `personal.ts`, but not taste.
  - TMDB's tone words (`TONE_KEYWORDS`: absurd, suspenseful…) don't count as keywords, here or in taste: contributors add them unevenly, and the moods cover them.
  - A signature shorter than a typical movie's (`typicalNorm`, the library's median) counts as that long in `cosine`, so movies with few keywords don't crowd every list.
  - Likeness is scored against the closest match (`SIMILARITY_POINTS * sim / best`), so the rating and `personalAdjustment` only reorder movies about as alike, except a pick passed over on several evenings, whose shown penalty keeps growing.
- `sagas.ts`: collection ordering. `picking` only counts the parts everyone picking can be offered, so a part held back by limits, missing from the media server or marked Never doesn't hold back the parts after it.
- `changelog.ts`: parses CHANGELOG.md for the What's new popup.
