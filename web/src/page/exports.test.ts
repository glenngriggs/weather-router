import { expect, test } from 'vitest';
import { toCsv, toGpx, toPol } from './exports';
import { sailLegs } from './testTrack';

const TABLE = {
  speeds: [
    { wind_kn: 6, angles_deg: [50, 90, 180], speeds_kn: [4, 6, 2] },
    { wind_kn: 10, angles_deg: [47.5, 90, 180], speeds_kn: [6, 9, 5.004] },
  ],
};

test('writes the points to steer for as a route and every point as a track', () => {
  const track = sailLegs([
    { headingDeg: 45, minutes: 30 },
    { headingDeg: -45, minutes: 30 },
  ]);
  const route = ['Leave', 'Tack', 'Arrive'].map((action, i) => ({
    ...(track[i * 30] ?? { latDeg: 0, lonDeg: 0, timeUnixS: 0 }),
    action,
  }));
  const gpx = toGpx('Point <A> & B', route, track);
  expect(gpx).toContain('<name>Point &lt;A&gt; &amp; B</name>');
  expect(gpx.match(/<rtept /g)).toHaveLength(3);
  expect(gpx.match(/<trkpt /g)).toHaveLength(61);
  expect(gpx).toContain(
    '<rtept lat="0.058926" lon="0.058926"><time>1970-01-01T00:30:00Z</time><name>Tack</name></rtept>',
  );
  expect(gpx).toContain('<time>1970-01-01T01:00:00Z</time><name>Arrive</name>');
});

test('fills the angles that one wind speed has and another has not', () => {
  expect(toPol(TABLE)).toBe(
    ['TWA\\TWS\t6\t10', '0\t0\t0', '47.5\t0\t6', '50\t4\t6.18', '90\t6\t9', '180\t2\t5', ''].join(
      '\n',
    ),
  );
  expect(toCsv(TABLE).split('\n')[3]).toBe('50,4,6.18');
});

test('writes no speed for angles at which the boat can carry no sails', () => {
  const angles_deg = [50, 60, 90, 180];
  const gale = { wind_kn: 35, angles_deg, speeds_kn: [7, 8, 15, 12], no_sails_deg: [[60, 90]] };
  const light = { wind_kn: 6, angles_deg: [50, 75, 180], speeds_kn: [4, 6, 2] };
  const rows = toCsv({ speeds: [light, gale] }).split('\n');
  expect(rows.slice(3, 6)).toEqual(['60,4.8,8', '75,6,0', '90,5.43,15']);
});
