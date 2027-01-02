/** The specs of a boat in words and units that sailors use. */

const NAMES: Record<string, string> = {
  loa_m: 'Length',
  lwl_m: 'Length at the waterline',
  beam_overall_m: 'Beam',
  main_hull_draft_m: 'Draft of the hull alone, board up',
  float_length_m: 'Length of a float',
  float_centerline_spacing_m: 'Between the middles of the floats',
  draft_board_down_m: 'Draft, board down',
  board_area_m2: 'Board',
  board_chord_m: 'Width of the board',
  rudder_area_m2: 'Rudder',
  weight_brochure_kg: 'Weight, builder',
  weight_sailing_kg: 'Weight with crew and gear',
  mast_height_above_deck_m: 'Mast above the deck',
  mast_height_above_water_m: 'Mast above the water',
  mast_rotates: 'Mast turns with the wind',
  mast_chord_m: 'Width of the mast',
  mainsail_area_m2: 'Mainsail',
  jib_area_m2: 'Jib',
  genoa_area_m2: 'Genoa',
  jib2_area_m2: 'Second jib',
  jib_change_true_wind_kn: 'Change to the smaller jib, true wind',
  screecher_area_m2: 'Screecher',
  spinnaker_area_m2: 'Spinnaker',
  storm_jib_area_m2: 'Storm jib',
  reefed_main_area_m2: 'Mainsail, first reef',
  second_reefed_main_area_m2: 'Mainsail, second reef',
  third_reefed_main_area_m2: 'Mainsail, third reef',
  boom_height_m: 'Boom above the water',
  righting_moment_max_kgm: 'Largest righting moment',
  first_reef_true_wind_kn: 'First reef, true wind',
  second_reef_kn: 'Second reef, true wind',
  spinnaker_max_wind_kn: 'Spinnaker down, true wind',
  wind_capsize_full_main_and_jib_kn: 'Can capsize under full sail',
  max_load_kg: 'Largest load',
  stability_index: 'Stability index',
  hull_beam_wl_at_mast_m: 'Width of the hull at the waterline, at the mast',
  keel_depth_m: 'Keel below the hull',
  ballast_kg: 'Ballast',
  crew_racing_kg: 'Crew when racing',
  p_m: 'Mainsail, height (P)',
  e_m: 'Mainsail, foot (E)',
  i_m: 'Foresail triangle, height (I)',
  j_m: 'Foresail triangle, base (J)',
  isp_m: 'Spinnaker, height (ISP)',
};

/** In the files a fixed keel has the names of a board. */
const KEEL_NAMES: Record<string, string> = {
  main_hull_draft_m: 'Draft of the hull without the keel',
  draft_board_down_m: 'Draft',
  board_area_m2: 'Keel, from the side',
  board_chord_m: 'Width of the keel, front to back',
};

const FEET_PER_M = 3.28084;
const SQ_FEET_PER_M2 = 10.7639;
const POUNDS_PER_KG = 2.20462;

/** A name that is not in the list still says more than nothing: "keel depth m". */
export function nameSpec(key: string, hasFixedKeel: boolean): string {
  return (hasFixedKeel ? KEEL_NAMES[key] : undefined) ?? NAMES[key] ?? key.replaceAll('_', ' ');
}

export function formatSpec(value: number, unit: string): string {
  const whole = (number: number) => Math.round(number).toLocaleString('en-US');
  switch (unit) {
    case 'm':
      return `${value.toFixed(2)} m (${(value * FEET_PER_M).toFixed(1)} ft)`;
    case 'm2':
      return `${value.toFixed(1)} m² (${whole(value * SQ_FEET_PER_M2)} sq ft)`;
    case 'kg':
      return `${whole(value)} kg (${whole(value * POUNDS_PER_KG)} lb)`;
    case 'kg m':
    case 'kgm':
      return `${whole(value)} kg m`;
    case '1':
      return String(value);
    case '0 or 1':
      return value === 1 ? 'yes' : 'no';
    default:
      return `${value} ${unit}`;
  }
}

/** Where a number comes from. A copy in the web archive is named after the site it shows. */
export function describeSource(source: string): { text: string; url: string | null } {
  const url = /https?:\/\/\S+/.exec(source)?.[0];
  if (url === undefined) return { text: source, url: null };
  const original = /^https?:\/\/web\.archive\.org\/web\/(\d{4})\w*\/(.+)$/.exec(url);
  const host = new URL(original?.[2] ?? url).hostname.replace(/^www\./, '');
  const words = source.replace(url, '').replace(/[\s,:(]+$/, '');
  const year = original ? `, ${original[1]} copy` : '';
  return { text: words || `${host}${year}`, url };
}
