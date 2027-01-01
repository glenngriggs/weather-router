import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { whileVisible } from './whileVisible';

const MINUTE_MS = 60_000;
let page: EventTarget & { hidden: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setHidden(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}

test('rests while the page is hidden, and acts at once when it comes back', () => {
  const act = vi.fn();
  const stop = whileVisible(act);
  vi.advanceTimersByTime(2 * MINUTE_MS);
  expect(act.mock.calls).toEqual([[false], [false]]);
  setHidden(true);
  vi.advanceTimersByTime(60 * MINUTE_MS);
  expect(act).toHaveBeenCalledTimes(2);
  setHidden(false);
  expect(act.mock.calls.slice(2)).toEqual([[true]]);
  stop();
  setHidden(false);
  vi.advanceTimersByTime(MINUTE_MS);
  expect(act).toHaveBeenCalledTimes(3);
});
