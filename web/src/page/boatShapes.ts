/** Each boat seen from above, for its mark on the chart and next to its name. */

export interface BoatShape {
  lengthM: number;
  beamM: number;
  /** Null for a boat with one hull. The spacing is from the middle of one to that of the other. */
  floats: { lengthM: number; spacingM: number } | null;
}

const trimaran = (
  lengthM: number,
  beamM: number,
  floatLengthM: number,
  spacingM: number,
): BoatShape => ({
  lengthM,
  beamM,
  floats: { lengthM: floatLengthM, spacingM },
});

/** From boats/specs, which a test compares. The files themselves load only when they are needed. */
const F_27 = trimaran(8.25, 5.82, 7.7, 5.24);
const F_28 = trimaran(8.661, 6.02, 7.809, 5.61);
const F_31 = trimaran(9.398, 6.8326, 8.67, 6.2);
const CORSAIR_970 = trimaran(9.7, 6.88, 9.2, 6.18);
const CORSAIR_37 = trimaran(11.27, 7.8, 10, 7.1);

export const BOAT_SHAPES: Record<string, BoatShape> = {
  'corsair-31-1d': F_31,
  'corsair-31-rotating-aluminum-mast': F_31,
  'corsair-36': trimaran(10.973, 7.798, 10, 7.1),
  'corsair-37-cr': CORSAIR_37,
  'corsair-37-rs': CORSAIR_37,
  'corsair-970-cruze': CORSAIR_970,
  'corsair-970-sport': CORSAIR_970,
  'f-27': F_27,
  'f-27-formula': F_27,
  'f-28': F_28,
  'f-28r': F_28,
  'f-31-fixed-mast': F_31,
  'f-31r': F_31,
  'first-36.7': { lengthM: 10.68, beamM: 3.45, floats: null },
  'j-109': { lengthM: 10.75, beamM: 3.51, floats: null },
};

/** The specs do not have these. They are about those of a folding trimaran, as shares of its length. */
const MAIN_HULL_BEAM = 0.16;
const BEAMS_FROM_BOW: [number, number] = [0.44, 0.74];
const BEAM_WIDTH = 0.045;
/** The floats begin behind the bow and end a little before the stern. */
const FLOATS_BEHIND_BOW = 0.9;
/** How far the ends of a float bend towards the main hull. */
const FLOAT_CURVE = 0.02;

/** As shares of the hull's beam and of the boat's length. */
const COCKPIT_BEAM = 0.42;
const COCKPIT_FROM_MIDDLE = 0.17;
const COCKPIT_LENGTH = 0.19;

/** The nets between the hulls of a trimaran. */
export function drawNets({ lengthM, floats }: BoatShape, length: number): string {
  if (!floats) return '';
  const spacing = (floats.spacingM / lengthM) * length;
  const [first, last] = BEAMS_FROM_BOW;
  return drawBar(spacing, (first - 0.5) * length, (last - first) * length);
}

/** The outline as an SVG path of this length, with the bow up and the middle of the boat at 0, 0. */
export function drawBoat({ lengthM, beamM, floats }: BoatShape, length: number): string {
  const scale = length / lengthM;
  const top = -length / 2;
  if (!floats) return drawHull({ x: 0, top, beam: beamM * scale, length, form: 'fine' });
  const [spacing, floatLength] = [floats.spacingM * scale, floats.lengthM * scale];
  const float = {
    top: top + FLOATS_BEHIND_BOW * (length - floatLength),
    beam: beamM * scale - spacing,
    length: floatLength,
    form: 'slender',
  } as const;
  const curve = FLOAT_CURVE * length;
  return [
    ...BEAMS_FROM_BOW.map((share) => drawBar(spacing, top + share * length, BEAM_WIDTH * length)),
    drawHull({ x: 0, top, beam: MAIN_HULL_BEAM * length, length, form: 'slender' }),
    drawHull({ ...float, x: -spacing / 2, curve }),
    drawHull({ ...float, x: spacing / 2, curve: -curve }),
  ].join('');
}

/** An open cockpit in front of the stern, so that the end without it is the bow. */
export function drawCockpit({ lengthM, beamM, floats }: BoatShape, length: number): string {
  const hullBeam = floats ? MAIN_HULL_BEAM * length : (beamM / lengthM) * length;
  return drawBar(COCKPIT_BEAM * hullBeam, COCKPIT_FROM_MIDDLE * length, COCKPIT_LENGTH * length);
}

/** From one side to the other. */
function drawBar(width: number, top: number, height: number): string {
  return `M${round(-width / 2)} ${round(top)}h${round(width)}v${round(height)}h${round(-width)}z`;
}

/** As shares of the beam and the length: how full the bow is, where the hull is widest, its stern. */
const FORMS = {
  slender: { fullness: 0.42, entry: 0.2, widest: 0.56, stern: 0.5 },
  fine: { fullness: 0.35, entry: 0.1, widest: 0.55, stern: 0.72 },
};

interface Hull {
  x: number;
  top: number;
  beam: number;
  length: number;
  form: keyof typeof FORMS;
  /** How far both ends are to the right of the middle. */
  curve?: number;
}

/** From the bow along one side to the stern, and back along the other. */
function drawHull({ x, top, beam, length, form, curve = 0 }: Hull): string {
  const { fullness, entry, widest, stern } = FORMS[form];
  const at = (across: number, down: number) => {
    const bend = curve * (2 * down - 1) ** 2;
    return `${round(x + bend + (across * beam) / 2)} ${round(top + down * length)}`;
  };
  const shoulder = (2 * entry + widest) / 2.6;
  return [
    `M${at(0, 0)}`,
    `C${at(fullness, entry)} ${at(1, shoulder)} ${at(1, widest)}`,
    `C${at(1, 0.8)} ${at(stern, 1)} ${at(stern, 1)}`,
    `L${at(-stern, 1)}`,
    `C${at(-stern, 1)} ${at(-1, 0.8)} ${at(-1, widest)}`,
    `C${at(-1, shoulder)} ${at(-fullness, entry)} ${at(0, 0)}z`,
  ].join('');
}

function round(value: number): number {
  return Number(value.toFixed(2));
}
