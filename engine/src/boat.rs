//! How fast a boat sails for each wind speed and wind angle.

use std::ops::RangeInclusive;

use serde::Deserialize;
use thiserror::Error;

use crate::conditions::Waves;
use crate::interpolation::SmoothCurve;
use crate::sails::SailTable;

/// Below this wind the speed goes down to zero in a straight line.
const LIGHT_WIND_KN: f64 = 4.0;
/// How far above its best upwind angle a boat points before it stops. No table
/// covers this. It only has to be steep, so that pinching never looks good.
pub(crate) const PINCH_RANGE_DEG: f64 = 15.0;
const WIND_STEP_KN: f64 = 0.5;
/// How much of the speeds in the table a crew can get. Someone who types 95 means percent.
const CREW_SHARES: RangeInclusive<f64> = 0.3..=1.5;
/// The search for the best angles uses steps this fine.
const FINE_ANGLE_STEP_DEG: f64 = 0.1;

#[derive(Clone)]
pub struct Boat {
    pub speeds: BoatSpeeds,
    pub tack_cost_s: f64,
    pub gybe_cost_s: f64,
    /// Without it waves do not slow the boat.
    pub wave_drag: Option<WaveDrag>,
    /// Without it nobody knows which sails are up, and changing them costs nothing.
    pub sails: Option<SailTable>,
    /// Without it the boat only sails.
    pub motoring: Option<Motoring>,
}

impl Boat {
    /// What a turn costs that ends at this angle to the wind.
    pub(crate) fn turn_cost_s(&self, angle_deg: f64) -> f64 {
        if angle_deg < 90.0 { self.tack_cost_s } else { self.gybe_cost_s }
    }
}

/// When the crew starts the engine. The boat then goes straight where it wants to, at the same
/// speed through the water in any wind and waves.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Motoring {
    /// The engine runs where the boat would sail slower than this.
    pub below_kn: f64,
    pub speed_kn: f64,
}

/// How much waves on the bow slow the boat. Short waves cost far more than long ones of
/// the same height, so it goes by period.
#[derive(Clone, Debug)]
pub struct WaveDrag {
    /// Rising periods in seconds, each with the share of extra time that waves of 1 meter
    /// from dead ahead cost.
    pub by_period: Vec<(f64, f64)>,
}

impl WaveDrag {
    /// What is left of the speed in flat water, as a share. The angle is from the bow to
    /// where the waves come from. The drag grows with the square of the height and falls to
    /// nothing on the beam. A push from waves behind is not counted.
    pub fn speed_share(&self, waves: Waves, cos_angle: f64) -> f64 {
        let ahead = cos_angle.max(0.0);
        1.0 / (1.0 + self.extra_time(waves.period_s) * waves.height_m.powi(2) * ahead)
    }

    fn extra_time(&self, period_s: f64) -> f64 {
        let later = self.by_period.partition_point(|&(period, _)| period <= period_s);
        match (later.checked_sub(1).map(|earlier| self.by_period[earlier]), self.by_period.get(later)) {
            (Some((a_s, a)), Some(&(b_s, b))) => a + (b - a) * (period_s - a_s) / (b_s - a_s),
            (Some((_, only)), None) | (None, Some(&(_, only))) => only,
            (None, None) => 0.0,
        }
    }
}

/// One line of a boat speed table: speeds in knots by true wind angle.
#[derive(Clone, Debug)]
pub struct WindRow {
    pub wind_kn: f64,
    pub speeds: Vec<(f64, f64)>,
    /// Between these pairs of neighboring angles the wind is too strong for any sails.
    pub no_sails_deg: Vec<(f64, f64)>,
}

#[derive(Debug, Error, PartialEq)]
pub enum BoatSpeedError {
    #[error("a boat speed table needs at least 2 wind speeds, in rising order")]
    WindSpeeds,
    #[error(
        "the boat speeds for {0} kn of wind need at least 3 rising angles from 0 to 180 and speeds above 0"
    )]
    Row(f64),
    #[error("the boat speeds for {0} kn of wind have no best angle both upwind and downwind")]
    NoBestAngle(f64),
    #[error("the angles without sails for {0} kn of wind have to lie between two neighbors of the table")]
    NoSails(f64),
    #[error("the performance factor has to be from {} to {}", CREW_SHARES.start(), CREW_SHARES.end())]
    CrewShare,
}

/// A boat speed table with the gaps between its points filled in.
///
/// Speeds are kept by how far the angle is between the best upwind and the best
/// downwind angle. Those two angles move with the wind, and this way the corner in
/// the curve at the best upwind angle stays sharp between two wind speeds.
#[derive(Clone)]
pub struct BoatSpeeds {
    winds: Vec<FilledWind>,
    fastest_kn: f64,
    /// Empty if there are sails for all winds and angles.
    gaps: Vec<GapRow>,
    /// The boat sails in the gaps too, at speeds that nobody knows.
    crosses_gaps: bool,
}

/// The angles without sails in the winds from one line of the table up to the next.
#[derive(Clone)]
struct GapRow {
    wind_kn: f64,
    no_sails_deg: Vec<(f64, f64)>,
}

/// Speeds at evenly spread angles, from the best upwind to the best downwind
/// angle and from there to dead downwind.
#[derive(Clone)]
struct FilledWind {
    best_upwind_deg: f64,
    best_downwind_deg: f64,
    between: Vec<f64>,
    below: Vec<f64>,
}

/// The boat's speeds at every angle for one wind speed.
#[derive(Clone, Copy)]
pub struct SpeedsInWind<'a> {
    lower: &'a FilledWind,
    upper: &'a FilledWind,
    share: f64,
    pub best_upwind_deg: f64,
    pub best_downwind_deg: f64,
    gaps_deg: &'a [(f64, f64)],
    crosses_gaps: bool,
}

const POINTS_BETWEEN: usize = 91;
const POINTS_BELOW: usize = 31;

/// The curves for one line of the table.
struct RowCurve {
    wind_kn: f64,
    best_upwind_deg: f64,
    best_downwind_deg: f64,
    speeds: SmoothCurve,
}

impl BoatSpeeds {
    pub fn new(rows: Vec<WindRow>) -> Result<Self, BoatSpeedError> {
        if rows.len() < 2 || !rows.is_sorted_by(|a, b| a.wind_kn < b.wind_kn) || rows[0].wind_kn <= 0.0 {
            return Err(BoatSpeedError::WindSpeeds);
        }
        let curves = rows.iter().map(RowCurve::new).collect::<Result<Vec<_>, _>>()?;
        let across_winds = |value: &dyn Fn(&RowCurve) -> f64| {
            SmoothCurve::new(&curves.iter().map(|row| (row.wind_kn, value(row))).collect::<Vec<_>>())
        };
        let best_upwind = across_winds(&|row| row.best_upwind_deg);
        let best_downwind = across_winds(&|row| row.best_downwind_deg);
        let between: Vec<SmoothCurve> = (0..POINTS_BETWEEN)
            .map(|i| across_winds(&|row| row.speed_between(share(i, POINTS_BETWEEN))))
            .collect();
        let below: Vec<SmoothCurve> =
            (0..POINTS_BELOW).map(|i| across_winds(&|row| row.speed_below(share(i, POINTS_BELOW)))).collect();

        // Above the last line of the table the speed stays the same, so nothing is
        // stored there. Below the first line, or 4 knots, it shrinks to zero.
        let first_kn = rows[0].wind_kn.max(LIGHT_WIND_KN);
        let last_kn = rows[rows.len() - 1].wind_kn;
        let steps = (last_kn / WIND_STEP_KN).ceil() as usize;
        let winds: Vec<FilledWind> = (0..=steps)
            .map(|step| {
                let wind_kn = step as f64 * WIND_STEP_KN;
                let light_share = (wind_kn / first_kn).min(1.0);
                let read = |curves: &[SmoothCurve]| {
                    curves.iter().map(|curve| curve.at(wind_kn.max(first_kn)) * light_share).collect()
                };
                FilledWind {
                    best_upwind_deg: best_upwind.at(wind_kn),
                    best_downwind_deg: best_downwind.at(wind_kn),
                    between: read(&between),
                    below: read(&below),
                }
            })
            .collect();
        let speeds = winds.iter().flat_map(|wind| wind.between.iter().chain(&wind.below));
        let fastest_kn = speeds.copied().fold(0.0, f64::max);
        let has_gaps = rows.iter().any(|row| !row.no_sails_deg.is_empty());
        let gaps = rows.into_iter().filter(|_| has_gaps);
        let gaps = gaps.map(|WindRow { wind_kn, no_sails_deg, .. }| GapRow { wind_kn, no_sails_deg });
        Ok(Self { winds, fastest_kn, gaps: gaps.collect(), crosses_gaps: false })
    }

    /// The speeds for a boat that has no other way than through the gaps. Nothing if there are none.
    pub(crate) fn across_gaps(&self) -> Option<Self> {
        (!self.gaps.is_empty()).then(|| Self { crosses_gaps: true, ..self.clone() })
    }

    /// The table for a crew that gets this share of its speeds.
    pub fn times(mut self, share: f64) -> Result<Self, BoatSpeedError> {
        if !CREW_SHARES.contains(&share) {
            return Err(BoatSpeedError::CrewShare);
        }
        for wind in &mut self.winds {
            wind.between.iter_mut().chain(&mut wind.below).for_each(|speed_kn| *speed_kn *= share);
        }
        self.fastest_kn *= share;
        Ok(self)
    }

    pub(crate) fn has_gaps(&self) -> bool {
        !self.gaps.is_empty()
    }

    /// The speeds for one wind speed.
    pub fn in_wind(&self, wind_kn: f64) -> SpeedsInWind<'_> {
        let last = (self.winds.len() - 1) as f64;
        let place = (wind_kn / WIND_STEP_KN).clamp(0.0, last);
        let below = (place as usize).min(self.winds.len() - 2);
        let (lower, upper, share) = (&self.winds[below], &self.winds[below + 1], place - below as f64);
        let row = self.gaps.partition_point(|row| row.wind_kn <= wind_kn).checked_sub(1);
        let mut speeds = SpeedsInWind {
            lower,
            upper,
            share,
            best_upwind_deg: mix(lower.best_upwind_deg, upper.best_upwind_deg, share),
            best_downwind_deg: mix(lower.best_downwind_deg, upper.best_downwind_deg, share),
            gaps_deg: row.map_or(&[], |row| &self.gaps[row].no_sails_deg),
            crosses_gaps: self.crosses_gaps,
        };
        // Between two lines the best angles come from both of them, and the gap only from one.
        if let Some((from_deg, _)) = speeds.gap_at(speeds.best_upwind_deg) {
            speeds.best_upwind_deg = from_deg;
        }
        if let Some((_, to_deg)) = speeds.gap_at(speeds.best_downwind_deg) {
            speeds.best_downwind_deg = to_deg;
        }
        speeds
    }

    /// The highest speed anywhere in the table.
    pub fn fastest_kn(&self) -> f64 {
        self.fastest_kn
    }
}

impl SpeedsInWind<'_> {
    /// Speed through the water. The angle is from 0, head to wind, to 180.
    pub fn speed_kn(&self, angle_deg: f64) -> f64 {
        let (upwind_deg, downwind_deg) = (self.best_upwind_deg, self.best_downwind_deg);
        if angle_deg < upwind_deg {
            let pinching = (upwind_deg - angle_deg) / PINCH_RANGE_DEG;
            self.read(|wind| &wind.between, 0.0) * (1.0 - pinching).max(0.0)
        } else if angle_deg <= downwind_deg {
            self.read(|wind| &wind.between, (angle_deg - upwind_deg) / (downwind_deg - upwind_deg))
        } else {
            self.read(|wind| &wind.below, (angle_deg - downwind_deg) / (180.0 - downwind_deg))
        }
    }

    /// Whether the boat has sails that it can carry at this angle.
    pub fn has_sails_at(&self, angle_deg: f64) -> bool {
        gap_around(self.gaps_deg, angle_deg).is_none()
    }

    /// The angles next to the gaps, which are the ways around them.
    pub(crate) fn gap_edges_deg(&self) -> impl Iterator<Item = f64> {
        let gaps_deg = if self.crosses_gaps { &[] } else { self.gaps_deg };
        gaps_deg.iter().flat_map(|&(from_deg, to_deg)| [from_deg, to_deg])
    }

    /// The gap that the boat has to go around at this angle.
    pub(crate) fn gap_at(&self, angle_deg: f64) -> Option<(f64, f64)> {
        gap_around(self.gaps_deg, angle_deg).filter(|_| !self.crosses_gaps)
    }

    /// The angle a boat sails to get away in some direction. It may have to tack or gybe, or to go
    /// around a gap.
    pub fn sailed_angle_deg(&self, angle_deg: f64) -> f64 {
        let sailed_deg = angle_deg.clamp(self.best_upwind_deg, self.best_downwind_deg);
        match self.gap_at(sailed_deg) {
            Some((from_deg, to_deg)) if sailed_deg - from_deg < to_deg - sailed_deg => from_deg,
            Some((_, to_deg)) => to_deg,
            None => sailed_deg,
        }
    }

    /// How fast the boat gets away in some direction if it may tack or gybe on the way.
    pub fn made_good_kn(&self, angle_deg: f64) -> f64 {
        if let Some((from_deg, to_deg)) = self.gap_at(angle_deg) {
            // It sails for a while at each edge of the gap. The best mix leads it straight.
            let sin = |deg: f64| deg.to_radians().sin();
            let (from_kn, to_kn) = (self.speed_kn(from_deg), self.speed_kn(to_deg));
            let mixed = from_kn * sin(angle_deg - from_deg) + to_kn * sin(to_deg - angle_deg);
            return from_kn * to_kn * sin(to_deg - from_deg) / mixed;
        }
        let sailed_deg = self.sailed_angle_deg(angle_deg);
        let speed_kn = self.speed_kn(sailed_deg);
        if sailed_deg == angle_deg {
            speed_kn
        } else {
            speed_kn * sailed_deg.to_radians().cos() / angle_deg.to_radians().cos()
        }
    }

    fn read(&self, speeds: impl Fn(&FilledWind) -> &[f64], place: f64) -> f64 {
        mix(read_evenly(speeds(self.lower), place), read_evenly(speeds(self.upper), place), self.share)
    }
}

impl RowCurve {
    fn new(row: &WindRow) -> Result<Self, BoatSpeedError> {
        let points = &row.speeds;
        let angles_fit = points.len() >= 3
            && points.is_sorted_by(|a, b| a.0 < b.0)
            && points[0].0 >= 0.0
            && points[points.len() - 1].0 <= 180.0;
        if !angles_fit || !points.iter().all(|(_, speed_kn)| *speed_kn > 0.0) {
            return Err(BoatSpeedError::Row(row.wind_kn));
        }
        let are_neighbors = |&(from_deg, to_deg): &(f64, f64)| {
            points.windows(2).any(|pair| pair[0].0 == from_deg && pair[1].0 == to_deg)
        };
        if !row.no_sails_deg.iter().all(are_neighbors) {
            return Err(BoatSpeedError::NoSails(row.wind_kn));
        }
        let speeds = SmoothCurve::new(points);
        let (first_deg, last_deg) = (points[0].0, points[points.len() - 1].0);
        let upwind_vmg_kn = |angle_deg: f64| speeds.at(angle_deg) * angle_deg.to_radians().cos();
        let best_upwind_deg = best_angle(row, first_deg, 90.0, &upwind_vmg_kn);
        let best_downwind_deg = best_angle(row, 90.0, last_deg, &|angle_deg| -upwind_vmg_kn(angle_deg));
        if best_upwind_deg >= 90.0 || best_downwind_deg <= 90.0 {
            return Err(BoatSpeedError::NoBestAngle(row.wind_kn));
        }
        Ok(Self { wind_kn: row.wind_kn, best_upwind_deg, best_downwind_deg, speeds })
    }

    fn speed_between(&self, share: f64) -> f64 {
        self.speeds.at(mix(self.best_upwind_deg, self.best_downwind_deg, share))
    }

    /// Sailing deeper must never get the boat downwind faster than the best angle.
    fn speed_below(&self, share: f64) -> f64 {
        let angle_deg = mix(self.best_downwind_deg, 180.0, share);
        let vmg_kn = self.speeds.at(self.best_downwind_deg) * self.best_downwind_deg.to_radians().cos();
        self.speeds.at(angle_deg).min(vmg_kn / angle_deg.to_radians().cos())
    }
}

fn gap_around(gaps_deg: &[(f64, f64)], angle_deg: f64) -> Option<(f64, f64)> {
    gaps_deg.iter().copied().find(|&(from_deg, to_deg)| from_deg < angle_deg && angle_deg < to_deg)
}

/// The curve goes on through the angles without sails, but nobody knows the speeds there.
fn best_angle(row: &WindRow, from_deg: f64, to_deg: f64, vmg_kn: &dyn Fn(f64) -> f64) -> f64 {
    let steps = ((to_deg - from_deg) / FINE_ANGLE_STEP_DEG).round().max(0.0) as usize;
    let angles = (0..=steps).map(|step| from_deg + step as f64 * FINE_ANGLE_STEP_DEG);
    let gaps_deg = &row.no_sails_deg;
    let edges = gaps_deg.iter().flat_map(|&(from_deg, to_deg)| [from_deg, to_deg]);
    let edges = edges.filter(|edge_deg| (from_deg..=to_deg).contains(edge_deg));
    let angles = edges.chain(angles).filter(|&angle_deg| gap_around(gaps_deg, angle_deg).is_none());
    angles.max_by(|a, b| vmg_kn(*a).total_cmp(&vmg_kn(*b))).unwrap_or(from_deg)
}

fn mix(a: f64, b: f64, share_of_b: f64) -> f64 {
    a + (b - a) * share_of_b
}

fn share(index: usize, points: usize) -> f64 {
    index as f64 / (points - 1) as f64
}

/// Reads between evenly spread values. The place runs from 0 to 1.
fn read_evenly(values: &[f64], place: f64) -> f64 {
    let place = place.clamp(0.0, 1.0) * (values.len() - 1) as f64;
    let below = (place as usize).min(values.len() - 2);
    mix(values[below], values[below + 1], place - below as f64)
}
