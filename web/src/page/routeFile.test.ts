import { expect, test, vi } from 'vitest';
import { callOnce } from '../engine/engine';
import { courseChanges } from './courseChanges';
import { makeRouteFile } from './routeFile';
import { sailLegs } from './testTrack';

vi.mock('../engine/engine');

const track = sailLegs([
  { headingDeg: 0, minutes: 60 },
  { headingDeg: 90, minutes: 60 },
]);
const changes = courseChanges(track);
const make = (touches = [] as { latDeg: number; lonDeg: number }[]) =>
  makeRouteFile('Here to there', { track, touches }, changes, {
    closedAreas: [],
    leastDepth: '6ft',
  });

test('names the points that keep the route off the land', async () => {
  vi.mocked(callOnce).mockResolvedValue([0, 30, 60, track.length - 1]);
  const { gpx, notice } = await make();
  expect(vi.mocked(callOnce).mock.lastCall?.[1]).toMatchObject({
    corners: [0, 60, 120],
    leastDepth: '6ft',
  });
  expect([...gpx.matchAll(/<name>(.*?)<\/name><\/rtept>/g)].map(([, name]) => name)).toEqual([
    'Leave',
    'Bend',
    'Tack',
    'Arrive',
  ]);
  expect(notice).toBe('');
});

test('leaves the route out if its legs cannot be kept off the land, and says so', async () => {
  vi.mocked(callOnce).mockRejectedValue(new Error('The coastline could not be loaded.'));
  const unchecked = await make();
  expect(unchecked.gpx).not.toContain('<rte>');
  expect(unchecked.gpx).toContain('<trkpt');
  expect(unchecked.notice).toContain('only the track');
  expect(unchecked.notice).toContain('The coastline could not be loaded.');

  vi.mocked(callOnce).mockResolvedValue([0, track.length - 1]);
  const touching = await make([{ latDeg: 0, lonDeg: 0 }]);
  expect(touching.gpx).not.toContain('<rte>');
  expect(touching.notice).toContain('touches land');
});
