import { afterEach, expect, test, vi } from 'vitest';
import { loadSiteStatus } from './siteStatus';

afterEach(() => vi.unstubAllGlobals());

const PART = { newest_data_unix_s: 5, problem: null };

test.each([
  {},
  null,
  { observations: PART },
  { observations: PART, lake_waves: PART },
  { observations: PART, lake_waves: { ...PART, areas: null } },
  { observations: {}, lake_waves: { ...PART, areas: {} } },
  { observations: PART, lake_waves: { ...PART, areas: { michigan: { south_deg: 41 } } } },
])('says in plain words that %j is not the whole list', async (file) => {
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json(file)));
  await expect(loadSiteStatus()).rejects.toThrow(
    "The list of the site's weather files is not complete.",
  );
});
