import { genreById, tagMovie } from '@curatorr/shared';
import { diaryMovie } from './services/diary.ts';
import type { StoredMovie, Store } from './store.ts';

/**
 * Demo library used with --demo / CURATORR_DEMO=1 so the UI can be explored
 * without Radarr or Plex. Ratings are approximate and art is generated.
 */
type Fixture = [
  title: string,
  year: number,
  genres: string[],
  runtime: number,
  cert: string,
  rt: number | null,
  imdb: number,
  keywords: string[],
  overview: string,
];

const FIXTURES: Fixture[] = [
  ['The Dark Knight', 2008, ['Action', 'Crime', 'Drama', 'Thriller'], 152, 'PG-13', 94, 9.0, ['superhero', 'based on comic', 'vigilante', 'joker', 'dc comics', 'tense', 'dark'], 'Batman faces a chaos-loving criminal who pushes Gotham, and its masked protector, to their breaking point.'],
  ['Avengers: Endgame', 2019, ['Adventure', 'Science Fiction', 'Action'], 181, 'PG-13', 94, 8.4, ['superhero', 'marvel cinematic universe (mcu)', 'time travel', 'based on comic', 'epic', 'superhero team'], 'The surviving heroes regroup for one last, reality-bending attempt to undo a cosmic catastrophe.'],
  ['Spider-Man: Into the Spider-Verse', 2018, ['Animation', 'Action', 'Adventure', 'Science Fiction'], 117, 'PG', 97, 8.4, ['superhero', 'multiverse', 'parallel world', 'based on comic', 'teenager', 'playful'], 'A Brooklyn teen gains spider powers and teams up with spider-heroes from other dimensions.'],
  ['Logan', 2017, ['Action', 'Drama', 'Science Fiction'], 137, 'R', 93, 8.1, ['superhero', 'mutant', 'based on comic', 'road trip', 'dystopia', 'gritty', 'violence'], 'A weary, ageing mutant drives across a hostile near-future America to protect a girl with powers like his own.'],
  ['Mad Max: Fury Road', 2015, ['Action', 'Adventure', 'Science Fiction'], 120, 'R', 97, 8.1, ['post-apocalyptic future', 'dystopia', 'chase', 'desert', 'intense', 'survival'], 'In a scorched wasteland, a drifter and a rebel commander flee a tyrant in a relentless war-rig chase.'],
  ['John Wick', 2014, ['Action', 'Thriller'], 101, 'R', 86, 7.4, ['revenge', 'hitman', 'assassin', 'dog', 'violence', 'intense'], 'A retired assassin returns to the underworld he left behind after thugs take the last gift from his late wife.'],
  ['Mission: Impossible - Fallout', 2018, ['Action', 'Adventure', 'Thriller'], 147, 'PG-13', 97, 7.7, ['spy', 'espionage', 'secret agent', 'cia', 'race against time', 'suspenseful'], 'Ethan Hunt and his team race to recover stolen plutonium while being shadowed by a CIA enforcer.'],
  ['Die Hard', 1988, ['Action', 'Thriller'], 132, 'R', 94, 8.2, ['hostage', 'christmas', 'skyscraper', 'terrorist', 'police', 'suspenseful'], 'An off-duty cop fights his way through a Los Angeles tower taken over by thieves on Christmas Eve.'],
  ['The Raid', 2011, ['Action', 'Thriller', 'Crime'], 101, 'R', null, 7.6, ['martial arts', 'police', 'gang', 'violence', 'intense'], 'A SWAT team is trapped inside a tower block run by a ruthless crime lord and must fight floor by floor.'],
  ['Crouching Tiger, Hidden Dragon', 2000, ['Adventure', 'Drama', 'Action', 'Romance'], 120, 'PG-13', 98, 7.9, ['martial arts', 'wuxia', 'sword fight', 'forbidden love'], 'Two warriors pursue a stolen legendary sword and the gifted young noblewoman who took it.'],
  ['Inception', 2010, ['Action', 'Science Fiction', 'Adventure'], 148, 'PG-13', 87, 8.8, ['dream', 'heist', 'mind-bending', 'subconscious', 'complex', 'twist ending'], 'A thief who steals secrets from dreams is offered one last job: planting an idea instead.'],
  ['Interstellar', 2014, ['Adventure', 'Drama', 'Science Fiction'], 169, 'PG-13', 73, 8.7, ['space', 'astronaut', 'space travel', 'wormhole', 'father daughter relationship', 'epic', 'thought-provoking'], 'With Earth dying, a former pilot leads a mission through a wormhole in search of a new home.'],
  ['The Matrix', 1999, ['Action', 'Science Fiction'], 136, 'R', 83, 8.7, ['simulated reality', 'artificial intelligence (a.i.)', 'hacker', 'dystopia', 'martial arts', 'mind-bending'], 'A hacker discovers the world he knows is a simulation and joins the rebellion against its machine makers.'],
  ['Blade Runner 2049', 2017, ['Science Fiction', 'Drama'], 164, 'R', 88, 8.0, ['android', 'dystopia', 'neo-noir', 'artificial intelligence (a.i.)', 'cerebral', 'melancholy'], 'A replicant blade runner unearths a secret that could unravel what is left of society.'],
  ['Arrival', 2016, ['Drama', 'Science Fiction', 'Mystery'], 116, 'PG-13', 94, 7.9, ['alien', 'first contact', 'linguistics', 'nonlinear timeline', 'thought-provoking', 'grief'], 'A linguist races to understand mysterious visitors before global tensions boil over.'],
  ['Alien', 1979, ['Horror', 'Science Fiction'], 117, 'R', 93, 8.5, ['alien', 'spacecraft', 'space', 'creature', 'survival', 'suspenseful'], 'The crew of a commercial spaceship is hunted by a deadly lifeform they brought aboard.'],
  ['Back to the Future', 1985, ['Adventure', 'Comedy', 'Science Fiction'], 116, 'PG', 93, 8.5, ['time travel', 'time machine', 'teenager', 'high school', 'lighthearted'], 'A teenager accidentally travels back to 1955 and must make sure his parents fall in love.'],
  ['Ex Machina', 2015, ['Drama', 'Science Fiction'], 108, 'R', 92, 7.7, ['artificial intelligence (a.i.)', 'android', 'robot', 'psychological', 'twist ending', 'cerebral'], 'A programmer is invited to a remote estate to judge whether a humanoid AI is truly conscious.'],
  ['Edge of Tomorrow', 2014, ['Action', 'Science Fiction'], 113, 'PG-13', 91, 7.9, ['time loop', 'alien invasion', 'soldier', 'war', 'exciting'], 'An untested officer relives the same deadly battle against invaders, getting better each time.'],
  ['Dune: Part Two', 2024, ['Science Fiction', 'Adventure'], 167, 'PG-13', 92, 8.5, ['desert', 'epic', 'prophecy', 'revenge', 'war', 'space opera'], 'Paul Atreides unites with the Fremen to strike back at the empire that destroyed his family.'],
  ['Get Out', 2017, ['Mystery', 'Thriller', 'Horror'], 104, 'R', 98, 7.8, ['psychological thriller', 'hypnosis', 'satire', 'twist ending', 'suspenseful'], "A young man's weekend visit to his girlfriend's family turns into something far more sinister."],
  ['The Conjuring', 2013, ['Horror', 'Thriller'], 112, 'R', 86, 7.5, ['haunted house', 'demonic possession', 'exorcism', 'paranormal', 'based on true story', 'supernatural'], 'Paranormal investigators help a family terrorised by a dark presence in their farmhouse.'],
  ['Hereditary', 2018, ['Horror', 'Mystery', 'Thriller'], 127, 'R', 90, 7.3, ['grief', 'occult', 'supernatural', 'disturbing', 'family', 'dread', 'demon'], 'After a death in the family, a grieving household uncovers terrifying secrets about its ancestry.'],
  ['A Quiet Place', 2018, ['Horror', 'Drama', 'Science Fiction'], 91, 'PG-13', 96, 7.5, ['creature', 'survival', 'post-apocalyptic future', 'alien', 'family', 'suspenseful'], 'A family survives in silence, hiding from creatures that hunt by sound.'],
  ['Train to Busan', 2016, ['Horror', 'Thriller', 'Action'], 118, 'NR', 94, 7.6, ['zombie', 'zombie apocalypse', 'train', 'outbreak', 'survival', 'intense'], 'Passengers on a high-speed train fight for their lives as a zombie outbreak sweeps the country.'],
  ['Shaun of the Dead', 2004, ['Horror', 'Comedy'], 99, 'R', 92, 7.9, ['zombie', 'zombie apocalypse', 'friendship', 'pub', 'parody', 'hilarious'], 'A slacker tries to win back his girlfriend and save his mum during a zombie uprising.'],
  ['Scream', 1996, ['Horror', 'Mystery'], 111, 'R', 81, 7.4, ['slasher', 'masked killer', 'high school', 'whodunit', 'teenager', 'satire'], 'A masked killer who knows every horror movie rule stalks the teens of a small town.'],
  ['The Shining', 1980, ['Horror', 'Thriller'], 146, 'R', 83, 8.4, ['hotel', 'isolation', 'supernatural', 'ghost', 'insanity', 'psychological horror'], 'A writer becomes winter caretaker of an isolated hotel and slowly loses his grip on reality.'],
  ['What We Do in the Shadows', 2014, ['Comedy', 'Horror'], 86, 'R', 96, 7.7, ['vampire', 'mockumentary', 'flatmates', 'hilarious'], 'A documentary crew follows centuries-old vampire flatmates navigating modern Wellington.'],
  ['Let the Right One In', 2008, ['Drama', 'Horror', 'Romance'], 115, 'R', 98, 7.8, ['vampire', 'bullying', 'friendship', 'coming of age', 'melancholy'], 'A bullied boy forms a bond with the mysterious girl who has moved in next door.'],
  ['Paddington 2', 2017, ['Adventure', 'Comedy', 'Family'], 104, 'PG', 99, 7.8, ['talking animal', 'bear', 'heartwarming', 'prison', 'wholesome', 'whimsical'], 'Paddington takes on odd jobs to buy a special present, until it is stolen and he is framed.'],
  ['Superbad', 2007, ['Comedy'], 113, 'R', 88, 7.6, ['high school', 'teenager', 'friendship', 'party', 'coming of age', 'hilarious'], 'Two inseparable friends try to make the most of their last weeks of high school.'],
  ['The Grand Budapest Hotel', 2014, ['Comedy', 'Drama'], 100, 'R', 92, 8.1, ['hotel', 'whimsical', 'quirky', 'concierge', 'escape'], 'A legendary concierge and his lobby boy are swept into a caper over a priceless painting.'],
  ['Hot Fuzz', 2007, ['Crime', 'Action', 'Comedy'], 121, 'R', 91, 7.8, ['police', 'small town', 'buddy comedy', 'murder mystery', 'parody', 'hilarious'], "London's top cop is reassigned to a sleepy village where accidents keep happening."],
  ['Knives Out', 2019, ['Comedy', 'Crime', 'Mystery'], 130, 'PG-13', 97, 7.9, ['whodunit', 'murder mystery', 'detective', 'family', 'twist ending', 'witty'], 'A detective investigates the death of a wealthy crime novelist and his very suspicious family.'],
  ['The Princess Bride', 1987, ['Adventure', 'Family', 'Fantasy', 'Comedy', 'Romance'], 98, 'PG', 97, 8.0, ['fairy tale', 'princess', 'swashbuckler', 'true love', 'pirate', 'revenge', 'whimsical'], 'A farmhand-turned-pirate braves giants, swordsmen and royal schemers to rescue his true love.'],
  ['Groundhog Day', 1993, ['Romance', 'Fantasy', 'Drama', 'Comedy'], 101, 'PG', 94, 8.0, ['time loop', 'small town', 'falling in love', 'hilarious', 'philosophical'], 'A cynical weatherman finds himself living the same day over and over again.'],
  ['Crazy Rich Asians', 2018, ['Comedy', 'Romance', 'Drama'], 121, 'PG-13', 91, 6.9, ['romantic comedy', 'wedding', 'wealth', 'family', 'lighthearted'], "A professor travels to Singapore to meet her boyfriend's family, and learns they are astonishingly rich."],
  ["Ocean's Eleven", 2001, ['Thriller', 'Crime'], 116, 'PG-13', 83, 7.7, ['heist', 'casino', 'con artist', 'las vegas', 'robbery', 'playful'], 'A charming thief assembles a crew to rob three Las Vegas casinos in a single night.'],
  ['Baby Driver', 2017, ['Action', 'Crime'], 113, 'R', 92, 7.5, ['getaway driver', 'car chase', 'heist', 'music', 'robbery', 'exciting'], 'A young getaway driver who lives by his playlist is pulled into a doomed heist.'],
  ['Spirited Away', 2001, ['Animation', 'Family', 'Fantasy'], 125, 'PG', 96, 8.6, ['spirit', 'witch', 'magic', 'parallel world', 'coming of age', 'whimsical'], 'A girl wanders into a world of spirits and must work in a bathhouse to free her parents.'],
  ['Coco', 2017, ['Family', 'Animation', 'Fantasy', 'Music', 'Comedy', 'Adventure'], 105, 'PG', 97, 8.4, ['afterlife', 'music', 'musician', 'day of the dead', 'family relationships', 'heartwarming'], 'An aspiring musician crosses into the Land of the Dead to uncover his family history.'],
  ['Up', 2009, ['Animation', 'Comedy', 'Family', 'Adventure'], 96, 'PG', 98, 8.3, ['grief', 'talking animal', 'dog', 'old man', 'heartwarming', 'journey'], 'A widower ties thousands of balloons to his house and floats off, with a stowaway scout aboard.'],
  ['Toy Story', 1995, ['Animation', 'Adventure', 'Family', 'Comedy'], 81, 'G', 100, 8.3, ['toy', 'friendship', 'rivalry', 'heartwarming', 'playful'], "A pull-string cowboy feels threatened when a flashy space ranger becomes his kid's favourite toy."],
  ['How to Train Your Dragon', 2010, ['Fantasy', 'Adventure', 'Animation', 'Family'], 98, 'PG', 99, 8.1, ['dragon', 'viking', 'friendship', 'father son relationship', 'heartwarming'], 'A young Viking befriends the injured dragon he was supposed to slay.'],
  ['WALL-E', 2008, ['Animation', 'Family', 'Science Fiction'], 98, 'G', 95, 8.4, ['robot', 'space', 'dystopia', 'love', 'heartwarming'], 'A lonely trash-compacting robot follows a sleek probe on a journey across the galaxy.'],
  ['Finding Nemo', 2003, ['Animation', 'Family'], 100, 'G', 99, 8.2, ['fish', 'father son relationship', 'ocean', 'journey', 'talking animal', 'heartwarming'], 'An overprotective clownfish crosses the ocean to find his captured son.'],
  ['Shrek', 2001, ['Animation', 'Comedy', 'Fantasy', 'Adventure', 'Family'], 90, 'PG', 88, 7.9, ['fairy tale', 'ogre', 'princess', 'parody', 'hilarious'], 'A grumpy ogre agrees to rescue a princess so he can get his swamp back.'],
  ['The Godfather', 1972, ['Drama', 'Crime'], 175, 'R', 97, 9.2, ['mafia', 'crime family', 'organized crime', 'gangster', 'epic', 'violence'], 'The ageing patriarch of a crime dynasty hands control to his reluctant youngest son.'],
  ['Parasite', 2019, ['Comedy', 'Thriller', 'Drama'], 133, 'R', 99, 8.5, ['class differences', 'con artist', 'twist ending', 'dark comedy', 'satire', 'suspenseful'], 'A poor family schemes its way into the household of a wealthy one, with unexpected consequences.'],
  ['Se7en', 1995, ['Crime', 'Mystery', 'Thriller'], 127, 'R', 83, 8.6, ['serial killer', 'detective', 'police detective', 'dark', 'twist ending', 'disturbing'], 'Two detectives hunt a killer who stages his murders around the seven deadly sins.'],
  ['Gone Girl', 2014, ['Mystery', 'Thriller', 'Drama'], 149, 'R', 88, 8.1, ['missing person', 'marriage', 'unreliable narrator', 'twist ending', 'psychological thriller'], 'When his wife disappears, a husband becomes the prime suspect in a media frenzy.'],
  ['Prisoners', 2013, ['Drama', 'Thriller', 'Crime'], 153, 'R', 81, 8.1, ['kidnapping', 'detective', 'missing person', 'revenge', 'bleak', 'intense'], 'A desperate father takes matters into his own hands when his daughter goes missing.'],
  ['The Shawshank Redemption', 1994, ['Drama', 'Crime'], 142, 'R', 89, 9.3, ['prison', 'friendship', 'hope', 'escape', 'inspirational'], 'A banker sentenced to life finds friendship and quiet defiance over decades behind bars.'],
  ['Whiplash', 2014, ['Drama', 'Music'], 107, 'R', 94, 8.5, ['jazz', 'drummer', 'music', 'obsession', 'intense', 'mentor'], 'A young drummer is pushed to the edge by a ferociously demanding music instructor.'],
  ['Pulp Fiction', 1994, ['Thriller', 'Crime'], 154, 'R', 92, 8.9, ['hitman', 'gangster', 'nonlinear timeline', 'dark comedy', 'drugs', 'violence'], 'Hitmen, a boxer and a gangster\'s wife collide in interlocking tales of Los Angeles crime.'],
  ['Saving Private Ryan', 1998, ['Drama', 'History', 'War'], 169, 'R', 94, 8.6, ['world war ii', 'd-day', 'soldier', 'battle', 'brutal'], 'After D-Day, a squad of soldiers searches for a paratrooper whose brothers have been killed.'],
  ['1917', 2019, ['War', 'Drama'], 119, 'R', 88, 8.2, ['world war i', 'soldier', 'race against time', 'intense'], 'Two young soldiers cross enemy territory to deliver a message that could save 1,600 men.'],
  ['Gladiator', 2000, ['Action', 'Drama', 'Adventure'], 155, 'R', 80, 8.5, ['gladiator', 'roman empire', 'revenge', 'ancient rome', 'epic', 'battle'], 'A betrayed Roman general fights his way through the arena to avenge his family.'],
  ['The Lord of the Rings: The Fellowship of the Ring', 2001, ['Adventure', 'Fantasy', 'Action'], 179, 'PG-13', 92, 8.9, ['wizard', 'magic', 'elves', 'dwarf', 'quest', 'middle-earth (tolkien)', 'epic'], 'A hobbit sets out with an unlikely fellowship to destroy a ring of terrible power.'],
  ['Raiders of the Lost Ark', 1981, ['Adventure', 'Action'], 115, 'PG', 93, 8.4, ['archaeologist', 'treasure hunt', 'nazi', 'exciting', 'ancient'], 'An adventuring archaeologist races to find the Ark of the Covenant before the Nazis do.'],
  ['Pirates of the Caribbean: The Curse of the Black Pearl', 2003, ['Adventure', 'Fantasy', 'Action'], 143, 'PG-13', 80, 8.1, ['pirate', 'curse', 'treasure', 'swashbuckler', 'undead', 'playful'], 'A blacksmith teams up with an eccentric pirate to rescue a governor\'s daughter from cursed buccaneers.'],
  ['Jurassic Park', 1993, ['Adventure', 'Science Fiction'], 127, 'PG-13', 91, 8.2, ['dinosaur', 'theme park', 'genetic engineering', 'island', 'survival', 'suspenseful'], 'A theme park of cloned dinosaurs goes catastrophically wrong during a preview tour.'],
  ['Jaws', 1975, ['Horror', 'Thriller', 'Adventure'], 124, 'PG', 97, 8.1, ['shark attack', 'shark', 'beach', 'island', 'suspenseful', 'creature'], 'A police chief, a scientist and a grizzled fisherman hunt a great white terrorising a resort town.'],
  ['Rocky', 1976, ['Drama'], 120, 'PG', 93, 8.1, ['boxing', 'boxer', 'underdog', 'philadelphia', 'inspirational', 'sports'], 'A small-time boxer gets a once-in-a-lifetime shot at the heavyweight title.'],
  ['Ford v Ferrari', 2019, ['Drama', 'Action', 'History'], 152, 'PG-13', 92, 8.1, ['racing', 'race car driver', 'based on true story', 'car race', 'friendship'], 'A car designer and a hot-headed driver build a Ford to beat Ferrari at Le Mans.'],
  ['The Social Network', 2010, ['Drama'], 121, 'PG-13', 96, 7.8, ['based on true story', 'biography', 'lawsuit', 'college', 'friendship', 'computer'], 'The founding of a social network leaves its creator rich, famous and sued by his friends.'],
  ['Hidden Figures', 2016, ['Drama', 'History'], 127, 'PG', 93, 7.8, ['based on true story', 'nasa', 'space mission', 'racism', 'inspirational', 'mathematician'], 'Three brilliant Black mathematicians help NASA launch an astronaut into orbit.'],
  ['La La Land', 2016, ['Comedy', 'Drama', 'Romance', 'Music'], 128, 'PG-13', 91, 8.0, ['musical', 'jazz', 'los angeles', 'dream', 'love', 'bittersweet'], 'A jazz pianist and an aspiring actress fall in love while chasing their dreams in LA.'],
  ['Pride & Prejudice', 2005, ['Drama', 'Romance'], 129, 'PG', 87, 7.8, ['period drama', 'based on novel or book', '19th century', 'love', 'marriage', 'romance'], 'Sharp-witted Elizabeth Bennet spars with the proud, wealthy Mr Darcy.'],
  ['Before Sunrise', 1995, ['Drama', 'Romance'], 101, 'R', 100, 8.1, ['train', 'vienna', 'love at first sight', 'conversation', 'romance', 'tender'], 'Two strangers meet on a train and spend a single night walking and talking through Vienna.'],
  ['Free Solo', 2018, ['Documentary'], 100, 'PG-13', 97, 8.1, ['mountain climbing', 'rock climbing', 'biography', 'survival', 'intense'], 'A climber attempts to scale El Capitan without ropes or protection.'],
  ['Shutter Island', 2010, ['Drama', 'Thriller', 'Mystery'], 138, 'R', 68, 8.2, ['psychological thriller', 'insanity', 'twist ending', 'island', 'detective', 'mind-bending'], 'A US marshal investigates a disappearance at a hospital for the criminally insane.'],
  ['Memento', 2000, ['Mystery', 'Thriller'], 113, 'R', 93, 8.4, ['memory loss', 'nonlinear timeline', 'revenge', 'amnesia', 'twist ending', 'neo-noir'], 'A man who cannot form new memories hunts his wife\'s killer using notes and tattoos.'],
  ['Everything Everywhere All at Once', 2022, ['Action', 'Adventure', 'Science Fiction', 'Comedy'], 140, 'R', 94, 7.8, ['multiverse', 'parallel world', 'martial arts', 'mother daughter relationship', 'absurd', 'mind-bending'], 'An overwhelmed laundromat owner must connect with her parallel selves to save the multiverse.'],
  ['Home Alone', 1990, ['Comedy', 'Family'], 103, 'PG', 66, 7.7, ['christmas', 'burglar', 'home invasion', 'slapstick', 'holiday', 'family'], 'An eight-year-old left behind at Christmas defends his house against two bumbling burglars.'],
  ['Elf', 2003, ['Comedy', 'Family', 'Fantasy'], 97, 'PG', 85, 7.1, ['christmas', 'santa claus', 'elf', 'new york city', 'heartwarming', 'silly'], 'A human raised by elves at the North Pole travels to New York to find his real father.'],
  ['The Martian', 2015, ['Drama', 'Adventure', 'Science Fiction'], 144, 'PG-13', 91, 8.0, ['mars', 'stranded', 'survival', 'astronaut', 'space', 'hopeful'], 'An astronaut stranded on Mars uses his wits to survive until rescue is possible.'],
  ['Gravity', 2013, ['Science Fiction', 'Thriller', 'Drama'], 91, 'PG-13', 96, 7.7, ['space', 'astronaut', 'survival', 'space station', 'intense'], 'Two astronauts are left adrift after debris destroys their shuttle.'],
  ['Top Gun: Maverick', 2022, ['Action', 'Drama'], 131, 'PG-13', 96, 8.2, ['navy', 'fighter pilot', 'military', 'mentor', 'exciting'], 'A veteran test pilot trains a squad of young aviators for a near-impossible mission.'],
  // Sequels, appended so the ids above stay stable.
  ['Back to the Future Part II', 1989, ['Adventure', 'Comedy', 'Science Fiction'], 108, 'PG', 63, 7.8, ['time travel', 'time machine', 'alternate timeline', 'sequel', 'lighthearted'], "Marty and Doc jump to 2015 to save Marty's future children, and accidentally rewrite 1985."],
  ['Back to the Future Part III', 1990, ['Adventure', 'Comedy', 'Science Fiction', 'Western'], 118, 'PG', 79, 7.5, ['time travel', 'time machine', 'wild west', 'sequel', 'lighthearted'], 'Stranded in 1885, Doc needs Marty to get him home before an outlaw catches up with him.'],
  ['The Lord of the Rings: The Two Towers', 2002, ['Adventure', 'Fantasy', 'Action'], 179, 'PG-13', 95, 8.8, ['wizard', 'magic', 'elves', 'dwarf', 'battle', 'middle-earth (tolkien)', 'epic'], "The fellowship is broken, but its members fight on as Sauron's armies close in on Rohan."],
  ['The Lord of the Rings: The Return of the King', 2003, ['Adventure', 'Fantasy', 'Action'], 201, 'PG-13', 94, 9.0, ['wizard', 'magic', 'elves', 'battle', 'middle-earth (tolkien)', 'epic', 'quest'], 'The last battle for Middle-earth begins as Frodo and Sam near Mount Doom.'],
  ['John Wick: Chapter 2', 2017, ['Action', 'Thriller', 'Crime'], 122, 'R', 89, 7.4, ['hitman', 'assassin', 'revenge', 'sequel', 'violence', 'intense'], 'An old debt pulls John Wick back in, and a bounty on his head brings every assassin in the city.'],
  // Enough for the prison, family, politics and addiction themes and the Moving mood, appended for the same reason.
  ['Escape from Alcatraz', 1979, ['Drama', 'Thriller'], 112, 'PG', 96, 7.5, ['prison', 'alcatraz prison', 'prison escape', 'escape plan', 'based on true story', 'prison warden'], 'A hardened convict and two brothers plot the impossible: a break-out from the island prison of Alcatraz.'],
  ['Kramer vs. Kramer', 1979, ['Drama'], 105, 'PG', 88, 7.8, ['divorce', 'custody battle', 'single father', 'father son relationship', 'new york city', 'dramatic', 'compassionate'], 'When his wife walks out, a workaholic ad man learns to raise their son alone, until she sues for custody.'],
  ['Little Miss Sunshine', 2006, ['Comedy', 'Drama'], 101, 'R', 91, 7.8, ['dysfunctional family', 'road trip', 'beauty pageant', 'family relationships', 'van', 'quirky'], 'A family of misfits crams into a yellow VW van to get their daughter to a beauty pageant.'],
  ['The Royal Tenenbaums', 2001, ['Comedy', 'Drama'], 110, 'R', 81, 7.6, ['dysfunctional family', 'estranged father', 'family reunion', 'siblings', 'new york city', 'quirky'], 'An estranged father talks his way back into the lives of the former child prodigies he abandoned.'],
  ['Spotlight', 2015, ['Drama', 'History'], 129, 'R', 97, 8.1, ['journalism', 'investigative journalism', 'newspaper', 'boston', 'cover-up', 'based on true story'], "The Boston Globe's investigative team uncovers decades of abuse covered up by the Catholic Church."],
  ["All the President's Men", 1976, ['Drama', 'History', 'Thriller'], 138, 'PG', 94, 8.0, ['journalist', 'watergate scandal', 'newspaper', 'political scandal', 'based on true story', 'conspiracy'], 'Two Washington Post reporters follow a burglary all the way to the White House.'],
  ['Frost/Nixon', 2008, ['Drama', 'History'], 122, 'R', 93, 7.7, ['president', 'interview', 'journalist', 'television', 'watergate scandal', 'based on true story'], 'A British talk-show host bets everything on a series of TV interviews with a disgraced Richard Nixon.'],
  ['Another Round', 2020, ['Drama', 'Comedy'], 117, 'NR', 93, 7.7, ['alcohol', 'alcoholism', 'drunk', 'teacher', 'friendship', 'melancholy', 'experiment'], 'Four teachers test the theory that a constant level of alcohol in the blood will improve their lives.'],
  ['Flight', 2012, ['Drama'], 138, 'R', 78, 7.3, ['alcoholism', 'addiction', 'airplane crash', 'pilot', 'relapse', 'investigation'], 'An airline pilot is hailed a hero after a miraculous crash landing, until the investigation turns to him.'],
  ['A Star Is Born', 2018, ['Drama', 'Romance', 'Music'], 136, 'R', 90, 7.6, ['singer', 'musician', 'alcoholism', 'addiction', 'love', 'heartbreaking'], 'A fading country star discovers a young singer and falls in love as his own career unravels.'],
  ['The Notebook', 2004, ['Romance', 'Drama'], 123, 'PG-13', 53, 7.8, ['love', 'dementia', 'soulmates', 'sadness', 'tears', 'class differences'], 'An elderly man reads a woman with dementia the story of a summer romance her family tried to stop.'],
];

/** Demo sagas: [collection id, title, part, parts]. Parts not listed here aren't owned. */
const SAGAS: Record<string, [number, string, number, number]> = {
  'Back to the Future': [264, 'Back to the Future', 1, 3],
  'Back to the Future Part II': [264, 'Back to the Future', 2, 3],
  'Back to the Future Part III': [264, 'Back to the Future', 3, 3],
  'The Lord of the Rings: The Fellowship of the Ring': [119, 'The Lord of the Rings', 1, 3],
  'The Lord of the Rings: The Two Towers': [119, 'The Lord of the Rings', 2, 3],
  'The Lord of the Rings: The Return of the King': [119, 'The Lord of the Rings', 3, 3],
  'John Wick': [404609, 'John Wick', 1, 4],
  'John Wick: Chapter 2': [404609, 'John Wick', 2, 4],
  'Toy Story': [10194, 'Toy Story', 1, 4],
  'Avengers: Endgame': [86311, 'The Avengers', 4, 4],
};

/**
 * Watched and deleted from Radarr since, so they're only in the diary behind the year in review. Numbered from
 * `FIRST_GONE`, with room for more movies in the library.
 */
const GONE: Fixture[] = [
  ['Ratatouille', 2007, ['Animation', 'Comedy', 'Family'], 111, 'G', 96, 8.1, ['cooking', 'paris, france', 'rat', 'heartwarming', 'friendship'], 'A rat with a gift for cooking teams up with a kitchen boy in Paris.'],
  ['Sicario', 2015, ['Action', 'Crime', 'Thriller'], 121, 'R', 92, 7.6, ['drug cartel', 'fbi', 'tense', 'dark', 'suspenseful'], 'An FBI agent joins a shadowy task force fighting a cartel across the border.'],
  ['The Truman Show', 1998, ['Comedy', 'Drama'], 103, 'PG', 94, 8.2, ['satire', 'reality tv', 'escape', 'thought-provoking'], 'A man finds out that his whole life is a television show.'],
  ['Casino Royale', 2006, ['Action', 'Adventure', 'Thriller'], 144, 'PG-13', 94, 8.0, ['spy', 'poker', 'secret agent', 'suspenseful', 'intense'], 'On his first mission, James Bond plays a banker to terrorists for everything he has.'],
  ['Paddington', 2014, ['Comedy', 'Family', 'Adventure'], 95, 'PG', 97, 7.3, ['bear', 'london, england', 'heartwarming', 'playful'], 'A young bear from Peru looks for a home in London.'],
  ['Heat', 1995, ['Crime', 'Drama', 'Action'], 170, 'R', 88, 8.3, ['heist', 'detective', 'bank robbery', 'tense', 'intense'], 'A detective and a master thief find how much alike they are.'],
  ['Moonrise Kingdom', 2012, ['Comedy', 'Drama', 'Romance'], 94, 'PG-13', 93, 7.8, ['first love', 'summer camp', 'island', 'whimsical', 'coming of age'], 'Two twelve-year-olds run away together, and a whole island goes looking for them.'],
  ['Zodiac', 2007, ['Crime', 'Mystery', 'Thriller'], 157, 'R', 90, 7.7, ['serial killer', 'journalist', 'investigation', 'suspenseful', 'dark'], 'A cartoonist cannot let go of the killer who writes to the newspapers.'],
  ['The Incredibles', 2004, ['Animation', 'Action', 'Family'], 115, 'PG', 97, 8.0, ['superhero', 'family', 'secret identity', 'playful'], 'A family of retired superheroes is called back to work.'],
  ['About Time', 2013, ['Romance', 'Drama', 'Comedy'], 123, 'R', 70, 7.8, ['time travel', 'father son relationship', 'heartwarming', 'love'], 'A young man who can travel in time uses it to get the ordinary days right.'],
  ['Minority Report', 2002, ['Science Fiction', 'Action', 'Thriller'], 145, 'PG-13', 90, 7.6, ['future', 'dystopia', 'police', 'chase', 'suspenseful'], 'A policeman who arrests murderers before they kill is next on the list.'],
  ['Apollo 13', 1995, ['Drama', 'History', 'Adventure'], 140, 'PG', 96, 7.7, ['astronaut', 'nasa', 'based on true story', 'survival', 'tense'], 'Three astronauts and everyone on the ground try to get a broken ship home.'],
  ['No Country for Old Men', 2007, ['Crime', 'Thriller', 'Drama'], 122, 'R', 93, 8.2, ['hitman', 'texas', 'drug money', 'violence', 'dark', 'bleak'], 'A hunter takes a case of money, and a killer who never gives up comes after it.'],
  ['Klaus', 2019, ['Animation', 'Family', 'Comedy'], 96, 'PG', 95, 8.2, ['christmas', 'postman', 'friendship', 'heartwarming'], 'A lazy postman and a lonely toymaker bring Christmas to a town that only fights.'],
];
const FIRST_GONE = 901;

/** When Alex watched them, in days before the server started, and who watched along. */
const GONE_WATCHED: [title: string, daysAgo: number[], along?: string[]][] = [
  ['Ratatouille', [33, 171], ['Sam', 'Kids']],
  ['Sicario', [41]],
  ['The Truman Show', [55], ['Sam', 'Kids']],
  ['Casino Royale', [68]],
  ['Paddington', [76], ['Sam', 'Kids']],
  ['Heat', [97]],
  ['Moonrise Kingdom', [118], ['Sam']],
  ['Zodiac', [139]],
  ['The Incredibles', [153], ['Kids']],
  ['About Time', [196], ['Sam']],
  ['Minority Report', [223]],
  ['Apollo 13', [251], ['Sam', 'Kids']],
  ['No Country for Old Men', [288]],
  ['Klaus', [366], ['Sam', 'Kids']],
];
/** Those Alex said they loved. */
const GONE_LOVED = ['Ratatouille', 'Heat', 'About Time'];

const demoId = (title: string) => FIXTURES.findIndex((f) => f[0] === title) + 1;

const DAY = 24 * 60 * 60 * 1000;

/** Movies whose file arrived lately, in days before the server started, so picks show "Added … ago". */
const ARRIVED_DAYS_AGO: Record<string, number> = {
  'Dune: Part Two': 2,
  'Everything Everywhere All at Once': 6,
  'Top Gun: Maverick': 9,
  'The Martian': 12,
};

/** Demo Seerr requests: [profile, movie]. */
const DEMO_REQUESTS: [profile: string, title: string][] = [
  ['Alex', 'Dune: Part Two'],
  ['Alex', 'Everything Everywhere All at Once'],
  ['Sam', 'Knives Out'],
];
/** The requests were made this many days before the server started, which is when Radarr added them. */
const REQUESTED_DAYS_AGO = 30;

function demoMovies(now = Date.now(), fixtures = FIXTURES, firstId = 1): StoredMovie[] {
  const daysAgo = (days: number | undefined) => (days != null ? new Date(now - days * DAY).toISOString() : null);
  return fixtures.map(([title, year, genres, runtime, cert, rt, imdb, keywords, overview], i) => {
    const id = firstId + i;
    const saga = SAGAS[title];
    const arrivedDaysAgo = ARRIVED_DAYS_AGO[title];
    // A movie requested before its release was in Radarr weeks before its file arrived.
    const requested = arrivedDaysAgo != null && DEMO_REQUESTS.some(([, t]) => t === title);
    return {
      id,
      tmdbId: 100000 + id,
      imdbId: null,
      title,
      year,
      overview,
      runtime,
      certification: cert,
      genres,
      keywords,
      ...tagMovie({ genres, keywords, overview, runtime }),
      ratings: { rt, imdb, tmdb: Math.round((imdb - 0.3) * 10) / 10, metacritic: null },
      votes: null,
      posterUrl: `/api/demo/art/${id}/poster.svg`,
      fanartUrl: `/api/demo/art/${id}/fanart.svg`,
      posterPath: null,
      fanartPath: null,
      trailerId: null,
      plexRatingKey: null,
      plexSlug: null,
      plexGuid: null,
      jellyfinId: null,
      saga: saga ? { id: saga[0], title: saga[1], part: saga[2], parts: saga[3] } : null,
      addedAt: daysAgo(requested ? REQUESTED_DAYS_AGO : arrivedDaysAgo),
      arrivedAt: daysAgo(arrivedDaysAgo),
    };
  });
}

export function seedDemo(store: Store) {
  const now = Date.now();
  store.replaceMovies(demoMovies(now), now);
  if (store.profileRows({ includeHidden: true }).length === 0) {
    const alex = store.createLocalProfile('Alex', { admin: true });
    const sam = store.createLocalProfile('Sam');
    store.createLocalProfile('Kids', { restriction: 'older_kid' });
    // Watched over the past weeks, a week apart, so their taste counts from the start.
    const history = (titles: string[]) => titles.map((t, i) => ({ movieId: demoId(t), viewedAt: now - (i + 1) * 7 * DAY }));
    // And a year or more ago, two months apart, for Watch again.
    const longAgo = (titles: string[]) =>
      titles.map((t, i) => ({ movieId: demoId(t), viewedAt: now - (365 + i * 60) * DAY }));
    // Alex has started Back to the Future, so part II comes up as "Next in".
    store.replaceWatched(
      alex,
      [
        ...history(['The Dark Knight', 'Inception', 'The Godfather', 'Back to the Future']),
        ...longAgo(['Elf', 'Raiders of the Lost Ark', 'Jurassic Park', 'Jaws']),
      ],
      now,
    );
    store.replaceWatched(
      sam,
      [...history(['Paddington 2', 'Toy Story']), ...longAgo(['Elf', 'Raiders of the Lost Ark', 'Jurassic Park', 'Up'])],
      now,
    );
    // Saved with Watchlist these past days, for its shortcut. Both want Parasite, which leads theirs together.
    const save = (profileId: number, titles: string[]) =>
      titles.forEach((t, i) => store.addFeedback(profileId, demoId(t), 'later', now - (i + 3) * DAY));
    save(alex, ['The Grand Budapest Hotel', 'Parasite', 'Whiplash', 'Spirited Away']);
    save(sam, ['Parasite', 'Gladiator', 'Hidden Figures']);
    seedYear(store, alex, now);
  }
  // What each profile asked for in Seerr. Rebuilt every start, so older demo databases get them too.
  const profileIds = new Map(store.profileRows({ includeHidden: true }).map((p) => [p.name, p.id]));
  store.replaceRequests(
    DEMO_REQUESTS.flatMap(([name, title]) => {
      const profileId = profileIds.get(name);
      return profileId ? [{ profileId, movieId: demoId(title), requestedAt: now - REQUESTED_DAYS_AGO * DAY }] : [];
    }),
  );
  store.set('setupComplete', true);
  store.set('sync', { at: now, movies: FIXTURES.length, matched: 0, error: null });
}

/** A year of movies for the year in review, most of them no longer in the library. */
function seedYear(store: Store, alex: number, now: number) {
  const library = store.movies();
  const gone = demoMovies(now, GONE, FIRST_GONE);
  const byTitle = new Map(gone.map((m) => [m.title, m]));
  const profiles = store.profileRows();
  for (const { id } of profiles) store.startDiary(id, now - 2 * 365 * DAY);
  for (const [title, days, along = []] of GONE_WATCHED) {
    const m = byTitle.get(title)!;
    for (const { id } of profiles.filter((p) => p.id === alex || along.includes(p.name))) {
      for (const d of days) store.addToDiary(id, { tmdbId: m.tmdbId!, at: now - d * DAY, movie: diaryMovie(m) }, false);
    }
  }
  // What was said of a movie stays when it leaves the library, so these are in it for a moment.
  store.replaceMovies([...library, ...gone], now);
  for (const title of GONE_LOVED) store.addFeedback(alex, byTitle.get(title)!.id, 'loved', now - 30 * DAY);
  store.replaceMovies(library, now);
}

// ---------------------------------------------------------------------------
// Generated artwork
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 5);
}

export function demoArt(id: number, kind: 'poster' | 'fanart'): string | null {
  const fixture = FIXTURES[id - 1] ?? GONE[id - FIRST_GONE];
  if (!fixture) return null;
  const [title, year, genres] = fixture;
  const c1 = genreById.get(genres[0]!)?.color ?? '#4f46e5';
  const c2 = genreById.get(genres[1] ?? '')?.color ?? '#7c3aed';

  if (kind === 'fanart') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
  <defs>
    <radialGradient id="a" cx="25%" cy="30%" r="70%"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="#0b0d17"/></radialGradient>
    <radialGradient id="b" cx="80%" cy="75%" r="55%"><stop offset="0" stop-color="${c2}" stop-opacity=".85"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#a)"/>
  <rect width="1280" height="720" fill="url(#b)"/>
  <text x="1220" y="660" text-anchor="end" font-family="Inter,Arial,sans-serif" font-size="120" font-weight="800" fill="#fff" fill-opacity=".08">${year}</text>
</svg>`;
  }

  const lines = wrap(title.toUpperCase(), 13);
  const lineHeight = 58;
  const startY = 470 - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines
    .map((l, i) => `<tspan x="250" y="${startY + i * lineHeight}">${esc(l)}</tspan>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 750" width="500" height="750">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset=".35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></linearGradient>
  </defs>
  <rect width="500" height="750" fill="url(#g)"/>
  <circle cx="380" cy="170" r="190" fill="#fff" fill-opacity=".08"/>
  <circle cx="110" cy="260" r="120" fill="#fff" fill-opacity=".05"/>
  <rect width="500" height="750" fill="url(#s)"/>
  <text font-family="Inter,Arial,sans-serif" font-size="50" font-weight="800" fill="#fff" text-anchor="middle" letter-spacing="1">${tspans}</text>
  <text x="250" y="${startY + lines.length * lineHeight + 10}" font-family="Inter,Arial,sans-serif" font-size="26" fill="#fff" fill-opacity=".75" text-anchor="middle">${year}</text>
  <text x="250" y="715" font-family="Inter,Arial,sans-serif" font-size="16" letter-spacing="4" fill="#fff" fill-opacity=".45" text-anchor="middle">CURATORR DEMO</text>
</svg>`;
}
