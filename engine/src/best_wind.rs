//! Picks the strongest model for each place and time.

use crate::sphere::{Position, length};
use crate::wind::{CALM_KN, Wind, from_direction_deg};
use crate::wind_model::WindModel;

const FADE_S: f64 = 6.0 * 3600.0;
const FADE_NM: f64 = 30.0;

/// Several models in order, the best one first.
///
/// Models are never averaged. Each one is used alone where it is strongest, and
/// only the last hours and the outer miles of its area fade into the next model.
pub struct BestWind {
    models: Vec<WindModel>,
}

impl BestWind {
    pub fn new(models: Vec<WindModel>) -> Self {
        Self { models }
    }

    /// The last moment for which any of the files has wind.
    pub fn last_time_unix_s(&self) -> f64 {
        self.models.iter().map(WindModel::last_time_unix_s).fold(f64::NEG_INFINITY, f64::max)
    }

    pub fn sample(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        // With one model there is nothing to fade into.
        if let [model] = self.models.as_slice() {
            return model.sample(position, time_unix_s);
        }
        let mut parts: Vec<(Wind, f64)> = Vec::with_capacity(self.models.len());
        let mut share_left = 1.0;
        for model in &self.models {
            let Some((wind, edge_nm)) = model.sample_with_edge(position, time_unix_s) else { continue };
            let share = share_left * trust(model, edge_nm, time_unix_s);
            parts.push((wind, share));
            share_left -= share;
            if share_left <= 0.0 {
                break;
            }
        }
        // With nothing left to fade into, the last model that has wind counts in full.
        if let Some(last) = parts.last_mut() {
            last.1 += share_left;
        }
        combine(&parts)
    }
}

/// 1 well inside the model, falling to 0 at its last hour and at its edge.
fn trust(model: &WindModel, inside_edge_nm: f64, time_unix_s: f64) -> f64 {
    let time_share = (model.model_last_time_unix_s() as f64 - time_unix_s) / FADE_S;
    let edge_share = inside_edge_nm / FADE_NM;
    time_share.min(edge_share).clamp(0.0, 1.0)
}

/// Fades speed and direction apart, so that a shift between models does not
/// make the wind look lighter than either of them.
fn combine(parts: &[(Wind, f64)]) -> Option<Wind> {
    let strongest = parts.iter().max_by(|a, b| a.1.total_cmp(&b.1))?.0;
    let (mut speed_kn, mut east, mut north) = (0.0, 0.0, 0.0);
    let (mut gust_kn, mut gust_share) = (0.0, 0.0);
    for (wind, share) in parts {
        let (sin, cos) = wind.from_deg.to_radians().sin_cos();
        speed_kn += wind.speed_kn * share;
        east -= sin * share;
        north -= cos * share;
        if let Some(gust) = wind.gust_kn {
            gust_kn += gust * share;
            gust_share += share;
        }
    }
    let directions_cancel = length([east, north]) < CALM_KN;
    Some(Wind {
        speed_kn,
        from_deg: if directions_cancel { strongest.from_deg } else { from_direction_deg(east, north) },
        gust_kn: (gust_share > 0.0).then_some(gust_kn / gust_share),
    })
}
