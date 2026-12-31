/** Reads a speed or a height the way sailors type it, such as "2,5" or "18 kn". */

import { METERS_PER_FOOT, type HeightUnit } from '../format/units';

export type AmountUnit = 'kn' | HeightUnit;

const UNIT_OF_WORD: Partial<Record<string, AmountUnit>> = {
  kn: 'kn',
  kt: 'kn',
  kts: 'kn',
  knots: 'kn',
  ft: 'ft',
  feet: 'ft',
  m: 'm',
  meters: 'm',
};

/**
 * In knots or meters. `unit` is that of the field, and a unit that was typed goes before it.
 * Throws a sentence if this cannot be a limit.
 */
export function readAmount(typed: string, unit: AmountUnit): number {
  // With three digits behind it, a comma can also stand for thousands, so nobody knows the number.
  const [, digits = '', word = ''] =
    /^\s*(?!\d+,\d{3}\b)(\d*[.,]?\d+)\s*([a-z]*)\s*$/i.exec(typed) ?? [];
  const typedUnit = word === '' ? unit : UNIT_OF_WORD[word.toLowerCase()];
  const value = Number(digits.replace(',', '.'));
  if (!typedUnit || !(value > 0) || (typedUnit === 'kn') !== (unit === 'kn')) {
    throw new Error(`"${typed}" is not used. Type a number above zero, such as 18 or 2.5.`);
  }
  return typedUnit === 'ft' ? value * METERS_PER_FOOT : value;
}
