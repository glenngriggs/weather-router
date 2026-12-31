//! A sailed track in a few numbers.

use serde::Serialize;

use crate::simulator::{SailedPoint, SailedRoute};
use crate::sphere::distance_nm;

/// A course counts as upwind this close to the wind. The best upwind angles of our boats are
/// between 40 and 55 degrees, and a close reach starts right after them. It is also where the
/// limits for wind on the bow end.
const UPWIND_DEG: f64 = 60.0;
const HOUR_S: f64 = 3600.0;

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// Over the ground.
    pub sailed_nm: f64,
    pub strongest_wind_kn: f64,
    /// Nothing if the forecast has no gusts or no waves anywhere on the way.
    pub strongest_gust_kn: Option<f64>,
    pub highest_waves_m: Option<f64>,
    /// The part of the whole time, from 0 to 1, in which the boat sails upwind without its engine.
    pub upwind_share: f64,
    pub motoring_hours: f64,
    pub tacks: usize,
    pub gybes: usize,
    pub sail_changes: usize,
}

impl SailedRoute {
    pub fn summary(&self) -> Summary {
        let points = &self.points;
        let highest =
            |value: &dyn Fn(&SailedPoint) -> Option<f64>| points.iter().filter_map(value).reduce(f64::max);
        let mut summary = Summary {
            strongest_wind_kn: highest(&|point| Some(point.wind.speed_kn)).unwrap_or(0.0),
            strongest_gust_kn: highest(&|point| point.wind.gust_kn),
            highest_waves_m: highest(&|point| point.waves.map(|waves| waves.height_m)),
            ..Summary::default()
        };
        let mut upwind_s = 0.0;
        for leg in points.windows(2) {
            let (now, next) = (&leg[0], &leg[1]);
            let leg_s = next.time_unix_s - now.time_unix_s;
            summary.sailed_nm += distance_nm(now.position, next.position);
            if now.is_motoring {
                summary.motoring_hours += leg_s / HOUR_S;
            } else if now.wind_angle_deg() < UPWIND_DEG {
                upwind_s += leg_s;
            }
            summary.sail_changes += usize::from(now.sails.is_some() && now.sails != next.sails);
            // Under engine the side of the wind does not matter.
            if now.tack != next.tack && !next.is_motoring {
                let turns =
                    if next.wind_angle_deg() < 90.0 { &mut summary.tacks } else { &mut summary.gybes };
                *turns += 1;
            }
        }
        if self.duration_s() > 0.0 {
            summary.upwind_share = upwind_s / self.duration_s();
        }
        summary
    }
}
