//! The wind and waves a crew does not want to meet, and what breaks them.

use serde::{Deserialize, Serialize};

use crate::conditions::Waves;
use crate::sphere::Position;
use crate::wind::Wind;

/// Wind and waves count as on the bow up to this far from it.
const ON_THE_BOW_DEG: f64 = 60.0;
/// A course is a broad reach or a run from this far off the wind, and the waves come from
/// behind from this far off the bow.
const FROM_BEHIND_DEG: f64 = 120.0;

/// A limit that is not set never stops the boat.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    pub wind_kn: Option<f64>,
    /// Compared with the gust, or with the wind where no gust is known or it is stronger.
    pub gust_kn: Option<f64>,
    pub wave_height_m: Option<f64>,
    pub wind_on_the_bow_kn: Option<f64>,
    pub waves_on_the_bow_m: Option<f64>,
    /// Multihulls can bury their bows and pitchpole when they run off fast in big waves.
    pub waves_from_behind_m: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Limit {
    Wind,
    Gust,
    WaveHeight,
    WindOnTheBow,
    WavesOnTheBow,
    WavesFromBehind,
}

/// A limit, the value that breaks it, and the value that is allowed.
type Broken = (Limit, f64, f64);

/// Where and when a boat was furthest past a limit.
#[derive(Clone, Copy, Debug)]
pub struct BrokenLimit {
    pub limit: Limit,
    pub position: Position,
    pub time_unix_s: f64,
    /// In the units of the limit, knots or meters.
    pub value: f64,
    pub allowed: f64,
    /// When the boat first went past it.
    pub first_time_unix_s: f64,
}

/// The first place where a limit could not be checked, because the forecast has no gust or
/// no waves there.
#[derive(Clone, Copy, Debug)]
pub struct UncheckedLimit {
    pub limit: Limit,
    pub position: Position,
    pub time_unix_s: f64,
}

impl Limits {
    pub const NONE: Self = Self {
        wind_kn: None,
        gust_kn: None,
        wave_height_m: None,
        wind_on_the_bow_kn: None,
        waves_on_the_bow_m: None,
        waves_from_behind_m: None,
    };

    /// The same limits with every value this many times as large.
    pub fn times(self, factor: f64) -> Self {
        let scaled = |limit: Option<f64>| limit.map(|value| value * factor);
        Self {
            wind_kn: scaled(self.wind_kn),
            gust_kn: scaled(self.gust_kn),
            wave_height_m: scaled(self.wave_height_m),
            wind_on_the_bow_kn: scaled(self.wind_on_the_bow_kn),
            waves_on_the_bow_m: scaled(self.waves_on_the_bow_m),
            waves_from_behind_m: scaled(self.waves_from_behind_m),
        }
    }

    pub fn are_set(&self) -> bool {
        let Self {
            wind_kn,
            gust_kn,
            wave_height_m,
            wind_on_the_bow_kn,
            waves_on_the_bow_m,
            waves_from_behind_m,
        } = self;
        let all =
            [wind_kn, gust_kn, wave_height_m, wind_on_the_bow_kn, waves_on_the_bow_m, waves_from_behind_m];
        all.iter().any(|limit| limit.is_some())
    }

    /// The limits that nobody can check without a gust or without waves. They do not stop the
    /// boat, or it could never sail into a bay that the wave forecast leaves out.
    pub fn unchecked(&self, wind: Wind, waves: Option<Waves>) -> impl Iterator<Item = Limit> {
        [
            (Limit::Gust, self.gust_kn, wind.gust_kn.is_some()),
            (Limit::WaveHeight, self.wave_height_m, waves.is_some()),
            (Limit::WavesOnTheBow, self.waves_on_the_bow_m, waves.is_some()),
            (Limit::WavesFromBehind, self.waves_from_behind_m, waves.is_some()),
        ]
        .into_iter()
        .filter_map(|(limit, allowed, is_known)| (allowed.is_some() && !is_known).then_some(limit))
    }

    /// The limits that are broken on any heading, with the value and what is allowed.
    pub fn broken_here(&self, wind: Wind, waves: Option<Waves>) -> impl Iterator<Item = Broken> {
        let gust_kn = wind.gust_kn.map_or(wind.speed_kn, |gust_kn| gust_kn.max(wind.speed_kn));
        only_broken([
            (Limit::Wind, wind.speed_kn, self.wind_kn),
            (Limit::Gust, gust_kn, self.gust_kn),
            (Limit::WaveHeight, waves.map_or(0.0, |waves| waves.height_m), self.wave_height_m),
        ])
    }

    /// The limits that are broken because of the heading. Both angles are measured from the
    /// bow. The wind angle is the one the sails feel, so to the wind over the moving water.
    pub fn broken_on_heading(
        &self,
        wind_kn: f64,
        wind_angle_deg: f64,
        waves: Option<(Waves, f64)>,
    ) -> impl Iterator<Item = Broken> {
        let wind_on_the_bow_kn = if wind_angle_deg <= ON_THE_BOW_DEG { wind_kn } else { 0.0 };
        let (mut on_the_bow_m, mut from_behind_m) = (0.0, 0.0);
        if let Some((waves, angle_deg)) = waves {
            if angle_deg <= ON_THE_BOW_DEG {
                on_the_bow_m = waves.height_m;
            }
            if angle_deg >= FROM_BEHIND_DEG && wind_angle_deg >= FROM_BEHIND_DEG {
                from_behind_m = waves.height_m;
            }
        }
        only_broken([
            (Limit::WindOnTheBow, wind_on_the_bow_kn, self.wind_on_the_bow_kn),
            (Limit::WavesOnTheBow, on_the_bow_m, self.waves_on_the_bow_m),
            (Limit::WavesFromBehind, from_behind_m, self.waves_from_behind_m),
        ])
    }
}

fn only_broken(checks: [(Limit, f64, Option<f64>); 3]) -> impl Iterator<Item = Broken> {
    checks.into_iter().filter_map(|(limit, value, allowed)| {
        let allowed = allowed?;
        (value > allowed).then_some((limit, value, allowed))
    })
}
