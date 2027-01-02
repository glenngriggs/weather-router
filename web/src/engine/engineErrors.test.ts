import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { explainProblem, isWithoutWay } from './engineErrors';

test('says what happened and what to do', () => {
  expect(explainProblem(new Error('the finish is on land'))).toBe(
    'The finish is on land. Move it to the water.',
  );
  expect(explainProblem(new Error('leg 2: the start is on land'))).toBe(
    'On leg 2 of the course: The start is on land. Move it to the water.',
  );
  expect(explainProblem(new Error('The wind factor has to be a number above zero.'))).toBe(
    'The wind factor has to be a number above zero.',
  );
});

test('says that the way around an island may be closed on the map', () => {
  const ends = 'the boat does not reach the finish before the forecast ends';
  expect(explainProblem(new Error(`leg 1: ${ends}`))).toContain('closed on our map');
  expect(explainProblem(new Error(ends))).not.toContain('our map');
});

test('says that the water may be too shallow, and what to choose instead', () => {
  const closed = new Error('there is no way over water from the start to the finish');
  expect(explainProblem(closed)).not.toContain('ft');
  expect(explainProblem(closed, '12ft')).toContain(
    'The charts may leave no way that is 12 ft deep. Or set the depth to 6 ft, 3 ft or off in the settings.',
  );
  expect(explainProblem(closed, '6ft')).toContain(
    'Or set the depth to 3 ft or off in the settings.',
  );
  expect(explainProblem(closed, '3ft')).toContain('Or switch the depth off in the settings.');
  expect(explainProblem(new Error('leg 2: the start is on land'), '6ft')).toContain(
    'shallower than 6 ft',
  );
  expect(
    explainProblem(new Error('the start and the finish are the same place'), '6ft'),
  ).not.toContain('ft');
});

test('has advice for every reason that the engine gives for no route', () => {
  const read = (name: string) => readFileSync(`../engine/src/${name}.rs`, 'utf8');
  const reasons = ['route', 'plan', 'simulator'].flatMap((name) =>
    [...read(name).matchAll(/#\[error\("([^"]+)"\)\]/g)].map((match) => match[1] ?? ''),
  );
  expect(reasons.length).toBeGreaterThan(10);
  for (const reason of reasons.filter((text) => !text.includes('{error}'))) {
    expect(explainProblem(reason).split('. ').length, reason).toBe(2);
  }
});

test('knows that no way is left, in the words of the engine and in its own', () => {
  const closed = 'there is no way over water from the start to the finish';
  expect(isWithoutWay(closed)).toBe(true);
  expect(isWithoutWay(new Error(explainProblem(new Error(closed), '6ft')))).toBe(true);
  expect(isWithoutWay(new Error(explainProblem(new Error('the start is on land'))))).toBe(false);
});
