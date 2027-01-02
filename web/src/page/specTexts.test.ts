import { expect, test } from 'vitest';
import { BOATS, loadBoatFile } from './boats';
import { describeSource, formatSpec, nameSpec } from './specTexts';

test('gives both units', () => {
  expect(formatSpec(9.398, 'm')).toBe('9.40 m (30.8 ft)');
  expect(formatSpec(39.8554, 'm2')).toBe('39.9 m² (429 sq ft)');
  expect(formatSpec(1846, 'kg')).toBe('1,846 kg (4,070 lb)');
  expect(formatSpec(1, '0 or 1')).toBe('yes');
  expect(formatSpec(25, 'kn')).toBe('25 kn');
});

test('never speaks of a board that comes up for a boat with a fixed keel', () => {
  expect(nameSpec('draft_board_down_m', true)).toBe('Draft');
  expect(nameSpec('draft_board_down_m', false)).toBe('Draft, board down');
});

test('names the site behind an archived page', () => {
  const url =
    'https://web.archive.org/web/20021020133519id_/http://www.corsairmarine.com:80/31.html';
  expect(describeSource(url)).toEqual({ text: 'corsairmarine.com, 2002 copy', url });
  expect(describeSource('Corsair Sailing Manual, page 19')).toEqual({
    text: 'Corsair Sailing Manual, page 19',
    url: null,
  });
});

test('can show every spec of every boat on the site', async () => {
  for (const boat of BOATS) {
    const { specs } = await loadBoatFile(boat);
    for (const [key, { unit, chosen, values }] of Object.entries(specs)) {
      expect(nameSpec(key, boat.hasFixedKeel), `${boat.id} ${key}`).not.toBe(
        key.replaceAll('_', ' '),
      );
      expect(formatSpec(chosen, unit)).not.toContain('NaN');
      for (const { source } of values) expect(describeSource(source).text).not.toBe('');
    }
  }
});
