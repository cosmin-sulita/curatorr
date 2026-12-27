// Uses a running demo in a real browser, on a phone's screen: from "Who's watching?" to "How was it?", a pick, Not
// tonight, Undo, Something like this, Back, "Which have you seen?", the year in review, deciding with a second phone, and
// without a connection. Fails on anything the browser complains about too, such as the Content-Security-Policy.
//   node .github/scripts/browser-check.mjs http://localhost:7979
// It takes the Chrome that's installed; BROWSER=msedge takes Edge instead.
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import { chromium } from 'playwright-core';

const at = process.argv[2] ?? 'http://localhost:7979';
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome' });
const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
    'Version/18.0 Mobile/15E148 Safari/604.1',
};
const complaints = [];
let offline = false;
/** Someone's phone, with cookies of its own. */
const turnOn = async () => {
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on('pageerror', (err) => complaints.push(String(err)));
  page.on('console', (message) => {
    // Without a connection, the browser logs each request it couldn't send.
    if (message.type() === 'error' && !(offline && message.text().includes('net::ERR_'))) complaints.push(message.text());
  });
  // What's new opens over the first pick, when the latest releases have news.
  await page.addLocatorHandler(button('Got it', page), (gotIt) => gotIt.tap());
  return page;
};

/** On Alex's phone, unless it says `on` which. */
const button = (name, on = page) => on.getByRole('button', { name }).locator('visible=true').first();
/** A screen's buttons ignore taps for 300 ms after it changes, and so do a pick's after each one. */
const settle = () => page.waitForTimeout(400);
const tap = async (name, on = page) => {
  await settle();
  await button(name, on).tap();
};
const page = await turnOn();
const title = page.getByRole('heading', { level: 1 });
const titleIs = (text, options) => page.getByRole('heading', { level: 1, name: text, exact: true }).waitFor(options);
const step = async (name, run) => {
  await run();
  console.log(`✓ ${name}`);
};

try {
  await step('opens on "Who\'s watching?" and picks a profile', async () => {
    await page.goto(at);
    await tap('Alex');
    await titleIs('What kind of movie tonight?');
  });

  await step('says how the movie Alex watched last was, and Undo asks again', async () => {
    const asked = page.getByRole('group', { name: 'How was The Dark Knight?' });
    await asked.waitFor();
    await tap('Loved it');
    await asked.waitFor({ state: 'detached' });
    await tap('Undo');
    await asked.waitFor();
    await tap("Don't ask about The Dark Knight");
    await asked.waitFor({ state: 'detached' });
  });

  await step('answers the questions up to a pick', async () => {
    await tap(/^Drama/);
    // However many questions Drama has left, no preference on each of them ends on a pick.
    await page.waitForURL(/\/(ask\/(?!genre)|pick)/);
    while (!new URL(page.url()).pathname.startsWith('/pick')) {
      const question = page.url();
      await tap(/any|surprise|doesn't matter|no preference/i);
      await page.waitForURL((url) => url.href !== question);
    }
    await button('Not tonight').waitFor();
  });

  await step('Not tonight shows another movie, and Undo brings the first one back', async () => {
    const first = await title.innerText();
    await tap('Not tonight');
    await page.waitForFunction((was) => document.querySelector('h1')?.innerText !== was, first);
    await tap('Undo');
    await titleIs(first);
  });

  await step('Something like this opens picks like it, and Back returns to it', async () => {
    const first = await title.innerText();
    await tap('Something like this');
    await page.waitForURL(/like=\d+/);
    await page.getByText(`like ${first}`).first().waitFor();
    await settle();
    await page.goBack();
    await titleIs(first);
  });

  await step("What's wrong with these? brings other picks, and Back returns to the ones before", async () => {
    const before = page.url();
    const wrong = button("What's wrong with these?");
    // It comes after three passes, or a few more on an evening when those three had nothing in common.
    for (let passes = 0; passes < 3 || (passes < 10 && !(await wrong.isVisible())); passes++) {
      const was = await title.innerText();
      await tap('Not tonight');
      await page.waitForFunction((t) => document.querySelector('h1')?.innerText !== t, was);
      await settle();
    }
    await tap("What's wrong with these?");
    await tap(/^Too (long|heavy|old)/);
    await page.waitForURL(/[?&](under|heavy|from)=/);
    await button('Not tonight').waitFor();
    await settle();
    await page.goBack();
    await page.waitForURL((url) => url.href === before);
    await button('Not tonight').waitFor();
  });

  await step('Back returns to the questions', async () => {
    await settle();
    await page.goBack();
    await page.waitForURL(/\/ask\//);
    await title.waitFor();
  });

  await step('ticks a movie Alex has seen, which Settings then lists', async () => {
    const seenIt = (says) => page.getByRole('link', { name: new RegExp(`^Seen it.*${says}`) });
    const question = page.url();
    await page.goto(`${at}/settings`);
    await settle();
    await seenIt('Tick the movies').tap();
    await titleIs('Which have you seen?');
    await page.locator('li button').first().waitFor();
    await settle();
    await page.locator('li button').first().tap();
    await tap('Done, 1 ticked');
    await seenIt('1 movie').waitFor();
    await page.goto(question);
    await title.waitFor();
  });

  await step("goes through Alex's year in review, and closes it", async () => {
    const question = page.url();
    await page.goto(`${at}/settings`);
    await settle();
    await page.getByRole('link', { name: /^Year in review/ }).tap();
    await page.getByRole('heading', { level: 1, name: /^Alex's 20/ }).waitFor();
    for (let cards = 1; !(await button('Done').isVisible()); cards++) {
      assert(cards < 10, "The story doesn't end");
      await tap('Next');
    }
    // It ends on a ticket with the year in short.
    await page.getByRole('region', { name: /in short$/ }).getByText('Watched with').waitFor();
    await tap('Done');
    await titleIs('Settings');
    await page.goto(question);
    await title.waitFor();
  });

  await step('decides with Sam, each on their own phone', async () => {
    const question = page.url();
    await page.goto(`${at}/profiles`);
    await tap('Watching together');
    await tap(/^Sam/);
    await tap(/^Start with/);
    await titleIs('What kind of movie tonight?');
    await tap('Surprise me');
    await tap('Decide from every phone');
    await titleIs("Who's in?");

    const sams = await turnOn();
    await sams.goto(at);
    await tap('Sam', sams);
    await sams.getByRole('dialog', { name: 'Alex is picking a movie with you' }).waitFor();
    await tap('Join', sams);
    await sams.getByText(/^1 of/).waitFor();
    await tap("I'd watch it", sams);
    await page.getByText(/^1 of/).waitFor();
    await tap("I'd watch it");
    for (const each of [page, sams]) await each.getByText('You all like this one').waitFor();
    await sams.context().close();
    await page.goto(question);
    await title.waitFor();
  });

  await step('opens without a connection, says so, and carries on once it is back', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The service worker answers from the next load on.
    await page.reload();
    const question = await title.innerText();
    offline = true;
    await page.context().setOffline(true);
    await page.reload();
    await page.getByText("Can't reach Curatorr").first().waitFor();
    await page.context().setOffline(false);
    // It tries again by itself, every ten seconds at the latest.
    await titleIs(question, { timeout: 15_000 });
    offline = false;
  });

  assert.deepEqual(complaints, [], 'The browser complained');
} catch (err) {
  console.error(`::error::The app failed in the browser at ${page.url()}: ${stripVTControlCharacters(err.message)}`);
  if (complaints.length) console.error(`The browser said:\n${complaints.join('\n')}`);
  console.error(`On screen:\n${await page.locator('body').innerText().catch(() => '(nothing)')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
