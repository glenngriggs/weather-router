/** The route that is on the chart before anybody has asked for one. makeExample.ts makes it. */

import exampleText from './example.json?raw';
import type { Basis } from './answer.svelte';
import { boatOf, loadTable } from './boats';
import { unpackWind, type Example, type ExampleFile } from './exampleFile';

export async function loadExample(): Promise<Example> {
  const example = JSON.parse(exampleText) as ExampleFile;
  const { madeUnixS, boatId, comparison, wind } = example;
  const boat = boatOf(boatId);
  const { plan } = example.basis;
  const boatJson = await loadTable(boat, plan.question.mode);
  const basis: Basis = {
    ...example.basis,
    boat,
    plan: { ...plan, question: { ...plan.question, boatJson, leastDepth: 'off' } },
  };
  const [near, far] = [unpackWind(wind.near), unpackWind(wind.far)];
  return { basis, madeUnixS, comparison, wind: { near, far } };
}
