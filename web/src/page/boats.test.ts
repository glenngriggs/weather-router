import { expect, test } from 'vitest';
import type { RaceCheck } from '../planning/boats';
import {
  BOATS,
  boatOf,
  explainFactors,
  explainGrade,
  limitsFor,
  loadBoatFile,
  loadDrafts,
  loadTable,
  shortLabel,
  type Boat,
} from './boats';
import { NO_OWN_LIMITS } from './settings';

const check = (more: Partial<RaceCheck>): RaceCheck => ({
  grade: null,
  error: null,
  races: [],
  performance: { race: 0.95, passage: 0.85, day_sail: 0.8 },
  performance_is_guessed: true,
  ...more,
});
const race = { event: 'x', year: 2024, course: 'x', boats: 1, real_over_table_time: 1.1 };
const boat = (more: Partial<RaceCheck>): Boat => ({ ...boatOf('f-27'), check: check(more) });

test('lists the trimarans first and then the boats with a fixed keel', () => {
  expect(BOATS).toHaveLength(15);
  expect(BOATS.filter(({ hasFixedKeel }) => hasFixedKeel)).toEqual(BOATS.slice(13));
  expect(BOATS.slice(13).map(shortLabel)).toEqual([
    'First 36.7, no grade, race times 14.2% off',
    'J/109, no grade, race times 11.0% off',
  ]);
});

test('has the draft of a fixed keel, which is the same at all times', async () => {
  expect(await loadDrafts(boatOf('j-109'))).toEqual({ keelM: 2.13 });
  expect(await loadDrafts(boatOf('first-36.7'))).toEqual({ keelM: 2.2 });
});

test('puts the missing grade and the real error next to the name', () => {
  expect(shortLabel(boat({ error: 0.138, races: [race] }))).toBe(
    'F-27, no grade, race times 13.8% off',
  );
  expect(shortLabel(boat({}))).toBe('F-27, no grade, not checked');
  expect(shortLabel(boat({ grade: 'B', error: 0.08 }))).toBe('F-27, grade B, race times 8.0% off');
});

test('says in words what the check found', () => {
  const races = Array.from({ length: 18 }, () => race);
  expect(explainGrade(boat({ error: 0.138, races }))).toBe(
    'No grade. In 18 races our times for the F-27 were off by 13.8% on average. A boat needs 10 percent or less to get a grade.',
  );
  expect(explainGrade(boat({ error: 0.09, races }))).toContain('No grade.');
  expect(explainGrade(boat({ error: 0.09, races, grade: 'A' }))).toMatch(/^Grade A\. In 18 races/);
  expect(explainGrade(boat({ races: [race] }))).toContain('only 1 race');
  expect(explainGrade(boat({}))).toContain('We found no race results');
});

test('says next to the error how many races our router found no route for', () => {
  const races = Array.from({ length: 18 }, () => race);
  const missed = (count: number, more: Partial<RaceCheck> = { error: 0.138, races }) =>
    explainGrade(boat({ ...more, races_without_answer: count }));
  expect(missed(0)).toBe(explainGrade(boat({ error: 0.138, races })));
  expect(missed(1)).toContain(
    'off by 13.8% on average. In 1 more race we found no route although real boats finished, which the average leaves out and which rules out a grade.',
  );
  expect(missed(2)).toContain('In 2 more races we found no route');
  expect(missed(1, {})).toMatch(/We have only 1 race .* In 1 of them we found no route/);
  expect(missed(1, { races: [race] })).toMatch(/We have only 2 races .* In 1 of them we found no/);
});

test('does not blame too few races if a race without a route is the reason', () => {
  const races = Array.from({ length: 18 }, () => race);
  const text = explainGrade(boat({ error: 0.09, races, races_without_answer: 1 }));
  expect(text).toMatch(/^No grade\..*rules out a grade\.$/);
  expect(text).not.toContain('That would do');
});

test('takes the limits of the manual and those of the sailor over them', () => {
  const own = { ...NO_OWN_LIMITS, limits: { gustKn: 30, waveHeightM: 1.8 } };
  expect(limitsFor(boatOf('f-31r'), own, 'passage')).toMatchObject({
    windKn: 25,
    gustKn: 30,
    waveHeightM: 1.8,
    windOnTheBowKn: null,
  });
  expect(Object.values(limitsFor(boatOf('f-31r'), own, 'race'))).toEqual(Array(6).fill(null));
});

test('loads the racing weight for a race only', async () => {
  const f27 = boatOf('f-27');
  const [race, daySail, passage, departure] = await Promise.all([
    loadTable(f27, 'race'),
    loadTable(f27, 'daySail'),
    loadTable(f27, 'passage'),
    loadTable(f27, 'departure'),
  ]);
  expect(daySail).toBe(passage);
  expect(passage).toBe(departure);
  expect(race).not.toBe(passage);
});

test('says why a factor is above 100 percent, and what comes from few boats', () => {
  const withRace = (id: string, race: number): Boat => {
    const performance = { race, passage: 0.9, day_sail: 0.8 };
    return { ...boatOf(id), check: check({ performance }) };
  };
  expect(explainFactors(withRace('f-27', 1.01))).toContain('the faster quarter of a fleet');
  expect(explainFactors(withRace('f-27', 0.99))).toBe('');
  expect(explainFactors(withRace('f-31r', 0.98))).toMatch(/^Two boats sailed more than half/);
  expect(explainFactors(withRace('f-28r', 1.13))).toMatch(/^One fast boat sailed most/);
});

test('knows the depth of a rudder wherever the specs have measured it from the water', async () => {
  for (const boat of BOATS) {
    const { specs } = await loadBoatFile(boat);
    const drafts = await loadDrafts(boat);
    if ('keelM' in drafts) continue;
    const { hullM, boardDownM, rudder } = drafts;
    const { chosen, values = [] } = specs.rudder_area_m2 ?? {};
    const note = values.find(({ value }) => value === chosen)?.note ?? '';
    const measured = /waterline.* ([\d.]+) m deep/.exec(note)?.[1];
    expect(rudder?.depthM, boat.id).toBe(measured === undefined ? undefined : Number(measured));
    if (!rudder) continue;
    expect(rudder.depthM, boat.id).toBeGreaterThan(hullM);
    expect(rudder.depthM, boat.id).toBeLessThan(boardDownM);
  }
});

test('names the boat whose drawing the specs say the rudder was measured on', async () => {
  const masts = await Promise.all(
    BOATS.map(async (boat) => {
      const { specs } = await loadBoatFile(boat);
      return { name: boat.name, mastM: specs.mast_height_above_deck_m?.chosen };
    }),
  );
  for (const boat of BOATS) {
    const drafts = await loadDrafts(boat);
    if ('keelM' in drafts || !drafts.rudder) continue;
    const { rudder } = drafts;
    const { chosen, why, values } = (await loadBoatFile(boat)).specs.rudder_area_m2 ?? {};
    const { note = '', source = '' } = values?.find(({ value }) => value === chosen) ?? {};
    const mastM = /the ([\d.]+) m mast/.exec(note)?.[1];
    const named =
      /From the (F-\w+) drawing/.exec(why ?? '') ??
      /the (F-\w+) mast/.exec(note) ??
      /\/(F-\d+)stock/.exec(source);
    const ofMast = masts.filter((other) => mastM && other.mastM === Number(mastM));
    const drawn = mastM ? ofMast.map(({ name }) => name) : [named?.[1] ?? boat.name];
    expect(drawn, boat.id).toEqual([rudder.drawingOf]);
  }
});
