import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineResult, EngineRouteRequest, Limits, TimedRouteAnswer } from '../engine/engine';
import { findEnsemble, loadEnsemble, type EnsembleOffer } from '../ensemble/ensembleWind';
import { distanceNm, type Position } from '../position';
import { loadCurrents } from '../water/currents';
import { loadWaves } from '../water/waves';
import { chooseRun, loadWind, type LoadedWind } from '../weather/bestWind';
import type { ForecastRun } from '../weather/openMeteoReader';
import { ask } from './job';
import { Planner, type Question, type RouteAnswer } from './plan';
import { nameLimits } from './routes';
import {
  HOUR_S,
  loaded,
  makeWind,
  serveOpenSea,
  startWorkers,
  steadyBoat,
  type TestWind,
} from './testFiles/testWorld';

vi.mock('../weather/bestWind', async (load) => ({
  ...(await load<typeof import('../weather/bestWind')>()),
  loadWind: vi.fn(),
  chooseRun: vi.fn(),
}));
vi.mock('./job', async (load) => {
  const job = await load<typeof import('./job')>();
  return { ...job, ask: vi.fn(job.ask) };
});
vi.mock('../water/currents');
vi.mock('../water/waves');
vi.mock('../ensemble/ensembleWind');

/** An ensemble is many searches, and a computer can be busy. */
vi.setConfig({ testTimeout: 60_000 });

const RUN = Date.parse('2026-03-20T00:00Z') / 1000;
const NOON = RUN + 12 * HOUR_S;
const START = { latDeg: 0, lonDeg: 0 };
/** 60 miles east of the start. */
const EAST_60 = { latDeg: 0, lonDeg: 1 };
const NO_LIMITS: Limits = {
  windKn: null,
  gustKn: null,
  waveHeightM: null,
  windOnTheBowKn: null,
  wavesOnTheBowM: null,
  wavesFromBehindM: null,
};
const NORTH_WIND: TestWind = { speedKn: 15, fromDeg: 0 };
const NO_WATER: LoadedWind = { files: [], runs: [], notices: [] };
/** Faster in more wind: 5 kn in 5 kn of wind, and 10 in 10 or more. */
const WIND_BOAT = JSON.stringify({
  name: 'Wind boat',
  tack_cost_s: 0,
  gybe_cost_s: 0,
  speeds: [
    { wind_kn: 5, angles_deg: [40, 90, 140, 180], speeds_kn: [5, 5, 5, 3.5] },
    { wind_kn: 10, angles_deg: [40, 90, 140, 180], speeds_kn: [10, 10, 10, 7] },
  ],
});

/** Has no sails for more than 16 kn of wind from the side. */
const CALM_BOAT = JSON.stringify({
  name: 'Calm boat',
  tack_cost_s: 0,
  gybe_cost_s: 0,
  speeds: [
    { wind_kn: 5, angles_deg: [40, 60, 90, 120, 180], speeds_kn: [5, 5, 5, 5, 3.5] },
    { wind_kn: 16, angles_deg: [40, 60, 90, 120, 180], speeds_kn: [10, 10, 10, 10, 7] },
    {
      wind_kn: 16.2,
      angles_deg: [60, 120, 180],
      speeds_kn: [10, 10, 7],
      no_sails_deg: [[60, 120]],
    },
  ],
});
/**
 * The wind of these tests ends 6.8 hours after this. Straight to the finish takes 6.1 hours, or 6.7
 * with a boat that is 10 percent slower. To go up and down, which gives this boat sails for more
 * wind, takes 6.9. With more time the boat would do that, and no route would be without sails.
 */
const JUST_IN_TIME = RUN + (120 - 6.8) * HOUR_S;

function question(more: Partial<Question> = {}): Question {
  return {
    mode: 'race',
    course: { start: START, marks: [], finish: EAST_60 },
    departureUnixS: NOON,
    boatJson: steadyBoat(10),
    performanceFactor: 1,
    limits: NO_LIMITS,
    avoidsNightArrival: false,
    motoring: null,
    closedAreas: [],
    windSource: 'best',
    correctsHabits: true,
    leastDepth: 'off',
    ...more,
  };
}

const to = (finish: Position, marks: Position[] = []) => ({ start: START, marks, finish });
const hoursOf = ({
  departureUnixS,
  finishUnixS,
}: {
  departureUnixS: number;
  finishUnixS: number;
}) => (finishUnixS - departureUnixS) / HOUR_S;

async function blow(windAt: (place: Position & { hour: number }) => TestWind): Promise<void> {
  vi.mocked(loadWind).mockResolvedValue(loaded('ECMWF', RUN, await makeWind(RUN, windAt)));
}

let planner: Planner;

beforeEach(async () => {
  serveOpenSea();
  await startWorkers();
  await blow(() => NORTH_WIND);
  vi.mocked(loadCurrents).mockResolvedValue(NO_WATER);
  vi.mocked(loadWaves).mockResolvedValue(NO_WATER);
  planner = new Planner();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('findRoute', () => {
  it('sails 60 miles at 10 kn in 6 hours, and at half speed in 12', async () => {
    expect(hoursOf(await planner.findRoute(question()))).toBeCloseTo(6, 1);
    const slow = await planner.findRoute(question({ performanceFactor: 0.5 }));
    expect(hoursOf(slow)).toBeCloseTo(12, 1);
  });

  it('hands on every notice and every run of the loaders', async () => {
    const part = (word: string): LoadedWind => ({
      files: [],
      runs: [{ model: word, timeUnixS: RUN }],
      notices: [`${word} notice.`],
    });
    const wind = loaded('ECMWF', RUN, await makeWind(RUN, () => NORTH_WIND));
    vi.mocked(loadWind).mockResolvedValue({ ...wind, notices: ['Wind notice.'] });
    vi.mocked(loadCurrents).mockResolvedValue(part('Current'));
    vi.mocked(loadWaves).mockRejectedValue(new Error('The server is down.'));
    const { notices, runs } = await planner.findRoute(question());
    expect(notices).toEqual([
      'Wind notice.',
      'Current notice.',
      'The waves could not be loaded, so the route leaves it out. The server is down.',
    ]);
    expect(runs.map(({ model }) => model)).toEqual(['ECMWF', 'Current']);
  });

  it('loads the weather around the marks too, and says when the boat passes them', async () => {
    const north = { latDeg: 3, lonDeg: 0.5 };
    const { track, markPoints } = await planner.findRoute(
      question({ course: to(EAST_60, [north]) }),
    );
    const area = vi.mocked(loadWind).mock.calls[0]?.[1];
    expect(area?.northDeg).toBeGreaterThan(3.9);
    const passed = track[markPoints[0] ?? 0];
    expect(passed && distanceNm(passed, north)).toBeLessThan(0.2);
  });

  it('loads once for a course and again when the course or the time changes', async () => {
    await planner.findRoute(question());
    await planner.findRoute(question({ departureUnixS: NOON, boatJson: steadyBoat(8) }));
    expect(loadWind).toHaveBeenCalledTimes(1);
    await planner.findRoute(question({ departureUnixS: NOON + 5 * HOUR_S }));
    expect(loadWind).toHaveBeenCalledTimes(2);
    const elsewhere = to({ latDeg: 1, lonDeg: 0 });
    await planner.findRoute(question({ departureUnixS: NOON + 5 * HOUR_S, course: elsewhere }));
    expect(loadWind).toHaveBeenCalledTimes(3);
  });

  it('gives the reason when loading fails, and tries again the next time', async () => {
    vi.mocked(loadWind).mockRejectedValueOnce(new Error('The weather server is down.'));
    await expect(planner.findRoute(question())).rejects.toThrow('The weather server is down.');
    expect(hoursOf(await planner.findRoute(question()))).toBeCloseTo(6, 1);
  });

  it('turns a missing route into a sentence that says what to do', async () => {
    const far = question({ course: to({ latDeg: 0, lonDeg: 6 }), boatJson: steadyBoat(2) });
    await expect(planner.findRoute(far)).rejects.toThrow(/before the forecast ends\. Leave sooner/);
  });

  it('stops when told to, and answers the next question', async () => {
    const stop = new AbortController();
    const stopped = planner.findRoute(question(), { signal: stop.signal });
    stop.abort(new Error('Stopped.'));
    await expect(stopped).rejects.toThrow('Stopped.');
    expect(hoursOf(await planner.findRoute(question()))).toBeCloseTo(6, 1);
  });

  it('keeps out of drawn areas', async () => {
    const wall = [
      { latDeg: -0.3, lonDeg: 0.4 },
      { latDeg: 0.3, lonDeg: 0.4 },
      { latDeg: 0.3, lonDeg: 0.6 },
      { latDeg: -0.3, lonDeg: 0.6 },
    ];
    const { summary } = await planner.findRoute(question({ closedAreas: [wall] }));
    // By way of two corners: 24 miles east with 18 north, 12 straight, and the same back.
    expect(summary.sailedNm).toBeGreaterThan(71.9);
    expect(summary.sailedNm).toBeLessThan(74);
    expect((await planner.findRoute(question())).summary.sailedNm).toBeLessThan(61);
  });
});

describe('a long way', () => {
  it('gives the route of a quick search first, and only then', async () => {
    const routes: RouteAnswer[] = [];
    const show = (route: RouteAnswer) => routes.push(route);
    await planner.findRoute(question(), {}, show);
    expect(routes).toEqual([]);
    const far = question({ course: to({ latDeg: 0, lonDeg: 9 }) });
    const full = await planner.findRoute(far, {}, show);
    expect(routes).toHaveLength(1);
    expect(routes[0]).not.toBe(full);
    expect(routes[0] && hoursOf(routes[0])).toBeCloseTo(54, 0);
  });
});

describe('the straight way', () => {
  it('is the best route if the full search missed it', async () => {
    const { ask: askEngine } = await vi.importActual<typeof import('./job')>('./job');
    vi.mocked(ask).mockImplementation(async (job, name, requests, wind) => {
      const answers = await askEngine(job, name, requests, wind);
      const [request] = requests as EngineRouteRequest[];
      const [full] = answers as EngineResult<TimedRouteAnswer>[];
      if (name === 'findRoutes' && !request?.band && !request?.isQuick && full?.problem === null) {
        full.answer.finishUnixS += HOUR_S;
        full.answer.searchedFinishUnixS += HOUR_S;
      }
      return answers;
    });
    const best = await planner.findRoute(question());
    vi.mocked(ask).mockImplementation(askEngine);
    expect(best.origin).toBe(
      'Best is the straight way. The full search found only one that takes 1h00 longer. This can be chance, because near patchy calms the search is only good to about an hour.',
    );
    expect(hoursOf(best)).toBeCloseTo(6, 0);
  });
});

describe('limits', () => {
  const limits = { ...NO_LIMITS, windKn: 25, gustKn: 35, waveHeightM: 2 };

  it('asks for the limits that Passage, Departure and Day sail are missing', async () => {
    const passage = question({ mode: 'passage', limits: { ...limits, waveHeightM: null } });
    await expect(planner.findRoute(passage)).rejects.toThrow(
      'Passage needs a limit for waves. We found none for this boat, so set your own.',
    );
    for (const mode of ['departure', 'daySail'] as const)
      await expect(planner.findRoute(question({ mode, limits: NO_LIMITS }))).rejects.toThrow(
        'needs a limit for wind and gusts.',
      );
    const none = question({ mode: 'passage', limits: NO_LIMITS });
    await expect(planner.findRoute(none)).rejects.toThrow('a limit for wind, gusts and waves.');
    expect(loadWind).not.toHaveBeenCalled();
    expect(hoursOf(await planner.findRoute(question({ mode: 'passage', limits })))).toBeCloseTo(
      6,
      1,
    );
  });

  it('never breaks a limit without saying which, where and when', async () => {
    await blow(() => ({ speedKn: 30, fromDeg: 0 }));
    const { brokenLimits } = await planner.findRoute(question({ limits }));
    expect(brokenLimits).toHaveLength(1);
    expect(brokenLimits[0]).toMatchObject({ limit: 'wind', allowed: 25, timeUnixS: NOON });
  });

  it('counts an arrival at night as a broken limit', async () => {
    // On the equator at the equinox the sun is up from about 6 to 18, so 21:00 is night.
    const evening = question({ departureUnixS: RUN + 15 * HOUR_S, avoidsNightArrival: true });
    const [broken] = (await planner.findRoute(evening)).brokenLimits;
    expect(broken?.limit).toBe('nightArrival');
    const sunriseUnixS = broken?.limit === 'nightArrival' ? (broken.sunriseUnixS ?? 0) : 0;
    expect(Math.abs(sunriseUnixS - (RUN + 30 * HOUR_S))).toBeLessThan(0.25 * HOUR_S);
    const morning = question({ departureUnixS: RUN + 3 * HOUR_S, avoidsNightArrival: true });
    expect((await planner.findRoute(morning)).brokenLimits).toEqual([]);
  });
});

describe('limits that cannot be checked', () => {
  /** The made up wind has no gusts, and there are no waves. */
  const ask = question({ limits: { ...NO_LIMITS, gustKn: 35, waveHeightM: 2 } });

  it('names them for a route and for every time to leave', async () => {
    const { uncheckedLimits } = await planner.findRoute(ask);
    expect(uncheckedLimits.map(({ limit }) => limit)).toEqual(['gust', 'waveHeight']);
    const window = { firstUnixS: NOON, lastUnixS: NOON + 3 * HOUR_S, everyHours: 3 as const };
    const { departures } = await planner.compareDepartures(ask, window);
    for (const departure of departures) {
      expect(departure.problem === null && nameLimits(departure)).toBe(
        'not checked: gusts and waves',
      );
    }
  });

  it('names them for a change of boat or wind', async () => {
    const { trials } = await planner.tryChanges(ask, await planner.findRoute(ask));
    expect(trials[0]).toMatchObject({ faults: ['not checked: gusts and waves'] });
  });
});

describe('the same forecast for all routes', () => {
  it('never sets an old route against others in newer wind', async () => {
    const best = await planner.findRoute(question());
    vi.mocked(loadWind).mockResolvedValue(
      loaded('ECMWF', RUN + 6 * HOUR_S, await makeWind(RUN + 6 * HOUR_S, () => NORTH_WIND)),
    );
    await planner.findRoute(question({ course: to({ latDeg: 1, lonDeg: 1 }) }));
    const newer = 'The forecast has changed since this route. Press Route for a new one.';
    await expect(planner.compareRoutes(question(), best)).rejects.toThrow(newer);
    await expect(planner.tryChanges(question(), best)).rejects.toThrow(newer);
    await expect(planner.findSpareArea(question(), best)).rejects.toThrow(newer);
    await expect(planner.offerEnsemble(question(), best)).rejects.toThrow(newer);
  });

  it('a question about an old route that was stopped does not stop the loading of a new one', async () => {
    await planner.findRoute(question());
    const elsewhere = question({ course: to({ latDeg: 1, lonDeg: 1 }) });
    const next = planner.findRoute(elsewhere);
    const old = planner.compareRuns(question(), { signal: AbortSignal.abort(new Error('Old.')) });
    await expect(old).rejects.toThrow('Old.');
    expect((await next).track.length).toBeGreaterThan(1);
  });
});

describe('compareRoutes', () => {
  it('sets the best route against the straight way and a second model', async () => {
    // More wind to the north, so that the best way bends there.
    await blow(({ latDeg }) => ({ speedKn: latDeg >= 0.5 ? 10 : 5, fromDeg: 0 }));
    const ask = question({ boatJson: WIND_BOAT, course: to({ latDeg: 0, lonDeg: 4 }) });
    const best = await planner.findRoute(ask);
    const { others, reasons, isClose } = await planner.compareRoutes(ask, best);
    expect(others.map(({ name }) => name)).toEqual(['GFS only', 'Straight']);
    expect(vi.mocked(loadWind).mock.calls.at(-1)?.[0]).toMatchObject({ windSource: 'GFS' });
    const straight = others[1]?.route;
    expect(straight?.track.every(({ latDeg }) => Math.abs(latDeg) < 0.15)).toBe(true);
    expect(isClose).toBe(false);
    expect(reasons[0]).toMatch(/^Best beats Straight by \d+h\d\d\.$/);
    expect(reasons[1]).toMatch(/^It has more wind, /);
    expect(reasons[2]).toBe('With the wind of GFS alone the boat arrives at about the same time.');
  });

  it('never advises a straight way that breaks a limit', async () => {
    // Too much wind on the straight way between 1 and 3 degrees east, and enough around it.
    await blow(({ latDeg, lonDeg }) => {
      const isStormy = Math.abs(latDeg) < 0.75 && lonDeg >= 1 && lonDeg <= 3;
      return { speedKn: isStormy ? 40 : 10, fromDeg: 0 };
    });
    const ask = question({
      course: to({ latDeg: 0, lonDeg: 4 }),
      limits: { ...NO_LIMITS, windKn: 25 },
    });
    const best = await planner.findRoute(ask);
    expect(best.brokenLimits).toEqual([]);
    const { others, reasons } = await planner.compareRoutes(ask, best);
    expect(others[1]?.route?.brokenLimits).not.toEqual([]);
    expect(reasons[0]).toMatch(/^Straight is \d.* faster\. Do not take it: breaks a limit\.$/);
  });

  it('says that it is close in steady wind', async () => {
    const best = await planner.findRoute(question());
    const { reasons, isClose } = await planner.compareRoutes(question(), best);
    expect(isClose).toBe(true);
    expect(reasons[0]).toContain('less than 1 percent apart');
  });

  it('uses the last of several models alone', async () => {
    const [calm, windy] = [
      await makeWind(RUN, () => ({ speedKn: 5, fromDeg: 0 })),
      await makeWind(RUN, () => ({ speedKn: 10, fromDeg: 0 })),
    ];
    vi.mocked(loadWind).mockResolvedValue({
      files: [windy, calm],
      runs: ['HRRR', 'ECMWF'].map((model) => ({ model, timeUnixS: RUN })),
      notices: [],
    });
    const ask = question({ boatJson: WIND_BOAT });
    const best = await planner.findRoute(ask);
    const { others, reasons } = await planner.compareRoutes(ask, best);
    expect(reasons.at(-1)).toMatch(
      /^With the wind of ECMWF alone the boat arrives [56]h\d\d later\.$/,
    );
    expect(others[0]).toMatchObject({ name: 'ECMWF only', runs: [{ model: 'ECMWF' }] });
    expect(others[0]?.route && hoursOf(others[0].route)).toBeCloseTo(12, 0);
    expect(loadWind).toHaveBeenCalledTimes(1);
  });
});

describe('tryChanges', () => {
  it('sails with a slower boat, and with less and more wind', async () => {
    const ask = question({ boatJson: WIND_BOAT });
    await blow(() => ({ speedKn: 9, fromDeg: 0 }));
    const best = await planner.findRoute(ask);
    const { trials, changesSide, summary } = await planner.tryChanges(ask, best);
    const hours = trials.map((trial) =>
      trial.problem === null ? (trial.finishUnixS - NOON) / HOUR_S : NaN,
    );
    // The boat makes as many knots as there is wind.
    [9, 8.1, 8.1, 9.9].forEach((speedKn, i) => {
      expect(hours[i]).toBeCloseTo(60 / speedKn, 1);
    });
    expect(changesSide).toBe(false);
    expect(summary).toBe('The best side stays the same if boat or wind differ by 10 percent.');
  });
});

describe('faults of a change', () => {
  it('names a broken limit', async () => {
    await blow(() => ({ speedKn: 24, fromDeg: 0 }));
    const ask = question({ limits: { ...NO_LIMITS, windKn: 25 } });
    const { trials } = await planner.tryChanges(ask, await planner.findRoute(ask));
    expect(trials.map((trial) => trial.problem === null && trial.faults)).toEqual([
      [],
      [],
      [],
      ['breaks a limit'],
    ]);
  });

  it('says so if there are no sails for the wind', async () => {
    const ask = question({ boatJson: CALM_BOAT, departureUnixS: JUST_IN_TIME });
    const { trials } = await planner.tryChanges(ask, await planner.findRoute(ask));
    expect(trials.at(-1)).toMatchObject({ faults: ['no sails for the wind'] });
  });
});

describe('ensemble', () => {
  /** Departure needs these two, and no wind here comes near them. */
  const WIDE_LIMITS = { ...NO_LIMITS, windKn: 99, gustKn: 99 };
  /** Light wind on the straight way, and good wind from half a degree out on one side. */
  const member = (windySide: 1 | -1) =>
    makeWind(RUN, ({ latDeg }) => ({ speedKn: latDeg * windySide >= 0.5 ? 10 : 5, fromDeg: 90 }));
  const ask = question({ boatJson: WIND_BOAT, course: to({ latDeg: 0, lonDeg: -4 }) });
  const offer = (downloadBytes: number): EnsembleOffer =>
    ({
      downloadBytes,
      runTimeUnixS: RUN,
      notices: ['Ensemble notice.'],
    }) as unknown as EnsembleOffer;

  async function serve(sides: (1 | -1)[]) {
    vi.mocked(findEnsemble).mockResolvedValue(offer(5_000_000));
    const members = await Promise.all(sides.map(member));
    vi.mocked(loadEnsemble).mockImplementation((_, onProgress) => {
      onProgress({ doneBytes: 2_000_000, totalBytes: 5_000_000 });
      onProgress({ doneBytes: 5_000_000, totalBytes: 5_000_000 });
      return Promise.resolve({ members, runTimeUnixS: RUN, notices: ['Ensemble notice.'] });
    });
  }

  it('finds the choices, sails each through all members and picks one', async () => {
    await serve([1, 1, 1, -1]);
    const best = await planner.findRoute(ask);
    const size = await planner.offerEnsemble(ask, best);
    expect(size.downloadBytes).toBe(5_000_000);
    expect(loadEnsemble).not.toHaveBeenCalled();

    const progress: string[] = [];
    const work = { onProgress: ({ text }: { text: string }) => progress.push(text) };
    const answer = await planner.routeEnsemble(size, work);
    expect(answer.choices.map(({ name, ownRoutes }) => [name, ownRoutes])).toEqual([
      ['south side', 1],
      ['north side', 3],
    ]);
    const [south, north] = answer.choices;
    expect(north?.winShare).toBe(0.75);
    // Each side is as slow as the other one in the wrong members, to about the 1 percent that a
    // quick search can be off.
    expect((south?.worstS ?? 0) / (north?.worstS ?? 1)).toBeCloseTo(1, 2);
    expect(north?.averageS).toBeLessThan(south?.averageS ?? 0);
    expect(answer.picked?.name).toBe('north side');
    expect(answer.reasons[1]).toBe('It is the fastest in 3 of 4 members.');
    expect(answer.notices).toEqual(['Ensemble notice.']);
    // The band reaches 24 miles to each side of a way that goes 30 miles north.
    expect(Math.max(...(answer.route?.track ?? []).map(({ latDeg }) => latDeg))).toBeGreaterThan(
      0.09,
    );
    expect(progress).toContain('Loading the ensemble, 2 of 5 MB');
    expect(progress).toContain('Preparing the ensemble');

    await planner.routeEnsemble(size);
    expect(loadEnsemble).toHaveBeenCalledTimes(1);
  });

  async function sailIn(windsKn: number[], more: Partial<Question>) {
    vi.mocked(findEnsemble).mockResolvedValue(offer(5_000_000));
    const members = await Promise.all(
      windsKn.map((speedKn) => makeWind(RUN, () => ({ speedKn, fromDeg: 0 }))),
    );
    vi.mocked(loadEnsemble).mockResolvedValue({ members, runTimeUnixS: RUN, notices: [] });
    const asked = question({ mode: 'departure', limits: WIDE_LIMITS, ...more });
    const best = await planner.findRoute(asked);
    return planner.routeEnsemble(await planner.offerEnsemble(asked, best));
  }

  it('counts the members in which a limit breaks', async () => {
    const limits = { ...WIDE_LIMITS, windKn: 25 };
    const { choices, windKn } = await sailIn([20, 24, 30, 22], { limits });
    expect(choices[0]?.insideLimitsShare).toBe(0.75);
    expect(windKn).toBeCloseTo(24, 0);
  });

  it('counts a member without sails for its wind as outside the limits, and says why', async () => {
    const { choices, picked, reasons, notices } = await sailIn([16.5, 17, 18, 15], {
      boatJson: CALM_BOAT,
      departureUnixS: JUST_IN_TIME,
    });
    expect(choices[0]).toMatchObject({ insideLimitsShare: 0.25, averagedMembers: 1, worstS: null });
    expect(picked).toBeNull();
    expect(reasons[1]).toBe('The best of them, same way, does in 1 of 4.');
    expect(notices).toEqual([
      'Ensemble notice.',
      'In 3 of 4 members the route is not safe: no sails for the wind. They count as outside the limits and have no time.',
      // The wind here has no gusts.
      'In 4 of 4 members not every limit could be checked on the route.',
    ]);
  });

  it('says in how many members a limit could not be checked', async () => {
    const { notices } = await sailIn([15, 16], { limits: { ...WIDE_LIMITS, waveHeightM: 2 } });
    expect(notices).toEqual([
      'Ensemble notice.',
      'In 2 of 2 members not every limit could be checked on the route.',
    ]);
  });

  it('loads only the water near the route if the whole area is a large download', async () => {
    const best = await planner.findRoute(ask);
    vi.mocked(findEnsemble)
      .mockResolvedValueOnce(offer(264_000_000))
      .mockResolvedValueOnce(offer(60_000_000));
    const { downloadBytes, area, notices } = await planner.offerEnsemble(ask, best);
    expect(downloadBytes).toBe(60_000_000);
    expect(notices.slice(-2)).toEqual([
      'The whole area would be a large download.',
      'The ensemble is loaded only near the best route. Ways that are further out are not compared.',
    ]);
    // 10 percent of 240 miles to each side of a route along the equator.
    expect(area.northDeg).toBeLessThan(0.7);
  });
});

describe('areas', () => {
  it('shows where the boat can be and lose 2 percent at most', async () => {
    const best = await planner.findRoute(question());
    const [area] = await planner.findSpareArea(question(), best);
    const latsNm = area?.cells.map(({ latDeg }) => Math.abs(latDeg * 60)) ?? [];
    // Two legs of 30.6 miles instead of 30 reach 6 miles out to each side.
    expect(Math.max(...latsNm)).toBeGreaterThan(4.5);
    expect(Math.max(...latsNm)).toBeLessThan(7.5);
  });

  it('gives one area for each leg of a course', async () => {
    const course = question({ course: to(START, [EAST_60]) });
    const best = await planner.findRoute(course);
    const areas = await planner.findSpareArea(course, best);
    expect(areas).toHaveLength(2);
    expect(areas[1]?.cells[0]?.earliestArrivalUnixS).toBeGreaterThan(NOON + 5.9 * HOUR_S);
  });

  it('shows where a day sail can go', async () => {
    const { cells } = await planner.findDaySailArea(question(), NOON + 6 * HOUR_S);
    const furthestNm = Math.max(...cells.map((cell) => distanceNm(START, cell)));
    // 3 hours out and 3 back at 10 kn.
    expect(furthestNm).toBeGreaterThan(28);
    expect(furthestNm).toBeLessThan(31);
    await expect(planner.findDaySailArea(question(), NOON)).rejects.toThrow('Change one of them');
  });

  it('sails out to a place and back, and says how late that is', async () => {
    const { route, spareS } = await planner.sailOutAndBack(question(), EAST_60, NOON + 10 * HOUR_S);
    expect(hoursOf(route)).toBeCloseTo(12, 1);
    expect(spareS / HOUR_S).toBeCloseTo(-2, 1);
  });
});

describe('compareDepartures', () => {
  it('finds the first time to leave that keeps the limits, and loads once', async () => {
    // Too much wind until 24:00.
    await blow(({ hour }) => ({ speedKn: hour <= 24 ? 30 : 15, fromDeg: 0 }));
    const window = { firstUnixS: NOON, lastUnixS: NOON + 24 * HOUR_S, everyHours: 3 as const };
    const ask = question({ limits: { ...NO_LIMITS, windKn: 25 } });
    const { departures, best } = await planner.compareDepartures(ask, window);
    expect(departures).toHaveLength(9);
    expect(loadWind).toHaveBeenCalledTimes(1);
    // The wind goes from 30 to 15 between 24:00 and 27:00 and is below 25 from 25:00.
    expect(best?.departureUnixS).toBe(NOON + 15 * HOUR_S);
    expect(departures[0]).toMatchObject({ problem: null, brokenLimits: [{ limit: 'wind' }] });
  });
});

describe('compareRuns', () => {
  it('names what is wrong with a route on an older run', async () => {
    const file = await makeWind(RUN - 48 * HOUR_S, () => ({ speedKn: 30, fromDeg: 0 }));
    vi.mocked(loadWind).mockImplementation((_source, _area, _span, beforeUnixS) =>
      Promise.resolve(loaded('ECMWF', Math.min(RUN, beforeUnixS), file)),
    );
    const { runs } = await planner.compareRuns(question({ limits: { ...NO_LIMITS, windKn: 25 } }));
    expect(runs[0]).toMatchObject({ faults: ['breaks a limit'] });
  });

  /** The best way goes to the side that has the wind. */
  const windOn = (side: 1 | -1, runTimeUnixS: number) =>
    makeWind(runTimeUnixS, ({ latDeg }) => ({
      speedKn: latDeg * side >= 0.5 ? 10 : 5,
      fromDeg: 90,
    }));
  const ask = question({ boatJson: WIND_BOAT, course: to({ latDeg: 0, lonDeg: -4 }) });

  it('goes back run by run and tells when the best side changes', async () => {
    const files = [await windOn(1, RUN), await windOn(-1, RUN - 12 * HOUR_S)];
    vi.mocked(loadWind).mockImplementation((_source, _area, _span, beforeUnixS) => {
      const run = [RUN, RUN - 12 * HOUR_S].find((time) => time <= beforeUnixS);
      if (run === undefined) return Promise.reject(new Error('There is no older run.'));
      return Promise.resolve(loaded('ECMWF', run, files[run === RUN ? 0 : 1] ?? new Uint8Array()));
    });
    const { runs, isSettled, summary, notices } = await planner.compareRuns(ask);
    expect(runs.map((run) => [run.runs[0]?.timeUnixS, run.problem === null && run.side])).toEqual([
      [RUN, 'north side'],
      [RUN - 12 * HOUR_S, 'south side'],
    ]);
    expect(isSettled).toBe(false);
    expect(summary).toContain('the choice is not settled yet');
    expect(notices).toEqual(['Only 2 forecast runs could be compared. There is no older run.']);
  });

  it('compares five runs and is settled if all agree', async () => {
    const file = await windOn(1, RUN - 48 * HOUR_S);
    vi.mocked(loadWind).mockImplementation((_source, _area, _span, beforeUnixS) =>
      Promise.resolve(loaded('ECMWF', Math.min(RUN, beforeUnixS), file)),
    );
    const { runs, isSettled } = await planner.compareRuns(ask);
    expect(runs).toHaveLength(5);
    expect(isSettled).toBe(true);
  });
});

describe('watchForNewRuns', () => {
  it('tells of a newer run once it is complete, and the next question loads it', async () => {
    await planner.findRoute(question());
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const found: number[] = [];
    const stop = planner.watchForNewRuns(({ timeUnixS }) => found.push(timeUnixS));
    const offer = (timeUnixS: number) => {
      vi.mocked(chooseRun).mockResolvedValue({ run: { timeUnixS } as ForecastRun, notices: [] });
      return vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    };
    await offer(RUN);
    expect(found).toEqual([]);
    await offer(RUN + 6 * HOUR_S);
    expect(found).toEqual([RUN + 6 * HOUR_S]);
    await planner.findRoute(question());
    expect(loadWind).toHaveBeenCalledTimes(2);
    stop();
  });
});
