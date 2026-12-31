/** Positions as sailors type them, and as the site writes them back. */

import type { Position } from '../position';

/** Minutes are shown with one decimal, which is about 200 yards. */
const TENTHS_PER_DEGREE = 600;

const EXAMPLES = 'Write it like 41 53.4 N 87 35.1 W or like 41.89 -87.585.';
const LETTERS = 'Write N or S with the latitude and E or W with the longitude.';

/** The marks after degrees, minutes and seconds. */
const MARKS = ['°', "'", '"'];

/** Latitude or longitude: a letter or a sign, then degrees, minutes and seconds. */
interface Half {
  letter: string;
  sign: string;
  /** Minutes and seconds only if they were given. */
  numbers: string[];
}

/** Whether the text is meant as a position and not as the name of a place. */
export function looksLikePosition(text: string): boolean {
  return /\d/.test(text) && splitUp(text) !== null;
}

/**
 * Reads degrees, degrees and minutes, or degrees, minutes and seconds, with letters or signs.
 * Throws a message for the user if the text cannot be read or could mean two things.
 */
export function readPosition(text: string): Position {
  const pieces = splitUp(text);
  if (!pieces) throw new Error(`"${text}" is not a position. ${EXAMPLES}`);
  // 41,89 is one number in much of Europe, and two numbers elsewhere.
  if (/(^|[^.\d])\d+,\d+(?![.\d])/.test(text)) {
    throw new Error(`The comma in "${text}" could mean two things. ${EXAMPLES}`);
  }
  if (pieces.includes('O')) {
    throw new Error('O means west in some languages and east in others. Write W or E.');
  }
  const [reading, otherReading] = readingsOf(pieces);
  if (!reading) throw new Error(`"${text}" is not a position. ${EXAMPLES}`);
  if (otherReading) throw new Error(`"${text}" could mean two things. ${LETTERS}`);
  return toPosition(reading, text);
}

/** "41 53.4 N 87 35.1 W", which readPosition reads back. */
export function formatPosition({ latDeg, lonDeg }: Position): string {
  const north = formatHalf(latDeg, latDeg < 0 ? 'S' : 'N');
  return `${north} ${formatHalf(lonDeg, lonDeg < 0 ? 'W' : 'E')}`;
}

function formatHalf(degrees: number, letter: string): string {
  // Rounded before it is split, so that 59.96 minutes become the next degree.
  const tenths = Math.round(Math.abs(degrees) * TENTHS_PER_DEGREE);
  const minutes = ((tenths % TENTHS_PER_DEGREE) / 10).toFixed(1).padStart(4, '0');
  return `${Math.floor(tenths / TENTHS_PER_DEGREE)} ${minutes} ${letter}`;
}

/** Numbers, letters, signs, marks and commas, or null if there is anything else. */
function splitUp(text: string): string[] | null {
  const plain = text
    .toUpperCase()
    .replace(/\b(LATITUDE|LONGITUDE|LAT|LONG|LON)\b[:=]?/g, ' ')
    .replace(/(NORTH|SOUTH|EAST|WEST)(?![A-Z])/g, (word) => word.charAt(0))
    .replace(/[()[\]]/g, ' ')
    .replace(/\//g, ',')
    .replace(/[º˚]/g, '°')
    .replace(/[″“”]|''|′′|’’/g, '"')
    .replace(/[′‘’´`]/g, "'")
    .replace(/[−–—]/g, '-')
    // Printed as in 41-53.4N, where the line is no minus sign, or as in 41:53.4N.
    .replace(/(\d)[-:](?=\d)/g, '$1 ');
  const known = /\d+(\.\d+)?|[NSEWO]|[-+]|[°'"]|,/g;
  return plain.replace(known, '').trim() === '' ? (plain.match(known) ?? []) : null;
}

/** Every way to take the pieces as a latitude and a longitude. */
function readingsOf(pieces: string[]): [Half, Half][] {
  const comma = pieces.indexOf(',');
  return pieces.flatMap((_, i): [Half, Half][] => {
    if (comma !== -1 && comma !== i) return [];
    const first = readHalf(pieces.slice(0, i));
    const second = readHalf(pieces.slice(comma === -1 ? i : i + 1));
    return first && second ? [[first, second]] : [];
  });
}

function readHalf(pieces: string[]): Half | null {
  const rest = [...pieces];
  const take = (pattern: RegExp) => (pattern.test(rest[0] ?? '') ? (rest.shift() ?? '') : '');
  const letterBefore = take(/[NSEW]/);
  const sign = take(/[-+]/);
  const numbers: string[] = [];
  for (const mark of MARKS) {
    const number = take(/\d/);
    if (number === '') break;
    // Only the last number can have decimals.
    if (numbers.some((before) => before.includes('.'))) return null;
    numbers.push(number);
    if (rest[0] === mark) rest.shift();
  }
  const letterAfter = take(/[NSEW]/);
  if (numbers.length === 0 || rest.length > 0 || (letterBefore && letterAfter)) return null;
  return { letter: letterBefore || letterAfter, sign, numbers };
}

function toPosition([first, second]: [Half, Half], text: string): Position {
  const letters = first.letter + second.letter;
  if (letters === '') {
    // Someone who sails in the west easily forgets the minus sign.
    if (second.sign === '') {
      throw new Error(`The longitude in "${text}" could be east or west. ${LETTERS}`);
    }
    return { latDeg: toDegrees(first, 90), lonDeg: toDegrees(second, 180) };
  }
  if (first.sign + second.sign !== '') {
    throw new Error(`"${text}" has a letter and a sign. Use only one of them.`);
  }
  if (/^[NS][EW]$/.test(letters)) {
    return { latDeg: toDegrees(first, 90), lonDeg: toDegrees(second, 180) };
  }
  if (/^[EW][NS]$/.test(letters)) {
    return { latDeg: toDegrees(second, 90), lonDeg: toDegrees(first, 180) };
  }
  throw new Error(`"${text}" does not have one latitude and one longitude. ${LETTERS}`);
}

function toDegrees({ letter, sign, numbers }: Half, most: number): number {
  const [degrees = 0, minutes = 0, seconds = 0] = numbers.map(Number);
  if (minutes >= 60 || seconds >= 60) {
    throw new Error(`${Math.max(minutes, seconds)} is too much for minutes or seconds.`);
  }
  const size = degrees + minutes / 60 + seconds / 3600;
  if (size > most) {
    const name = most === 90 ? 'latitude' : 'longitude';
    throw new Error(`${numbers.join(' ')} is too much for a ${name}. The most is ${most} degrees.`);
  }
  return sign === '-' || letter === 'S' || letter === 'W' ? -size : size;
}
