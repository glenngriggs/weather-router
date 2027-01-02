import { render } from 'svelte/server';
import { beforeEach, describe, expect, it, test, vi } from 'vitest';
import type { DepartureTable, RouteAnswer } from '../planning/plan';
import { westWind } from '../chart/testGrid';
import type { WindGrid } from '../chart/windGrid';
import { callOnce } from '../engine/engine';
import { checkModels } from '../measured/modelCheck';
import type { WideWindRequest } from '../weather/wideWind';
import { WarningWatch, type RouteWarnings } from '../warnings/routeWarnings';
import { findAnswer, loadStormAreas, type Findings } from './askPlanner';
import { loadTable } from './boats';
import DepthSetting from './DepthSetting.svelte';
import { loadExample } from './example';
import { lookAtMark, moveToFarWater, moveToWater, readPlace } from './places';
import { emptyField, emptyMark } from './form';
import { Session, fieldOf, settle } from './session.svelte';
import { AGREEMENT_DATE } from './settings';
import { sailLegs } from './testTrack';

vi.mock('../warnings/routeWarnings');
vi.mock('../measured/modelCheck');
vi.mock('./askPlanner');
vi.mock('../engine/engine', async (original) => ({
  ...(await original<typeof import('../engine/engine')>()),
  callOnce: vi.fn(),
}));
vi.mock('./boats', async (original) => ({
  ...(await original<typeof import('./boats')>()),
  loadTable: vi.fn(),
}));
vi.mock('./places', async (original) => ({
  ...(await original<typeof import('./places')>()),
  readPlace: vi.fn(),
  moveToFarWater: vi.fn(),
  moveToWater: vi.fn(),
  lookAtMark: vi.fn(),
}));

const place = (label: string) => ({ label, latDeg: 0, lonDeg: 0, zone: 'America/New_York' });
const track = sailLegs([{ headingDeg: 90, minutes: 60 }]);
const route = {
  track,
  departureUnixS: 0,
  finishUnixS: 3600,
  markPoints: [],
  windFiles: [],
  way: track,
} as unknown as RouteAnswer;
const TABLE = '{"speeds":[{"wind_kn":10,"angles_deg":[45,90,150],"speeds_kn":[6,9,8]}]}';
const FOUND: Findings = { route, departures: null, area: null, spareS: null };

/** A search that goes on until the test ends it, or until its signal does. */
function pending() {
  let resolve: (found: Findings) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<Findings>((...ends) => ([resolve, reject] = ends));
  const find = (signal?: AbortSignal) => {
    signal?.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
    return promise;
  };
  return { find, resolve, reject };
}

function newSession() {
  const session = new Session();
  // Outside a browser all sessions share the first settings.
  session.settings.usesUtc = false;
  session.settings.leastDepth = 'off';
  session.settings.acceptedAgreement = AGREEMENT_DATE;
  session.form.from = fieldOf(place('Here'));
  session.form.to = fieldOf(place('There'));
  const compare = vi.spyOn(session.planner, 'compareRoutes').mockResolvedValue({} as never);
  const tryChanges = vi.spyOn(session.planner, 'tryChanges').mockResolvedValue({} as never);
  return { session, compare, tryChanges };
}

beforeEach(() => {
  vi.mocked(loadTable).mockResolvedValue(TABLE);
  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [], notices: [] });
  vi.mocked(findAnswer).mockReset().mockResolvedValue(FOUND);
  vi.mocked(checkModels).mockResolvedValue({} as never);
  vi.mocked(callOnce).mockReset().mockRejectedValue(new Error('Not in this test.'));
});

test('keeps the last answer until the next one is ready', async () => {
  const { session } = newSession();
  await session.route();
  const first = session.shown;
  expect(first?.track).toBe(track);

  const next = pending();
  vi.mocked(findAnswer).mockImplementation(() => next.find());
  session.form.to = fieldOf(place('Elsewhere'));
  expect(session.isOutdated).toBe(true);
  const run = session.route();
  expect(session.progress).not.toBeNull();
  expect(session.shown).toBe(first);

  next.resolve(FOUND);
  await run;
  expect(session.progress).toBeNull();
  expect(session.isOutdated).toBe(false);
  expect(session.shown?.basis.to?.label).toBe('Elsewhere');
});

test('keeps the last answer and says why if the next one fails', async () => {
  const { session } = newSession();
  await session.route();
  const first = session.shown;
  vi.mocked(findAnswer).mockRejectedValue(new Error('No wind could be loaded.'));
  await session.route();
  expect(session.shown).toBe(first);
  expect(session.problem).toBe('No wind could be loaded.');
  expect(session.progress).toBeNull();
});

test('calls an answer outdated until the fields have an answer of their own', async () => {
  const { session } = newSession();
  const findRoute = vi.spyOn(session.planner, 'findRoute').mockResolvedValue(route);
  await session.route();
  session.form.to = fieldOf(place('Elsewhere'));
  vi.mocked(findAnswer).mockImplementationOnce((_, __, { signal }) => pending().find(signal));
  const run = session.route();
  await vi.waitFor(() => {
    expect(findAnswer).toHaveBeenCalledTimes(2);
  });
  expect(session.isOutdated).toBe(true);
  session.stop();
  await run;
  expect(session.isOutdated).toBe(true);

  vi.mocked(findAnswer).mockRejectedValueOnce(new Error('No wind could be loaded.'));
  await session.route();
  expect(session.isOutdated).toBe(true);
  await session.showDeparture(7200);
  expect(findRoute).toHaveBeenCalledOnce();
  expect(session.problem).toBeNull();
  expect(session.isOutdated).toBe(true);

  const next = pending();
  vi.mocked(findAnswer).mockImplementationOnce(() => next.find());
  const last = session.route();
  await vi.waitFor(() => {
    expect(findAnswer).toHaveBeenCalledTimes(4);
  });
  session.changeToUtc(true);
  next.resolve(FOUND);
  await last;
  expect(session.isOutdated).toBe(false);
});

test('a new forecast keeps the time to leave that the sailor chose, and no other', async () => {
  const { session } = newSession();
  const leaving = (departureUnixS: number) => ({ ...FOUND, route: { ...route, departureUnixS } });
  const chosenIn = () => vi.mocked(findAnswer).mock.lastCall?.[4];
  vi.spyOn(session.planner, 'findRoute').mockResolvedValue(leaving(7200).route);
  await session.route();
  vi.mocked(findAnswer).mockResolvedValue(leaving(3600));
  await session.useNewRun({ model: 'HRRR', timeUnixS: 0 });
  expect(chosenIn()).toBeNull();
  expect(session.shown?.basis.newRun).toContain('It leaves at another time now.');

  await session.showDeparture(7200);
  vi.mocked(findAnswer).mockResolvedValue(leaving(7200));
  await session.useNewRun({ model: 'HRRR', timeUnixS: 0 });
  expect(chosenIn()).toBe(7200);
  expect(session.shown?.basis.newRun).not.toContain('another time');
  await session.useNewRun({ model: 'HRRR', timeUnixS: 0 });
  expect(chosenIn()).toBe(7200);
});

test('a second run replaces the first', async () => {
  const { session } = newSession();
  const slow = pending();
  vi.mocked(findAnswer).mockImplementationOnce((_, __, { signal }) => slow.find(signal));
  const first = session.route();
  await vi.waitFor(() => {
    expect(findAnswer).toHaveBeenCalledOnce();
  });
  session.form.to = fieldOf(place('Elsewhere'));
  await Promise.all([first, session.route()]);
  expect(session.shown?.basis.to?.label).toBe('Elsewhere');
  expect(session.problem).toBeNull();
});

test('the other routes of the old answer wait while a new one is looked for', async () => {
  const { session, compare, tryChanges } = newSession();
  compare.mockImplementationOnce((_, __, work) => pending().find(work?.signal) as never);
  await session.route();
  const old = session.shown;

  const next = pending();
  vi.mocked(findAnswer).mockImplementationOnce(() => next.find());
  const run = session.route();
  await vi.waitFor(() => {
    expect(old?.comparison.state.kind).toBe('failed');
  });
  expect(tryChanges).not.toHaveBeenCalled();

  next.reject(new Error('No wind could be loaded.'));
  await run;
  await vi.waitFor(() => {
    expect(old?.trials.state.kind).toBe('done');
  });
  expect(old?.comparison.state.kind).toBe('done');
});

test('a field keeps what was typed while its place was looked up', async () => {
  vi.mocked(readPlace).mockResolvedValue(place('Chicago, Illinois'));
  vi.mocked(moveToWater).mockImplementation((found) =>
    Promise.resolve({ place: found, movedNm: 0.6 }),
  );
  const field = { ...emptyField(), text: 'Chicago' };
  const settled = settle(field, 'off');
  field.text = 'Milwaukee';
  await settled;
  expect(field).toEqual({ ...emptyField(), text: 'Milwaukee' });

  await settle(field, 'off');
  expect(field).toMatchObject({ text: 'Chicago, Illinois', movedNm: 0.6 });
});

test('a mark on land stays where it is', async () => {
  const island = place('Block Island');
  vi.mocked(moveToWater).mockClear();
  vi.mocked(lookAtMark).mockResolvedValue({ place: island, isOnLand: true });
  const mark = emptyMark(1);
  await settle(mark, 'off', island);
  expect(mark).toMatchObject({ text: 'Block Island', place: island, movedNm: 0, isOnLand: true });
  expect(moveToWater).not.toHaveBeenCalled();
});

test('a place that is not found is an error in its field', async () => {
  vi.mocked(readPlace).mockRejectedValue(new Error('Not found.'));
  const field = { ...emptyField(), text: 'Nowhere' };
  await expect(settle(field, 'off')).rejects.toThrow('Not found.');
  expect(field).toEqual({ ...emptyField(), text: 'Nowhere', message: 'Not found.' });
});

test('another least depth looks for the places again, from where they were asked for', async () => {
  const { session } = newSession();
  const [harbor, deep] = [place('Harbor'), { ...place('Harbor'), lonDeg: 0.01 }];
  session.form.from = fieldOf(harbor);
  await session.route();
  vi.mocked(readPlace).mockClear();
  vi.mocked(moveToWater).mockImplementation((found, leastDepth) =>
    Promise.resolve(
      leastDepth === 'off' ? { place: found, movedNm: 0 } : { place: deep, movedNm: 0.6 },
    ),
  );
  session.changeLeastDepth('6ft');
  expect(session.isOutdated).toBe(true);
  await session.route();
  expect(session.form.from).toMatchObject({ text: 'Harbor', place: deep, movedNm: 0.6 });
  expect(vi.mocked(findAnswer).mock.lastCall?.[1].question).toMatchObject({
    leastDepth: '6ft',
    course: { start: { lonDeg: 0.01 } },
  });
  session.changeLeastDepth('off');
  await session.route();
  expect(session.form.from).toMatchObject({ place: harbor, movedNm: 0 });
  // A name can stand for several places, so it is not looked up again.
  expect(readPlace).not.toHaveBeenCalled();
});

test('takes no depth and looks up nothing before the agreement is accepted', () => {
  const { session } = newSession();
  session.settings.acceptedAgreement = null;
  vi.mocked(moveToWater).mockClear();
  const dialog = () => render(DepthSetting, { props: { session } }).body;
  expect(dialog()).not.toContain('NOAA’s agreement');

  session.changeLeastDepth('3ft');
  expect(session.settings).toMatchObject({ leastDepth: 'off', acceptedAgreement: null });
  expect(dialog()).toContain('NOAA’s agreement');
  session.refuseAgreement();
  expect(session.settings).toMatchObject({ leastDepth: 'off', acceptedAgreement: null });
  expect(dialog()).not.toContain('NOAA’s agreement');
  expect(moveToWater).not.toHaveBeenCalled();

  session.changeLeastDepth('6ft');
  session.acceptAgreement();
  expect(session.settings).toMatchObject({
    leastDepth: '6ft',
    acceptedAgreement: AGREEMENT_DATE,
  });
  expect(dialog()).not.toContain('NOAA’s agreement');
});

test('a harbor that is too shallow keeps the chosen depth and says what to do', async () => {
  const { session } = newSession();
  vi.mocked(moveToWater).mockRejectedValue(new Error('No open water of 12 ft.'));
  session.changeLeastDepth('12ft');
  await session.route();
  expect(session.problem).toBe('No open water of 12 ft.');
  expect(session.settings.leastDepth).toBe('12ft');
});

describe('the wind around the route', () => {
  const grid = (westDeg: number, columns: number) =>
    westWind(
      Array.from({ length: 21 }, () => Array<number>(columns).fill(15)),
      {
        southDeg: -10,
        westDeg,
      },
    );
  const box = (westDeg: number, eastDeg: number) => ({
    southDeg: -5,
    westDeg,
    northDeg: 5,
    eastDeg,
  });
  const wideCalls = () =>
    vi
      .mocked(callOnce)
      .mock.calls.flatMap(([name, input]) =>
        name === 'loadWideWind' ? [(input as WideWindRequest).box] : [],
      );
  const serve = (wide: () => Promise<WindGrid | null>) => {
    vi.mocked(callOnce).mockImplementation((name: string) => {
      if (name === 'makeWindGrid') return Promise.resolve(grid(-5, 11));
      return name === 'loadWideWind' ? wide() : Promise.reject(new Error('Not in this test.'));
    });
  };

  async function showRoute() {
    const { session } = newSession();
    await session.route();
    await vi.waitFor(() => {
      expect(session.shown?.wind.value).not.toBeNull();
    });
    if (!session.shown) throw new Error('There is no route.');
    return session.shown;
  }

  it('is loaded only if the chart shows more than the wind of the route', async () => {
    serve(() => Promise.resolve(grid(-30, 61)));
    const shown = await showRoute();
    await shown.loadWindFor(box(-4, 4));
    expect(wideCalls()).toEqual([]);
    await shown.loadWindFor(box(-15, 15));
    expect(wideCalls()).toHaveLength(1);
    expect(shown.chartWind?.far?.westDeg).toBe(-30);
    // A little more to the side is there already.
    await shown.loadWindFor(box(-20, 10));
    expect(wideCalls()).toHaveLength(1);
  });

  it('follows a chart that moves while it is loaded, one after the other', async () => {
    let finish: (() => void)[] = [];
    serve(
      () =>
        new Promise((resolve) => {
          finish.push(() => {
            resolve(grid(wideCalls().at(-1)?.westDeg ?? NaN, 61));
          });
        }),
    );
    const shown = await showRoute();
    const loading = shown.loadWindFor(box(-15, 15));
    void shown.loadWindFor(box(20, 40));
    void shown.loadWindFor(box(50, 80));
    expect(wideCalls()).toHaveLength(1);
    for (const count of [1, 2]) {
      await vi.waitFor(() => {
        expect(finish).toHaveLength(1);
      });
      expect(wideCalls()).toHaveLength(count);
      const [next] = finish;
      finish = [];
      next?.();
    }
    await loading;
    expect(wideCalls().map(({ westDeg }) => westDeg)).toEqual([-24, 41]);
  });

  it('leaves the wind of the route alone if it cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    serve(() => Promise.reject(new Error('Could not reach the weather server.')));
    const shown = await showRoute();
    await shown.loadWindFor(box(-15, 15));
    expect(shown.chartWind).toMatchObject({ near: { westDeg: -5 }, far: null });
  });

  it('is never loaded for the example', async () => {
    serve(() => Promise.resolve(null));
    const { session } = newSession();
    session.showExample(await loadExample());
    await session.shown?.loadWindFor(box(-120, -20));
    expect(wideCalls()).toEqual([]);
  });
});

describe('if there is no way over water', () => {
  const NO_WAY = new Error('There is no way over water from the start to the finish. Check it.');
  const far = { place: { ...place('Here'), lonDeg: 0.05, warning: 'Here moved.' }, movedNm: 3 };
  const starts = () =>
    vi.mocked(findAnswer).mock.calls.map(([, { question }]) => question.course.start.lonDeg);

  beforeEach(() => {
    vi.mocked(moveToWater).mockImplementation((asked) =>
      Promise.resolve({ place: asked, movedNm: 0 }),
    );
    vi.mocked(moveToFarWater)
      .mockReset()
      .mockImplementation(({ label }) => Promise.resolve(label === 'Here' ? far : null));
    vi.mocked(findAnswer).mockRejectedValueOnce(NO_WAY);
  });

  it('tries the second choice of water once, and keeps it for this trip only', async () => {
    const { session } = newSession();
    await session.route();
    expect(starts()).toEqual([0, 0.05]);
    expect(session.form.from).toMatchObject({ ...far, text: 'Here' });
    expect(session.form.to.place).toEqual(place('There'));
    expect(session.shown?.basis.from.warning).toBe('Here moved.');
    expect([session.problem, session.isOutdated]).toEqual([null, false]);
    await session.route();
    expect(starts()).toEqual([0, 0.05, 0.05]);
    session.form.to = fieldOf(place('Elsewhere'));
    await session.route();
    expect(starts()).toEqual([0, 0.05, 0.05, 0]);
    expect(session.form.from).toMatchObject({ place: place('Here'), movedNm: 0 });
  });

  it('goes back to the first choice if the second is no help', async () => {
    const { session } = newSession();
    vi.mocked(findAnswer).mockRejectedValueOnce(NO_WAY);
    await session.route();
    expect(starts()).toEqual([0, 0.05]);
    expect(session.problem).toBe(NO_WAY.message);
    expect(session.form.from).toMatchObject({ place: place('Here'), movedNm: 0 });
  });

  it('says so in the field if no rule allows the second choice', async () => {
    const { session } = newSession();
    vi.mocked(moveToFarWater).mockRejectedValue(new Error('On the other side of the land.'));
    await session.route();
    expect(starts()).toEqual([0]);
    expect(session.problem).toBe('On the other side of the land.');
    expect(session.form.from).toMatchObject({ place: null, message: session.problem });
  });

  it('looks for no other water if that changes nothing, or after any other problem', async () => {
    const { session } = newSession();
    vi.mocked(moveToFarWater).mockResolvedValue(null);
    await session.route();
    expect(session.problem).toBe(NO_WAY.message);
    vi.mocked(moveToFarWater).mockClear();
    vi.mocked(findAnswer).mockRejectedValueOnce(new Error('No wind could be loaded.'));
    await session.route();
    expect(session.problem).toBe('No wind could be loaded.');
    expect(moveToFarWater).not.toHaveBeenCalled();
    expect(starts()).toEqual([0, 0]);
  });
});

test('UTC changes the clock and not the time to leave', async () => {
  const { session } = newSession();
  session.form.leave = { day: '2026-07-11', clock: '06:00' };
  await session.route();
  session.changeToUtc(true);
  expect(session.form.leave).toEqual({ day: '2026-07-11', clock: '10:00' });
  expect(session.isOutdated).toBe(false);
});

test('Stop keeps the last answer, even if the search was just done', async () => {
  const { session } = newSession();
  await session.route();
  const first = session.shown;
  const next = pending();
  vi.mocked(findAnswer).mockImplementationOnce(() => next.find());
  const run = session.route();
  session.stop();
  expect(session.progress).toBeNull();
  next.resolve(FOUND);
  await run;
  expect(session.shown).toBe(first);
  expect(session.problem).toBeNull();
});

test('says only in the top row that a place was moved, not in the logbook too', async () => {
  const { session } = newSession();
  vi.mocked(readPlace).mockResolvedValue(place('Chicago, Illinois'));
  vi.mocked(moveToWater).mockResolvedValue({ place: place('Chicago, Illinois'), movedNm: 0.6 });
  session.form.from = { ...emptyField(), text: 'Chicago' };
  await session.route();
  expect(session.form.from.movedNm).toBe(0.6);
  expect(session.shown?.basis.plan.notices).toEqual([]);
});

const MILTON = {
  name: 'Hurricane Milton',
  closedAreas: [
    [
      { latDeg: 5, lonDeg: 5 },
      { latDeg: 6, lonDeg: 5 },
      { latDeg: 6, lonDeg: 6 },
    ],
  ],
};

test('looks for storms again for another time to leave and for a new forecast', async () => {
  const { session } = newSession();
  const findRoute = vi.spyOn(session.planner, 'findRoute').mockResolvedValue(route);
  await session.route();
  expect(session.shown?.basis.plan.question.closedAreas).toEqual([]);
  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [MILTON], notices: [] });

  await session.showDeparture(7200);
  expect(findRoute.mock.lastCall?.[0]).toMatchObject({
    departureUnixS: 7200,
    closedAreas: MILTON.closedAreas,
  });
  expect(session.shown?.basis.plan).toMatchObject({
    question: { closedAreas: MILTON.closedAreas },
  });

  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [], notices: [] });
  await session.useNewRun({ model: 'HRRR', timeUnixS: 0 });
  expect(vi.mocked(findAnswer).mock.lastCall?.[1].question.closedAreas).toEqual([]);
});

test('shows the first answer of a long way until the full one is there', async () => {
  const { session, compare } = newSession();
  const full = pending();
  vi.mocked(findAnswer).mockImplementationOnce((_, __, ___, onFirst) => {
    onFirst(FOUND);
    return full.find();
  });
  const run = session.route();
  await vi.waitFor(() => {
    expect(session.shown?.basis.isFirst).toBe(true);
  });
  expect(session.progress).not.toBeNull();
  expect(compare).not.toHaveBeenCalled();
  session.shown?.moveTo(1800);
  full.resolve(FOUND);
  await run;
  expect(session.shown?.basis.isFirst).toBe(false);
  expect(session.shown?.timeUnixS).toBe(1800);
  expect(compare).toHaveBeenCalledOnce();
});

test('goes on with the first answer if the full search is stopped', async () => {
  const { session, compare } = newSession();
  vi.mocked(findAnswer).mockImplementationOnce((_, __, { signal }, onFirst) => {
    onFirst(FOUND);
    return pending().find(signal);
  });
  const run = session.route();
  await vi.waitFor(() => {
    expect(session.shown).not.toBeNull();
  });
  session.stop();
  await run;
  expect(session.shown?.basis.isFirst).toBe(true);
  expect(WarningWatch).toHaveBeenCalled();
  expect(compare).toHaveBeenCalledOnce();
});

test('works the table of Departure out again if the storms have changed', async () => {
  const { session } = newSession();
  session.form.mode = 'departure';
  const table = (name: string) =>
    ({ name, departures: [], notices: [] }) as unknown as DepartureTable;
  vi.mocked(findAnswer).mockResolvedValue({ ...FOUND, departures: table('before') });
  vi.spyOn(session.planner, 'findRoute').mockResolvedValue(route);
  const compare = vi
    .spyOn(session.planner, 'compareDepartures')
    .mockResolvedValue(table('with Milton'));
  await session.route();
  await session.showDeparture(7200);
  expect(compare).not.toHaveBeenCalled();
  expect(session.shown?.basis.departures).toMatchObject({ name: 'before' });

  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [MILTON], notices: [] });
  await session.showDeparture(7200);
  expect(compare.mock.lastCall?.[0].closedAreas).toEqual(MILTON.closedAreas);
  expect(session.shown?.basis.departures).toMatchObject({ name: 'with Milton' });
});

test('keeps out of the storms of before if they cannot be looked up again', async () => {
  const { session } = newSession();
  vi.spyOn(session.planner, 'findRoute').mockResolvedValue(route);
  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [MILTON], notices: [] });
  await session.route();
  vi.mocked(loadStormAreas).mockResolvedValue({ storms: [], notices: ['No storm map.'] });
  await session.showDeparture(7200);
  expect(session.shown?.basis.plan).toMatchObject({
    stormNotices: [
      'The storms could not be looked up again, so this route keeps out of where they were expected before.',
    ],
    question: { closedAreas: MILTON.closedAreas },
  });
});

test('looks for new warnings after 10 minutes, and sooner when the page comes back', async () => {
  const lookUp = vi.fn((nowUnixS: number) => {
    watch.startedUnixS = nowUnixS;
    return Promise.resolve();
  });
  const watch = { startedUnixS: 0, lookUp };
  vi.mocked(WarningWatch).mockImplementation(function () {
    return watch as unknown as WarningWatch;
  });
  const { session } = newSession();
  session.refreshWarnings(false);
  await session.route();
  expect(lookUp).toHaveBeenCalledTimes(1);
  session.refreshWarnings(false);
  session.refreshWarnings(true);
  expect(lookUp).toHaveBeenCalledTimes(1);
  watch.startedUnixS -= 70;
  session.refreshWarnings(false);
  expect(lookUp).toHaveBeenCalledTimes(1);
  session.refreshWarnings(true);
  expect(lookUp).toHaveBeenCalledTimes(2);
  watch.startedUnixS -= 600;
  session.refreshWarnings(false);
  expect(lookUp).toHaveBeenCalledTimes(3);
});

test('hands the warnings over to another route in the same waters, and to no other', async () => {
  const olderOf = () => vi.mocked(WarningWatch).mock.lastCall?.[2];
  const WARNINGS = { marine: 'a squall' } as unknown as RouteWarnings;
  const { session } = newSession();
  const hasWarnings = () => {
    if (session.shown) session.shown.warnings = WARNINGS;
  };
  await session.route();
  expect(olderOf()).toBeNull();
  hasWarnings();
  await session.useNewRun({ model: 'HRRR', timeUnixS: 0 });
  expect(olderOf()).toBe(WARNINGS);

  hasWarnings();
  if (session.shown) session.shown.ensemble.state = { kind: 'done', value: { route } as never };
  session.showPicked();
  expect(olderOf()).toBe(WARNINGS);

  // The warning server can be down when Route is pressed again.
  hasWarnings();
  await session.route();
  expect(olderOf()).toBe(WARNINGS);

  hasWarnings();
  vi.mocked(findAnswer).mockImplementationOnce((_, __, ___, onFirst) => {
    onFirst(FOUND);
    return Promise.resolve(FOUND);
  });
  await session.route();
  expect(olderOf()).toBe(WARNINGS);

  hasWarnings();
  vi.mocked(findAnswer).mockImplementationOnce((_, __, { signal }, onFirst) => {
    onFirst(FOUND);
    return pending().find(signal);
  });
  const run = session.route();
  await vi.waitFor(() => {
    expect(session.shown?.basis.isFirst).toBe(true);
  });
  session.stop();
  await run;
  expect(olderOf()).toBe(WARNINGS);

  hasWarnings();
  session.form.to = fieldOf({ ...place('Far away'), latDeg: 1 });
  await session.route();
  expect(olderOf()).toBeNull();
});

const FIJI = { ...place('Suva'), zone: 'Pacific/Fiji' };

test('starts from now in the zone of a new start if the time was not set by hand', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-31T17:10Z') });
  try {
    const { session } = newSession();
    session.followZone();
    expect(session.form.leave).toEqual({ day: '2026-12-31', clock: '13:00' });
    session.form.from = fieldOf(FIJI);
    session.followZone();
    expect(session.form.leave).toEqual({ day: '2027-01-01', clock: '06:00' });
    expect(session.form.last).toEqual({ day: '2027-01-02', clock: '06:00' });
    expect(session.zoneNotice).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

test('keeps a time that was set by hand in a new zone, and says so', async () => {
  const { session } = newSession();
  session.followZone();
  session.form.leave = { day: '2027-01-02', clock: '08:00' };
  session.form.from = fieldOf(FIJI);
  await session.route();
  expect(session.form.leave).toEqual({ day: '2027-01-02', clock: '08:00' });
  expect(session.zoneNotice).toBe(
    'The start is in another time zone now. The times stay as you typed them, and count as GMT+12.',
  );
  session.followZone();
  expect(session.zoneNotice).toContain('GMT+12');

  session.changeToUtc(true);
  expect(session.form.leave).toEqual({ day: '2027-01-01', clock: '20:00' });
  expect(session.zoneNotice).toBe('');
});

describe('the example', () => {
  async function showExample() {
    const { session } = newSession();
    session.showExample(await loadExample());
    return session;
  }

  it('asks for the same trip from today, with its mark', async () => {
    const { form, shown } = await showExample();
    const course = shown?.basis.plan.question.course;
    expect(course?.marks).toHaveLength(1);
    expect(form.marks.map(({ place, side }) => ({ ...place, side }))).toMatchObject(
      course?.marks ?? [],
    );
    expect(form.from.place).toMatchObject(course?.start ?? {});
    expect(form.to.place).toMatchObject(course?.finish ?? {});
  });

  it('takes its mark away when the trip is another one', async () => {
    for (const end of ['from', 'to'] as const) {
      const session = await showExample();
      session.leaveExample();
      expect(session.form.marks).toHaveLength(1);
      session.form[end].text = 'Hyannis';
      session.leaveExample();
      expect(session.form.marks).toEqual([]);
    }
  });

  it('keeps marks that the sailor has changed or added', async () => {
    for (const change of [{ text: 'Nassau' }, { side: 'starboard' as const }]) {
      const session = await showExample();
      session.addMark();
      const [first, ...others] = session.form.marks;
      const added = others.at(-1);
      Object.assign(first ?? {}, change);
      session.form.to.text = 'Hyannis';
      session.leaveExample();
      expect(session.form.marks).toEqual([first, added]);
    }
  });
});
