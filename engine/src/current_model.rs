//! The current from one file, ready to be asked about any place and time.

use crate::conditions::{Current, CurrentField};
use crate::grid::Grid;
use crate::interpolation::surrounding_times;
use crate::sphere::Position;
use crate::wind_file::{Unpacked, WindAxes, WindFileError};
use crate::wind_model::KN_PER_MS;

/// Almost 30 knots. No current is that strong, so more than this means a damaged file.
const MOST_MS: f64 = 15.0;

/// A current file is a wind file that holds `current_u` and `current_v` instead of wind.
pub struct CurrentModel {
    valid_times_unix_s: Vec<i64>,
    grid: Grid,
    nodes: usize,
    east_ms: Vec<f32>,
    north_ms: Vec<f32>,
    strongest_kn: f64,
}

impl CurrentModel {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, WindFileError> {
        let file = Unpacked::from_bytes(bytes)?;
        let (east_ms, north_ms) = (file.required("current_u")?, file.required("current_v")?);
        if file.header.wind_axes != WindAxes::TrueNorth {
            return Err(WindFileError::Damaged("a current has to be given as true east and north".into()));
        }
        let nodes = file.header.grid.node_count();
        if east_ms.chunks(nodes).any(|hour| hour.iter().all(|east| east.is_nan())) {
            return Err(WindFileError::Damaged("it has an hour without any current".into()));
        }
        let speeds = east_ms.iter().zip(&north_ms).map(|(&u, &v)| f64::from(u).hypot(f64::from(v)));
        // The larger of a number and NaN is the number, so land does not count.
        let strongest_ms = speeds.fold(0.0, f64::max);
        if strongest_ms > MOST_MS {
            return Err(WindFileError::Damaged(format!("it has a current of {strongest_ms:.1} m/s")));
        }
        Ok(Self {
            strongest_kn: strongest_ms * KN_PER_MS,
            nodes,
            grid: file.header.grid,
            valid_times_unix_s: file.header.valid_times_unix_s,
            east_ms,
            north_ms,
        })
    }

    pub fn end_unix_s(&self) -> f64 {
        self.valid_times_unix_s.last().map_or(f64::NEG_INFINITY, |&time| time as f64)
    }
}

impl CurrentField for CurrentModel {
    /// Zero outside the area and the hours of the file. Close to the shore only the grid
    /// points on the water count, or the current would fade where tides are often strongest.
    fn current(&self, position: Position, time_unix_s: f64) -> Current {
        let times = surrounding_times(&self.valid_times_unix_s, time_unix_s);
        let (Some((earlier, later_share)), Some(nodes)) = (times, self.grid.surrounding_nodes(position))
        else {
            return Current::default();
        };
        let (mut east, mut north, mut total) = (0.0, 0.0, 0.0);
        for (step, time_share) in [(earlier, 1.0 - later_share), (earlier + 1, later_share)] {
            for (node, node_share) in nodes {
                let share = time_share * node_share;
                if share == 0.0 {
                    continue;
                }
                let index = step * self.nodes + node;
                let (u, v) = (f64::from(self.east_ms[index]), f64::from(self.north_ms[index]));
                if u.is_nan() || v.is_nan() {
                    continue;
                }
                east += u * share;
                north += v * share;
                total += share;
            }
        }
        if total == 0.0 {
            return Current::default();
        }
        let scale = KN_PER_MS / total;
        Current { east_kn: east * scale, north_kn: north * scale }
    }

    fn strongest_kn(&self) -> f64 {
        self.strongest_kn
    }
}
