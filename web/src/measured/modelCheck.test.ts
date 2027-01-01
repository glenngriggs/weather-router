import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileVersion } from '../weather/bucket';
import type { OpenMeteoModel } from '../weather/openMeteoModels';
import { findRunAt } from '../weather/openMeteoReader';
import { readAtPlaces } from '../weather/pointReader';
import { checkModels, describeCheck, turnDeg, type ModelCheck } from './modelCheck';
import { loadObservations, type Station } from './observations';

vi.mock('./observations');
vi.mock('../weather/pointReader');
vi.mock('../weather/openMeteoReader', { spy: true });

const HOUR_S = 3600;
const FIRST_HOUR = Date.parse('2026-12-29T09:00Z') / 1000;
const HOURS = Array.from({ length: 48 }, (_, i) => FIRST_HOUR + i * HOUR_S);
const NEWEST = FIRST_HOUR + 47 * HOUR_S;
const M_PER_S_PER_KN = 1852 / HOUR_S;

const NEWPORT_TO_BLOCK_ISLAND = [
  { latDeg: 41.4, lonDeg: -71.3 },
  { latDeg: 41.2, lonDeg: -71.5 },
];
const CHICAGO_TO_MILWAUKEE = [
  { latDeg: 41.9, lonDeg: -87.5 },
  { latDeg: 43.0, lonDeg: -87.8 },
];

/** A station that measured the same wind all the time. */
function station(id: string, latDeg: number, lonDeg: number, speedKn = 10, fromDeg = 355): Station {
  return {
    id,
    name: id,
    latDeg,
    lonDeg,
    speedsKn: HOURS.map(() => speedKn),
    fromDeg: HOURS.map(() => fromDeg),
  };
}

const THREE_STATIONS = [
  station('44097', 40.97, -71.13),
  station('44085', 41.39, -71.03),
  station('BUZM3', 41.4, -71.6),
];

function measure(stations: Station[]): void {
  vi.mocked(loadObservations).mockResolvedValue({ hoursUnixS: HOURS, stations, notices: [] });
}

/** Every model has the same wind everywhere, from true north by east. */
function forecast(speedKn: number, fromDeg: number): void {
  vi.mocked(findRunAt).mockImplementation((model: OpenMeteoModel, timeUnixS) => {
    const file = {} as FileVersion;
    const files = new Map(model.variables.names.map((name) => [name, file]));
    return Promise.resolve({ model, folder: '', timeUnixS, validTimesUnixS: [], files });
  });
  vi.mocked(readAtPlaces).mockImplementation((_, __, variable, ___, places) => {
    const speed = speedKn * M_PER_S_PER_KN;
    const fromRad = (fromDeg * Math.PI) / 180;
    const value = variable.includes('_u_')
      ? -speed * Math.sin(fromRad)
      : variable.includes('_v_')
        ? -speed * Math.cos(fromRad)
        : variable.includes('speed')
          ? speed
          : fromDeg;
    const values = new Float32Array(HOURS.length).fill(value);
    return Promise.resolve({ timesUnixS: HOURS, places: places.map(() => values) });
  });
}

beforeEach(() => {
  measure(THREE_STATIONS);
  forecast(8.8, 9);
});
afterEach(() => vi.clearAllMocks());

const checkNear = (way = NEWPORT_TO_BLOCK_ISLAND, now = NEWEST + HOUR_S) => checkModels(way, now);

it('compares speed and direction, also across north', async () => {
  const { checks, notices } = await checkNear();
  const ecmwf = checks.find(({ model }) => model === 'ECMWF');
  expect(ecmwf?.speedErrorKn).toBeCloseTo(-1.2);
  expect(ecmwf?.directionErrorDeg).toBeCloseTo(14);
  expect(ecmwf && describeCheck(ecmwf)).toBe(
    'ECMWF: 1.2 kn too light, direction 14° off, mostly clockwise, 3 stations',
  );
  expect(checks.map(({ model }) => model)).toEqual(['HRRR', 'RRFS', 'ECMWF']);
  expect(notices).toEqual([]);
});

it('turns the wind of HRRR from its map grid to true north', async () => {
  const { checks } = await checkNear();
  // The grid is turned by sin(38.5) times the 26.2 degrees from its middle, 97.5 W.
  const gridDeg = 0.6225 * 26.2;
  expect(checks[0]?.directionErrorDeg).toBeCloseTo(14 + gridDeg, 0);
});

it('uses a run from at least 12 hours before the first reading', async () => {
  const { checks } = await checkNear();
  // The newest reading is from 08:00 on December 31, so the first is from 09:00 the day before.
  expect(checks[0]?.runTimeUnixS).toBe(Date.parse('2026-12-29T18:00Z') / 1000);
  expect(checks[0]?.hoursAhead).toEqual({ first: 15, last: 38 });
});

it('takes the run before it if that one is missing, and says so if both are', async () => {
  vi.mocked(findRunAt).mockResolvedValueOnce(null);
  expect((await checkNear()).checks).toHaveLength(3);
  vi.mocked(findRunAt).mockResolvedValue(null);
  const { checks, notices } = await checkNear();
  expect(checks).toEqual([]);
  expect(notices).toContain('There is no HRRR run from yesterday to compare with measured wind.');
});

it('gives a reason once if two models fail for the same one', async () => {
  const DOWN = 'Could not reach the weather server.';
  vi.mocked(findRunAt).mockRejectedValue(new Error(DOWN));
  expect((await checkNear()).notices).toEqual([DOWN]);
});

it('gives no direction when the wind was light', async () => {
  measure(THREE_STATIONS.map((s) => ({ ...s, speedsKn: HOURS.map(() => 3) })));
  const { checks } = await checkNear();
  expect(checks[0]?.directionErrorDeg).toBeNull();
});

it('gives no direction from a few hours of steady wind', async () => {
  const gustyHours = (count: number) =>
    THREE_STATIONS.map((s) => ({
      ...s,
      speedsKn: HOURS.map((_, i) => (i >= 48 - count ? 10 : 3)),
    }));
  measure(gustyHours(3));
  expect((await checkNear()).checks[0]?.directionErrorDeg).toBeNull();
  measure(gustyHours(12));
  expect((await checkNear()).checks[0]?.directionErrorDeg).not.toBeNull();
});

it('says that errors to both sides are not to one side', async () => {
  // The forecast is from 9 degrees: 14 to one side of the first, 16 to the other of the second.
  measure([station('44097', 40.97, -71.13, 10, 355), station('44085', 41.39, -71.03, 10, 25)]);
  const { checks } = await checkNear();
  const ecmwf = checks.find(({ model }) => model === 'ECMWF');
  expect(ecmwf?.directionErrorDeg).toBeCloseTo(15);
  expect(ecmwf?.turnedDeg).toBeCloseTo(-1);
  expect(ecmwf && describeCheck(ecmwf)).toContain('direction 15° off, to both sides');
});

it('leaves out stations that are far away, silent or next to another one', async () => {
  const silent = { ...station('44020', 41.5, -70.3), speedsKn: HOURS.map(() => null) };
  const besideAnother = station('NEXT1', 41.41, -71.6);
  const farAway = station('44013', 42.35, -70.65);
  measure([...THREE_STATIONS, silent, besideAnother, farAway]);
  const { checks } = await checkNear();
  expect(checks[0]?.stations).toBe(3);
});

it('says when there are too few stations, or none', async () => {
  measure(THREE_STATIONS.slice(0, 2));
  expect((await checkNear()).notices).toEqual([expect.stringContaining('fewer than 3 stations')]);
  measure([]);
  expect(await checkNear()).toEqual({
    checks: [],
    notices: [expect.stringContaining('No station near')],
  });
});

it('says when the readings are old', async () => {
  const { notices } = await checkNear(NEWPORT_TO_BLOCK_ISLAND, NEWEST + 9 * HOUR_S);
  expect(notices).toEqual([expect.stringContaining('9 hours old')]);
});

it('says that the lakes have no buoys in winter', async () => {
  measure([
    station('CHII2', 42, -87.5),
    station('MLWW3', 43, -87.9),
    station('KNSW3', 42.6, -87.8),
  ]);
  expect((await checkNear(CHICAGO_TO_MILWAUKEE)).notices).toEqual([
    expect.stringContaining('Great Lakes'),
  ]);
});

it('gives the reason if the measured wind cannot be loaded', async () => {
  vi.mocked(loadObservations).mockRejectedValue(new Error('No file.'));
  expect(await checkNear()).toEqual({ checks: [], notices: ['No file.'] });
});

it('measures angles the short way around', () => {
  expect(turnDeg(350, 10)).toBe(-20);
  expect(turnDeg(10, 350)).toBe(20);
  expect(turnDeg(-5, 355)).toBe(0);
  expect(Math.abs(turnDeg(90, 270))).toBe(180);
});

it('writes one line for each model', () => {
  const check: ModelCheck = {
    model: 'RRFS',
    runTimeUnixS: 0,
    hoursAhead: { first: 12, last: 35 },
    speedErrorKn: 0.04,
    directionErrorDeg: null,
    turnedDeg: null,
    stations: 1,
  };
  expect(describeCheck(check)).toBe(
    'RRFS: right speed on average, too little wind to compare directions, 1 station',
  );
});
