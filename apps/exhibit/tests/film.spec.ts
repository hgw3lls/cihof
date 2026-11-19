import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';
import { begin, openStory } from './visit.ts';

/**
 * Film playback, exercised with a synthetic fixture.
 *
 * No real film is publishable: all 93 holdings are withheld on rights,
 * captions and transcript. Testing against a fixture is what lets the player be
 * finished and verified before a reviewer clears anything, and the fixture is
 * injected per test so it can never reach an artifact.
 */
const fixtureRoot = fileURLToPath(new URL('./fixtures/media', import.meta.url));
const person = 'alex-machaskee-2010';

const fixtureFilm = {
  id: 'fixture-film',
  source: { kind: 'local-file', src: '/media/videos/__fixture__/chronology-test.mp4' },
  poster: '/media/videos/__fixture__/chronology-test.png',
  captions: '/media/videos/__fixture__/chronology-test.en.vtt',
  transcript: '/media/videos/__fixture__/chronology-test.transcript.txt',
  durationSeconds: 4,
};

/**
 * Serves a file the way the display's own server does (apps/exhibit/kiosk/
 * server.mjs), answering byte ranges. Without them a browser cannot seek in
 * the film, which is what a start time and "Back 10 s" both do.
 */
async function fulfillWithRanges(route: Route, path: string, contentType: string) {
  const body = readFileSync(path);
  const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
  if (!range) {
    return route.fulfill({ status: 200, contentType, body, headers: { 'Accept-Ranges': 'bytes' } });
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  return route.fulfill({
    status: 206,
    contentType,
    body: body.subarray(start, end + 1),
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` },
  });
}

async function withFixtureFilm(page: Page, failures: { video?: boolean; transcript?: boolean } = {}, film: object = fixtureFilm) {
  await page.route('**/data/exhibit.json', async (route) => {
    const bundle = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...bundle,
        people: bundle.people.map((entry: { id: string }) =>
          entry.id === person ? { ...entry, films: [film] } : entry),
      },
    });
  });

  await page.route('**/__fixture__/chronology-test.mp4', (route) => failures.video
    ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'unavailable' })
    : fulfillWithRanges(route, `${fixtureRoot}/chronology-test.mp4`, 'video/mp4'));
  await page.route('**/__fixture__/chronology-test.png', (route) =>
    route.fulfill({ path: `${fixtureRoot}/chronology-test.png`, contentType: 'image/png' }));
  await page.route('**/__fixture__/chronology-test.en.vtt', (route) =>
    route.fulfill({ path: `${fixtureRoot}/chronology-test.en.vtt`, contentType: 'text/vtt' }));
  await page.route('**/__fixture__/chronology-test.transcript.txt', (route) => failures.transcript
    ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'unavailable' })
    : route.fulfill({ path: `${fixtureRoot}/chronology-test.transcript.txt`, contentType: 'text/plain' }));
}

async function openFilm(page: Page, address = '.') {
  await begin(page, address);
  await openStory(page, 'Alex Machaskee');
  await page.locator('dialog.record').getByRole('button', { name: 'Watch the film' }).click();
  await expect(page.locator('.film')).toBeVisible();
}

test('a cleared film plays, with captions and a transcript', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page);

  const state = await page.evaluate(async () => {
    const video = document.querySelector('video')!;
    await video.play();
    await new Promise((r) => setTimeout(r, 700));
    return {
      played: video.currentTime > 0,
      paused: video.paused,
      captionTracks: video.textTracks.length,
      captionKind: video.textTracks[0]?.kind,
    };
  });

  expect(state.played, 'the film actually advances').toBe(true);
  expect(state.paused).toBe(false);
  expect(state.captionTracks).toBe(1);
  expect(state.captionKind).toBe('captions');

  // The transcript is present without opening anything.
  await expect(page.locator('.film__transcript p').first()).not.toBeEmpty();
});

test('a film that will not load still gives the visitor the words', async ({ page }) => {
  await withFixtureFilm(page, { video: true });
  await openFilm(page);

  await expect(page.locator('.film__problem').first()).toContainText('could not be played');
  await expect(page.locator('.film__transcript p').first()).not.toBeEmpty();
});

test('a missing transcript is stated rather than left blank', async ({ page }) => {
  await withFixtureFilm(page, { transcript: true });
  await openFilm(page);
  await expect(page.locator('.film__transcript')).toContainText('could not be loaded');
});

test('closing a film stops it and returns focus to the record', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page);
  await page.evaluate(() => document.querySelector('video')!.play());
  await page.getByRole('button', { name: 'Close film' }).click();

  await expect(page.locator('.film')).toHaveCount(0);
  // Audio must not outlive the panel.
  expect(await page.evaluate(() => document.querySelectorAll('video').length)).toBe(0);
  await expect(page.locator('.record')).toBeVisible();
});

test('a paused film does not hold the display open', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page);

  // The test build uses a short idle. A paused film must not defeat it.
  await page.evaluate(async () => {
    const video = document.querySelector('video')!;
    await video.play();
    await new Promise((r) => setTimeout(r, 400));
    video.pause();
  });

  await expect(page.locator('.warning')).toBeVisible({ timeout: 15_000 });
});

test('every published film carries the things that make it usable', async ({ page }) => {
  // This replaces an assertion that no film was published at all, which was
  // true until the rights, captions and transcripts were cleared. The rule it
  // was really protecting survives: nothing reaches a visitor without the
  // captions and transcript that let everyone follow it.
  await page.goto('.');
  const published = await page.evaluate(async () => {
    const bundle = await (await fetch('data/exhibit.json')).json();
    const films: Record<string, unknown>[] = bundle.people
      .flatMap((person: { films: Record<string, unknown>[] }) => person.films);
    return {
      count: films.length,
      held: bundle.filmReport.held,
      withoutCaptions: films.filter((film) => !film['captions']).length,
      withoutTranscript: films.filter((film) => !film['transcript']).length,
      withoutPoster: films.filter((film) => !film['poster']).length,
      withoutSource: films.filter((film) => !film['source']).length,
    };
  });

  expect(published.count, 'the cleared holdings are published').toBe(93);
  expect(published.held, 'and nothing is left withheld').toBe(0);
  expect(published.withoutCaptions).toBe(0);
  expect(published.withoutTranscript).toBe(0);
  expect(published.withoutPoster).toBe(0);
  expect(published.withoutSource).toBe(0);
});

test('a film served from the channel plays there and says whose captions those are', async ({ page }) => {
  // The public build has no local MP4 to serve, so it publishes the embed.
  // An iframe cannot be given our reviewed caption track, and the visitor is
  // told so rather than left to assume the captions were checked.
  await page.route('**/data/exhibit.json', async (route) => {
    const bundle = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...bundle,
        people: bundle.people.map((entry: { id: string }) => entry.id === person
          ? { ...entry, films: [{ ...fixtureFilm, source: { kind: 'youtube', videoId: 'abc123', embedUrl: 'https://www.youtube-nocookie.com/embed/abc123' } }] }
          : entry),
      },
    });
  });
  await page.route('**/__fixture__/chronology-test.transcript.txt', (route) =>
    route.fulfill({ path: `${fixtureRoot}/chronology-test.transcript.txt`, contentType: 'text/plain' }));
  await page.route('https://www.youtube-nocookie.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>stand-in for the channel player</p>' }));

  await openFilm(page);
  const frame = page.locator('.film__embed iframe');
  await expect(frame).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/abc123');
  await expect(page.locator('.film__note')).toContainText('own captions');
  await expect(page.locator('.film video')).toHaveCount(0);
  // The channel's player has its own captions, so neither the transcript nor
  // our caption control is offered beside it.
  await expect(page.locator('.film__transcript')).toHaveCount(0);
  await expect(page.locator('.film__captions')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /transcript/i })).toHaveCount(0);
});

test('a film with no usable source falls through to the words', async ({ page }) => {
  await page.route('**/data/exhibit.json', async (route) => {
    const bundle = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...bundle,
        people: bundle.people.map((entry: { id: string }) => entry.id === person
          ? { ...entry, films: [{ ...fixtureFilm, source: { kind: 'local-file', src: '' } }] }
          : entry),
      },
    });
  });
  await page.route('**/__fixture__/chronology-test.transcript.txt', (route) =>
    route.fulfill({ path: `${fixtureRoot}/chronology-test.transcript.txt`, contentType: 'text/plain' }));

  await openFilm(page);
  await expect(page.locator('.film__problem')).toBeVisible();
  await expect(page.locator('.film__transcript')).toContainText('chronology');
});

test('a ceremony film opens at the chosen person\'s part, and can go back to the beginning', async ({ page }) => {
  await withFixtureFilm(page, {}, { ...fixtureFilm, startSeconds: 2 });
  await openFilm(page);
  await expect(page.locator('.film__header span')).toHaveText('Film · from their part of the ceremony');
  const video = page.locator('.film video');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'From the beginning' }).click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeLessThan(1);
});

test('a film with no start opens at the beginning and offers no "from the beginning"', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page);
  await expect(page.locator('.film__header span')).toHaveText('Film · 0:04');
  await expect(page.getByRole('button', { name: 'From the beginning' })).toHaveCount(0);
  // One film: nothing to choose between.
  await expect(page.getByRole('button', { name: /films$/ })).toHaveCount(0);
});

test('a person with several films has them listed beside the screen, and the list stays as it was left', async ({ page }) => {
  const second = { ...fixtureFilm, id: 'fixture-film-2', durationSeconds: 130 };
  await withFixtureFilm(page, {}, fixtureFilm);
  await page.route('**/data/exhibit.json', async (route) => {
    const bundle = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...bundle, people: bundle.people.map((entry: { id: string }) => (entry.id === person ? { ...entry, films: [fixtureFilm, second] } : entry)) },
    });
  });
  await begin(page);
  await openStory(page, 'Alex Machaskee');
  await page.locator('dialog.record').getByRole('button', { name: 'Watch 2 films' }).click();

  const list = page.getByRole('complementary', { name: 'Films' });
  await expect(list.locator('.film__list-title')).toHaveText('2 films · 1 of 2');
  await expect(list.locator('[aria-current] .film__state')).toHaveText('Selected');
  await expect(list.locator('.film__item-title')).toHaveText(['A 1-minute film', 'A 2-minute film']);

  await list.locator('li').nth(1).getByRole('button').click();
  await expect(list.locator('.film__list-title')).toHaveText('2 films · 2 of 2');
  await expect(page.locator('.film__header span')).toHaveText('Film · 2:10');

  await page.getByRole('button', { name: 'Hide films' }).click();
  await expect(page.getByRole('button', { name: 'Show 2 films' })).toHaveAttribute('aria-pressed', 'false');
  await expect(list).toHaveCount(0);

  // Closed, it stays closed the next time a film is opened in this visit.
  await page.getByRole('button', { name: 'Close film' }).click();
  await page.locator('dialog.record').getByRole('button', { name: 'Watch 2 films' }).click();
  await expect(page.getByRole('button', { name: 'Show 2 films' })).toBeVisible();
});

test('a film with an approved title is called by it; one without is described by its length', async ({ page }) => {
  const titled = { ...fixtureFilm, title: 'Alex Machaskee inducted into the Hall of Fame' };
  const second = { ...fixtureFilm, id: 'fixture-film-2', durationSeconds: 130 };
  await withFixtureFilm(page, {}, titled);
  await page.route('**/data/exhibit.json', async (route) => {
    const bundle = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...bundle, people: bundle.people.map((entry: { id: string }) => (entry.id === person ? { ...entry, films: [titled, second] } : entry)) },
    });
  });
  await begin(page);
  await openStory(page, 'Alex Machaskee');
  await page.locator('dialog.record').getByRole('button', { name: 'Watch 2 films' }).click();

  const list = page.getByRole('complementary', { name: 'Films' });
  await expect(list.locator('.film__item-title')).toHaveText(['Alex Machaskee inducted into the Hall of Fame', 'A 2-minute film']);
  await expect(page.locator('.film__subtitle')).toHaveText('Alex Machaskee inducted into the Hall of Fame');
  await list.locator('li').nth(1).getByRole('button').click();
  await expect(page.locator('.film__subtitle')).toHaveCount(0);
});

test('the transcript opens in a drawer over the screen', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page);
  const drawer = page.locator('.film__transcript');
  await expect(drawer).not.toHaveAttribute('data-open', 'true');
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(drawer).toHaveAttribute('data-open', 'true');
  await expect(page.getByRole('button', { name: 'Hide transcript' })).toHaveAttribute('aria-pressed', 'true');
});

test('the display can turn captions and transcripts off and set the volume; visitors get no control of either', async ({ page }) => {
  const transcriptAsked: string[] = [];
  page.on('request', (request) => { if (request.url().includes('transcript.txt')) transcriptAsked.push(request.url()); });
  await withFixtureFilm(page);
  await openFilm(page, './?captions=0&transcripts=0&volume=25');

  const state = await page.evaluate(async () => {
    const video = document.querySelector('video')!;
    await video.play();
    await new Promise((r) => setTimeout(r, 500));
    return { played: video.currentTime > 0, tracks: video.textTracks.length, volume: video.volume };
  });
  expect(state.played, 'the film still plays').toBe(true);
  expect(state.tracks, 'no captions track at all').toBe(0);
  expect(state.volume).toBe(0.25);
  const controls = page.locator('.film__controls');
  await expect(controls.getByRole('button', { name: /Captions/ })).toHaveCount(0);
  await expect(controls.getByRole('button', { name: /Transcript/ })).toHaveCount(0);
  await expect(page.locator('.film__transcript')).toHaveCount(0);
  await expect(page.locator('.film input[type=range], .film [aria-label*="olume" i]')).toHaveCount(0);
  expect(transcriptAsked, 'the transcript is not even fetched').toEqual([]);
});

test('with only captions off, the transcript is still offered', async ({ page }) => {
  await withFixtureFilm(page);
  await openFilm(page, './?captions=0');
  await expect(page.locator('.film__controls').getByRole('button', { name: /Captions/ })).toHaveCount(0);
  await expect(page.locator('.film__controls').getByRole('button', { name: 'Transcript' })).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('video')!.volume)).toBe(1);
});
