/**
 * Writes the pictures of the README to docs/images. Run it with `npm run pictures` in this folder.
 * It opens the real site in Chromium and asks for real routes, with the forecast of right now.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Locator, type Page } from 'playwright-core';
import { createServer } from 'vite';

const OUTPUT = new URL('../../docs/images/', import.meta.url);
/** Twice as many pixels as on the page, so that they are sharp on any screen. */
const SCALE = 2;
const QUALITY = 88;
const LONGEST_WAIT_MS = 5 * 60_000;
/** The map draws its last tiles after the page says that it is done. */
const MAP_WAIT_MS = 4000;
/** More engines than this only take memory. */
const CORES = 3;

// Without a watcher, so that a file that is saved meanwhile does not reload the page.
const site = await createServer({ server: { hmr: false, watch: null }, logLevel: 'error' });
await site.listen();
await mkdir(OUTPUT, { recursive: true });
const browser = await chromium.launch();
const [url = ''] = site.resolvedUrls?.local ?? [];

await takeRoute('race', 860, async (page) => {
  await fillTrip(page, 'Chicago', 'Mackinac Island', 'race');
});
await takeRoute('passage', 760, async (page) => {
  await fillTrip(page, 'Miami', 'Nassau', 'passage');
  await page.getByLabel('Set a limit for waves first').fill('8');
});
await takeRoute('departure', 760, async (page) => {
  await fillTrip(page, 'Annapolis, Maryland', 'Solomons, Maryland', 'departure');
});
await takeRoute('day-sail', 760, async (page) => {
  await fillTrip(page, 'Newport, Rhode Island', '', 'daySail');
  await page.getByRole('combobox', { name: 'Day', exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Time, 24 hour clock').fill('09:00');
  await page.getByLabel('Back by').fill('16:00');
});
await takePolar();
await takeDrawings();

await browser.close();
await site.close();

async function openPage(path: string, height: number): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1280, height },
    deviceScaleFactor: SCALE,
    timezoneId: 'America/New_York',
  });
  page.setDefaultTimeout(LONGEST_WAIT_MS);
  await page.addInitScript((cores) => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: cores });
  }, CORES);
  await page.goto(url + path);
  return page;
}

async function takeRoute(
  name: string,
  height: number,
  fill: (page: Page) => Promise<void>,
): Promise<void> {
  const page = await openPage('', height);
  await page.locator('.answer').waitFor();
  await fill(page);
  await page.getByRole('button', { name: 'Route', exact: true }).click();
  await page.getByText('Working').or(page.locator('.progress')).first().waitFor();
  // Other routes and the trials with more wind come one after the other.
  await page.waitForFunction(() => !document.querySelector('.progress'), null, { polling: 1000 });
  const problems = await page.locator('[role=alert]').allInnerTexts();
  // Without a route the page keeps its example, and that must not get into a picture.
  if (await page.locator('.example').count()) {
    throw new Error(`No route for ${name}: ${problems.join(' ')}`);
  }
  if (problems.length) console.log(name, problems);
  await page
    .locator('.logbook')
    .getByText('Warnings can still come.')
    .waitFor({ state: 'detached' });
  await showMiddle(page);
  await hideCutLines(page);
  await page.waitForTimeout(MAP_WAIT_MS);
  await take(name, page, page.locator('#app'));
  await page.close();
}

async function fillTrip(page: Page, from: string, to: string, mode: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Mode' }).selectOption(mode);
  await fillPlace(page, 'From', from);
  if (to) await fillPlace(page, 'To', to);
  else await page.getByRole('combobox', { name: 'To', exact: true }).fill('');
}

/** Types a name and takes the first place on the list. */
async function fillPlace(page: Page, label: string, name: string): Promise<void> {
  await page.getByRole('combobox', { name: label, exact: true }).fill(name);
  await page.getByRole('option').filter({ visible: true }).first().click();
}

/** Puts the boat in the middle of the route, and the table of Departure at the top. */
async function showMiddle(page: Page): Promise<void> {
  const slider = page.getByRole('slider');
  await slider.fill(String(Math.round(Number(await slider.getAttribute('max')) / 2)));
  for (const title of await page.getByRole('heading', { name: 'Times to leave' }).all()) {
    await title.evaluate((heading) => {
      heading.style.scrollMarginTop = '8px';
      heading.scrollIntoView();
    });
  }
}

/** Hides what the lower edge of the page would cut in two, and a title that is left alone above it. */
async function hideCutLines(page: Page): Promise<void> {
  await page.locator('.logbook > *').evaluateAll((parts: HTMLElement[]) => {
    const firstCut = parts.findIndex((part) => part.getBoundingClientRect().bottom > innerHeight);
    if (firstCut < 0) return;
    const isTitle = parts[firstCut - 1]?.matches('h3') ?? false;
    for (const part of parts.slice(isTitle ? firstCut - 1 : firstCut)) {
      part.style.visibility = 'hidden';
    }
  });
}

async function takePolar(): Promise<void> {
  const page = await openPage('#boat', 1000);
  const winds = page.getByRole('list', { name: 'Wind speed of each line' });
  await winds.scrollIntoViewIfNeeded();
  await take('polar', page, page.locator('.polar').first(), winds);
  await page.close();
}

async function takeDrawings(): Promise<void> {
  const page = await openPage('scripts/pictures/index.html', 1500);
  await page.locator('#isochrones canvas').waitFor();
  await page.waitForTimeout(MAP_WAIT_MS);
  for (const name of ['diagram', 'races', 'isochrones'])
    await take(name, page, page.locator(`#${name}`));
  await page.close();
}

/**
 * Everything from the top of the first part to the bottom of the last one. Playwright itself cannot
 * write WebP, which is a third of the size of PNG here.
 */
async function take(name: string, page: Page, first: Locator, last = first): Promise<void> {
  const [top, bottom] = [await first.boundingBox(), await last.boundingBox()];
  if (!top || !bottom) throw new Error(`There is nothing to see for ${name}.`);
  const session = await page.context().newCDPSession(page);
  const { data } = await session.send('Page.captureScreenshot', {
    format: 'webp',
    quality: QUALITY,
    clip: { ...top, height: bottom.y + bottom.height - top.y, scale: 1 },
  });
  await writeFile(new URL(`${name}.webp`, OUTPUT), Buffer.from(data, 'base64'));
}
