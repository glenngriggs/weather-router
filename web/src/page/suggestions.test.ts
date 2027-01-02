import { expect, test, vi } from 'vitest';
import { findPlaces } from '../places/findPlaces';
import { Suggestions } from './suggestions.svelte';

vi.mock('../places/findPlaces');

const NEWPORT = {
  name: 'Newport',
  label: 'Newport, Rhode Island',
  latDeg: 41,
  lonDeg: -71,
  zone: '',
};

test('stays closed if the field was left before the places were found', async () => {
  vi.mocked(findPlaces).mockResolvedValue([NEWPORT]);
  const suggestions = new Suggestions();
  const search = suggestions.search({ text: 'Newp' });
  suggestions.close();
  await search;
  expect(suggestions.isOpen).toBe(false);

  await suggestions.search({ text: 'Newpo' });
  expect(suggestions).toMatchObject({ isOpen: true, found: [NEWPORT], active: -1 });
});

test('shows nothing for a text that has changed meanwhile', async () => {
  vi.mocked(findPlaces).mockResolvedValue([NEWPORT]);
  const [suggestions, field] = [new Suggestions(), { text: 'Newp' }];
  const search = suggestions.search(field);
  field.text = 'Newport, Rhode Island';
  await search;
  expect(suggestions.isOpen).toBe(false);
});

const nothing = () => undefined;

test('the arrows go through all places, and up also back to what was typed', async () => {
  vi.mocked(findPlaces).mockResolvedValue([NEWPORT, NEWPORT, NEWPORT]);
  const suggestions = new Suggestions();
  await suggestions.search({ text: 'Newp' });
  const after = (key: string) => suggestions.press(key, nothing) && suggestions.active;
  expect(['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'].map(after)).toEqual([0, 1, 2, 0]);
  expect(['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp'].map(after)).toEqual([-1, 2, 1, 0]);
});

test('Enter picks the chosen place, and without one it closes the list for good', async () => {
  vi.mocked(findPlaces).mockResolvedValue([NEWPORT]);
  const [suggestions, pick] = [new Suggestions(), vi.fn()];
  await suggestions.search({ text: 'Newp' });
  // The form takes the text then, so the key is not for the list.
  expect(suggestions.press('Enter', pick)).toBe(false);
  expect(suggestions.isOpen).toBe(false);
  expect(pick).not.toHaveBeenCalled();

  const search = suggestions.search({ text: 'Newp' });
  suggestions.press('Enter', pick);
  await search;
  expect(suggestions.isOpen).toBe(false);

  await suggestions.search({ text: 'Newp' });
  suggestions.press('ArrowDown', pick);
  expect(suggestions.press('Enter', pick)).toBe(true);
  expect(pick).toHaveBeenCalledWith(NEWPORT);
});
