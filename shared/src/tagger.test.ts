import { describe, expect, it } from 'vitest';
import { moodById, themeById } from './taxonomy.ts';
import { TAGGED_MOVIES } from './tagger.fixtures.ts';
import { TONE_KEYWORDS, explainTags, inVocabulary, keywordPhrases, tagMovie, type TaggableMovie } from './tagger.ts';

const base = { genres: [], keywords: [], overview: '', runtime: 110 };
const tagThemes = (movie: TaggableMovie) => tagMovie(movie).themes;
const tagMoods = (movie: TaggableMovie) => tagMovie(movie).moods;

describe('keywordPhrases', () => {
  it('yields the whole keyword and every word run', () => {
    expect([...keywordPhrases('Zombie Apocalypse')]).toEqual(['zombie apocalypse', 'zombie', 'apocalypse']);
  });

  it('reads non-breaking hyphens as plain ones', () => {
    expect(keywordPhrases('human\u2011animal bond')).toContain('human-animal bond');
  });

  it('knows which keywords the vocabulary covers', () => {
    expect(inVocabulary('zombie apocalypse')).toBe(true);
    expect(inVocabulary('new york city')).toBe(false);
    // A tone word isn't read inside a longer keyword, so the tagging report should list that keyword.
    expect(inVocabulary('tragic')).toBe(true);
    expect(inVocabulary('tragic hero')).toBe(false);
  });
});

describe('tagThemes', () => {
  it('tags from a single strong keyword', () => {
    expect(tagThemes({ ...base, keywords: ['superhero'] })).toHaveProperty('superheroes');
  });

  it('matches strong terms inside longer keywords', () => {
    const themes = tagThemes({ ...base, keywords: ['zombie apocalypse', 'shopping mall'] });
    expect(themes.zombies).toBeGreaterThanOrEqual(2);
    expect(themes).toHaveProperty('dystopia');
  });

  it('only lets weak keywords back up a stronger signal', () => {
    // Contagion's outbreak, virus and pandemic don't make a zombie movie.
    const contagion = { ...base, keywords: ['outbreak', 'virus', 'pandemic', 'epidemic'] };
    expect(tagThemes(contagion)).not.toHaveProperty('zombies');
    expect(tagThemes({ ...base, keywords: ['zombie', 'outbreak'] }).zombies).toBe(3);
  });

  it('counts a keyword once per theme, through its best term', () => {
    expect(explainTags({ ...base, keywords: ['computer hacker'] }).themes['ai-robots']?.score).toBe(1);
    expect(tagThemes({ ...base, keywords: ['based on true story'] })['true-story']).toBe(2);
  });

  it('counts a term once, however many keywords contain it', () => {
    expect(tagThemes({ ...base, keywords: ['heist', 'casino', 'casino owner'] }).heist).toBe(3);
  });

  it('ignores idioms a theme excludes, while other themes still read them', () => {
    expect(explainTags({ ...base, keywords: ['cat and mouse'] }).themes).not.toHaveProperty('animals');
    expect(tagThemes({ ...base, keywords: ['cold war', 'soldier'] }).war).toBe(2);
    expect(explainTags({ ...base, keywords: ['cold war'] }).themes.spies?.score).toBe(1);
    for (const keyword of ['post war', 'mob war', 'tug of war', 'toy soldier']) {
      expect(explainTags({ ...base, keywords: [keyword] }).themes, keyword).not.toHaveProperty('war');
    }
    for (const keyword of ["following one's dream", 'dream come true', 'dream house']) {
      expect(explainTags({ ...base, keywords: [keyword] }).themes, keyword).not.toHaveProperty('realities');
    }
    expect(tagThemes({ ...base, keywords: ['recurring dream'] })).toHaveProperty('realities');
  });

  it('only lets a missing person back up a detective story', () => {
    expect(tagThemes({ ...base, keywords: ['missing person'] })).not.toHaveProperty('whodunit');
    expect(tagThemes({ ...base, keywords: ['missing person', 'detective'] }).whodunit).toBe(3);
  });

  it('asks for more where one keyword is often a side detail', () => {
    expect(tagThemes({ ...base, keywords: ['dog'] })).not.toHaveProperty('animals');
    expect(tagThemes({ ...base, keywords: ['dog', 'police dog'] })).toHaveProperty('animals');
  });

  it('lets genres imply themes', () => {
    expect(tagThemes({ ...base, genres: ['Romance'] })).toHaveProperty('romance');
  });

  it("doesn't call every History movie a Historical Epic", () => {
    const history = { ...base, genres: ['History'] };
    expect(tagThemes(history)).not.toHaveProperty('historical');
    expect(tagThemes({ ...history, keywords: ['period drama'] })).not.toHaveProperty('historical');
    expect(tagThemes({ ...history, keywords: ['period drama', '19th century'] }).historical).toBe(3);
  });

  it('falls back to the overview when keywords are sparse or tag nothing', () => {
    const overview = 'A family moves into a house haunted by ghosts.';
    expect(tagThemes({ ...base, overview })).toHaveProperty('supernatural');
    const untagged = { ...base, overview, keywords: ['family', 'house', 'move', 'suburb', 'parents', 'kids'] };
    expect(tagThemes(untagged)).toHaveProperty('supernatural');
    expect(tagThemes({ ...untagged, keywords: [...untagged.keywords, 'heist'] })).not.toHaveProperty('supernatural');
  });

  it('reads the plot, not its idioms', () => {
    const plot = (overview: string) => tagThemes({ ...base, overview });
    for (const idiom of [
      'A detective haunted by the loss of his partner sets out for vengeance.',
      'A year later, their past comes back to haunt them.',
      'A waitress sets out to gain possession of a stolen artifact.',
      'After years on the run, she is forced to face her demons.',
      'A scientist demonstrates his invention to the army.',
    ]) {
      expect(plot(idiom), idiom).not.toHaveProperty('supernatural');
    }
    for (const haunting of [
      'A family moves into a haunted house.',
      'The woman believes her daughter is possessed.',
      "A priest investigates a young boy's terrifying possession.",
      'A newly dead couple seeks help from a deranged demon exorcist.',
    ]) {
      expect(plot(haunting), haunting).toHaveProperty('supernatural');
    }
  });

  it('tells a wish in the plot from a dream', () => {
    const plot = (overview: string) => tagThemes({ ...base, overview });
    for (const wish of [
      'A shy waitress with big dreams leaves her small town.',
      'Two dancers chase their dreams in New York.',
      'A clerk who dreams of becoming a singer enters a contest.',
      'He lands his dream job and meets the woman of his dreams.',
      'A wish on a star makes her dream come true.',
    ]) {
      expect(plot(wish), wish).not.toHaveProperty('realities');
    }
    for (const dream of [
      'A thief steals secrets from dreams.',
      "A killer returns in the dreams of his victims' children.",
      'A girl with big dreams wakes up trapped in a dream.',
    ]) {
      expect(plot(dream), dream).toHaveProperty('realities');
    }
  });

  it('scores more matching terms higher', () => {
    const one = tagThemes({ ...base, keywords: ['heist'] }).heist!;
    const two = tagThemes({ ...base, keywords: ['heist', 'bank robbery', 'con artist'] }).heist!;
    expect(two).toBeGreaterThan(one);
  });
});

describe('tagMoods', () => {
  it('treats a plain comedy as light', () => {
    expect(tagMoods({ ...base, genres: ['Comedy'] })).toHaveProperty('light');
  });

  it('never calls horror light', () => {
    expect(tagMoods({ ...base, genres: ['Comedy', 'Horror'], keywords: ['hilarious'] })).not.toHaveProperty('light');
  });

  it('uses TMDB tone keywords', () => {
    expect(tagMoods({ ...base, keywords: ['suspenseful'] })).toHaveProperty('edge');
    const twisty = { ...base, genres: ['Science Fiction'], keywords: ['twist ending'] };
    expect(tagMoods(twisty)).toHaveProperty('mind-bending');
  });

  it('reads a tone word as a whole keyword, not inside a longer one', () => {
    const thriller = { ...base, genres: ['Thriller'] };
    expect(explainTags({ ...thriller, keywords: ['dark'] }).moods.dark?.score).toBe(2.5);
    // Mad Max: Fury Road and The Dark Knight.
    for (const keyword of ['dark future', 'tragic hero']) {
      expect(explainTags({ ...thriller, keywords: [keyword] }).moods.dark?.score, keyword).toBe(0.5);
    }
    // Terms of their own still match, tone word or not.
    expect(tagMoods({ ...base, genres: ['Drama'], keywords: ['tragic love'] })).toHaveProperty('moving');
    expect(tagMoods({ ...base, genres: ['Drama'], keywords: ['romantic drama film'] })).toHaveProperty('moving');
  });

  it('ignores idioms a mood excludes', () => {
    // Each holds a word that counts by itself, like "dream" or "battle", and tagged a movie on its own or with a genre.
    const idioms: Record<string, string[]> = {
      'feel-good': ['toxic friendship'],
      edge: ['wild goose chase', 'fire escape'],
      dark: ['abuse of power', 'loss of virginity', 'suicide mission'],
      'mind-bending': ["following one's dream", 'cerebral palsy', 'class consciousness', 'psychological abuse'],
      epic: ['gun battle', 'urban legend', 'united kingdom'],
      moving: ['black widow'],
    };
    for (const [mood, keywords] of Object.entries(idioms)) {
      for (const keyword of keywords) {
        expect(explainTags({ ...base, keywords: [keyword] }).moods, keyword).not.toHaveProperty(mood);
      }
    }
    expect(tagMoods({ ...base, genres: ['Action'], keywords: ['epic battle'] })).toHaveProperty('epic');
    expect(tagMoods({ ...base, keywords: ['dream within a dream'] })).toHaveProperty('mind-bending');
  });

  it('leaves tone words to the moods: none is a theme term', () => {
    for (const { id, strong, weak = [] } of themeById.values()) {
      expect([...strong, ...weak].filter((term) => TONE_KEYWORDS.has(term)), id).toEqual([]);
    }
  });

  it('only lets cheerful tone words back up a genre lean', () => {
    // TMDB calls The Shawshank Redemption "amused".
    expect(tagMoods({ ...base, genres: ['Drama', 'Crime'], keywords: ['amused'] })).not.toHaveProperty('light');
    expect(tagMoods({ ...base, genres: ['Family'], keywords: ['amused'] })).toHaveProperty('light');
  });

  it('pulls family movies away from dark', () => {
    expect(tagMoods({ ...base, genres: ['Family', 'Animation'], keywords: ['grief'] })).not.toHaveProperty('dark');
  });

  it('gives long adventures an epic boost', () => {
    const quest = { ...base, genres: ['Adventure', 'Fantasy'], runtime: 178 };
    expect(tagMoods(quest)).toHaveProperty('epic');
    expect(tagMoods({ ...quest, runtime: 95 })).not.toHaveProperty('epic');
  });

  it('keeps very long movies out of light', () => {
    const comedy = { ...base, genres: ['Comedy'] };
    expect(tagMoods({ ...comedy, runtime: 165 })).not.toHaveProperty('light');
  });

  it('finds emotional dramas, but not in horror', () => {
    expect(tagMoods({ ...base, genres: ['Drama'], keywords: ['sadness'] })).toHaveProperty('moving');
    expect(tagMoods({ ...base, genres: ['Drama', 'Horror'], keywords: ['sadness'] })).not.toHaveProperty('moving');
  });
});

describe('explainTags', () => {
  it('names the keyword and term behind each tag', () => {
    const { themes } = explainTags({ ...base, keywords: ['zombie apocalypse'] });
    expect(themes.zombies?.evidence).toEqual([
      { source: 'keyword', term: 'zombie apocalypse', keyword: 'zombie apocalypse', weight: 2 },
    ]);
    expect(themes.dystopia?.evidence).toEqual([
      { source: 'keyword', term: 'apocalypse', keyword: 'zombie apocalypse', weight: 2 },
    ]);
  });

  it('keeps near misses, untagged', () => {
    expect(explainTags({ ...base, keywords: ['outbreak'] }).themes.zombies).toMatchObject({ score: 1, tagged: false });
  });
});

describe('real TMDB keywords', () => {
  it('only names themes and moods that exist', () => {
    for (const m of TAGGED_MOVIES) {
      const themes = [...(m.themes ?? []), ...(m.notThemes ?? [])];
      const moods = [...(m.moods ?? []), ...(m.notMoods ?? [])];
      for (const id of themes) expect(themeById.has(id), `${m.title}: ${id}`).toBe(true);
      for (const id of moods) expect(moodById.has(id), `${m.title}: ${id}`).toBe(true);
    }
  });

  it.each(TAGGED_MOVIES)('tags $title', (movie) => {
    const { themes, moods } = tagMovie(movie);
    for (const id of movie.themes ?? []) expect(themes, `theme ${id}`).toHaveProperty(id);
    for (const id of movie.notThemes ?? []) expect(themes, `no theme ${id}`).not.toHaveProperty(id);
    for (const id of movie.moods ?? []) expect(moods, `mood ${id}`).toHaveProperty(id);
    for (const id of movie.notMoods ?? []) expect(moods, `no mood ${id}`).not.toHaveProperty(id);
  });
});
