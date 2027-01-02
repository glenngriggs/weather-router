import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import type { TrackPoint } from '../engine/engine';
import { Answer, type Basis } from './answer.svelte';
import { boatOf } from './boats';
import { Session } from './session.svelte';
import { sailLegs } from './testTrack';
import Timeline from './Timeline.svelte';

const sailed = sailLegs([{ headingDeg: 90, minutes: 60 }]);

function show(track: TrackPoint[]): string {
  const place = { label: 'Here', latDeg: 0, lonDeg: 0, zone: 'UTC' };
  const question = { mode: 'passage', leastDepth: 'off' };
  const route = { track, departureUnixS: 0, finishUnixS: 3600, markPoints: [] };
  const basis = { from: place, to: place, boat: boatOf('f-27'), plan: { question }, route };
  const answer = new Answer(basis as unknown as Basis);
  return render(Timeline, { props: { session: new Session(), answer } }).body;
}

test('prints the graph as wide as it is on the screen, or it would not fit the hours above it', () => {
  // Timeline.svelte says how wide, and the rules for paper have to use it.
  const [, drawnPx] = /<svg width="(\d+)"/.exec(show(sailed)) ?? [];
  expect(drawnPx).toBeDefined();
  expect(show(sailed)).toContain(`--print-width: ${drawnPx}px`);
  const styles = readFileSync('src/page/styles.css', 'utf8');
  const papers = [...styles.matchAll(/^@media print \{.*?^\}/gms)].join('\n');
  const [timeline] = /^ {2}\.timeline \{.*?\}/ms.exec(papers) ?? [];
  expect(timeline).toMatch(/[^-]width: [^;]*var\(--print-width\)/);
  expect(timeline).toContain('zoom: var(--print-zoom)');
});

test('calls the highest gust a known one if a part of the route has none', () => {
  const gusty: TrackPoint[] = sailed.map((point) => ({ ...point, gustKn: 30 }));
  expect(show(gusty)).toContain('the highest gust 30 kn');
  expect(show(gusty.with(5, { ...gusty[5], gustKn: null } as TrackPoint))).toContain(
    'the highest known gust 30 kn',
  );
  expect(show(sailed)).not.toContain('gust 30');
});
