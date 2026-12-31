//! The wind of one model run, ready to be asked about any place and time.

use std::io::Read;

use crate::grid::WeightedNode;
use crate::interpolation::surrounding_times;
use crate::sphere::{Position, length};
use crate::wind::{CALM_KN, Wind, from_direction_deg};
use crate::wind_file::{Column, WeatherFile, WindAxes, WindFileError};

pub(crate) const KN_PER_MS: f64 = 3600.0 / 1852.0;

pub struct WindModel {
    file: WeatherFile,
    wind_u: Column,
    wind_v: Column,
    gust: Option<Column>,
    /// Sine and cosine of the true direction in which "up" on the grid points, for each point.
    /// Empty if the wind is given along true north.
    turns: Vec<(f64, f64)>,
    distance_to_missing_nm: Vec<f64>,
}

impl WindModel {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, WindFileError> {
        Self::read(bytes)
    }

    pub fn read(file: impl Read) -> Result<Self, WindFileError> {
        let file = WeatherFile::read(file)?;
        let (wind_u, wind_v) = (file.required("wind_u", "m/s")?, file.required("wind_v", "m/s")?);
        let is_missing: Vec<bool> = file.all(wind_u).take(file.nodes).map(f32::is_nan).collect();
        for column in [wind_u, wind_v] {
            check_missing_points(file.all(column), &is_missing)?;
        }
        let gust = file.column("gust", "m/s").transpose()?;
        let grid = &file.header.grid;
        let turns = match file.header.wind_axes {
            WindAxes::Grid => {
                grid.up_directions_deg().iter().map(|up_deg| up_deg.to_radians().sin_cos()).collect()
            }
            WindAxes::TrueNorth => Vec::new(),
        };
        let distance_to_missing_nm = grid.distances_to_missing_nm(&is_missing);
        Ok(Self { file, wind_u, wind_v, gust, turns, distance_to_missing_nm })
    }

    pub fn name(&self) -> &str {
        &self.file.header.model
    }

    pub fn run_time_unix_s(&self) -> i64 {
        self.file.header.run_time_unix_s
    }

    /// The last hour of the whole model run, not of this file.
    pub fn model_last_time_unix_s(&self) -> i64 {
        self.file.header.model_last_time_unix_s
    }

    /// The last hour in this file.
    pub fn last_time_unix_s(&self) -> f64 {
        self.file.header.valid_times_unix_s.last().map_or(f64::NEG_INFINITY, |&time| time as f64)
    }

    /// The wind at a place and time, or nothing outside the forecast.
    pub fn sample(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        self.sample_at(&self.file.header.grid.surrounding_nodes(position)?, time_unix_s)
    }

    /// The same, and how far the place is inside the area with wind.
    pub fn sample_with_edge(&self, position: Position, time_unix_s: f64) -> Option<(Wind, f64)> {
        let (nodes, edge_nm) = self.file.header.grid.nodes_and_edge_nm(position)?;
        let wind = self.sample_at(&nodes, time_unix_s)?;
        let used = nodes.iter().filter(|(_, share)| *share > 0.0);
        let to_missing_nm = used.map(|&(node, share)| self.distance_to_missing_nm[node] * share).sum();
        Some((wind, edge_nm.min(to_missing_nm)))
    }

    fn sample_at(&self, nodes: &[WeightedNode; 4], time_unix_s: f64) -> Option<Wind> {
        let (earlier, later_share) = surrounding_times(&self.file.header.valid_times_unix_s, time_unix_s)?;
        let (mut speed_kn, mut east_kn, mut north_kn) = (0.0, 0.0, 0.0);
        let mut strongest = (0.0, 0.0, 0.0);
        for (step, time_share) in [(earlier, 1.0 - later_share), (earlier + 1, later_share)] {
            for &(node, node_share) in nodes {
                let share = time_share * node_share;
                if share == 0.0 {
                    continue;
                }
                let (east, north) = self.east_and_north_kn(step, node);
                if east.is_nan() || north.is_nan() {
                    return None;
                }
                let speed = length([east, north]);
                // Speed is added up as speed. From east and north alone it
                // would come out too light wherever the direction changes.
                speed_kn += speed * share;
                east_kn += east * share;
                north_kn += north * share;
                if speed * share > strongest.0 {
                    strongest = (speed * share, east, north);
                }
            }
        }
        if length([east_kn, north_kn]) < CALM_KN {
            (_, east_kn, north_kn) = strongest;
        }
        Some(Wind {
            speed_kn,
            from_deg: from_direction_deg(east_kn, north_kn),
            gust_kn: self.gust_kn(earlier, later_share, nodes),
        })
    }

    /// The wind at a grid point, which some models give along their own grid.
    fn east_and_north_kn(&self, step: usize, node: usize) -> (f64, f64) {
        let point = self.file.point(step, node);
        let ms = |column: Column| f64::from(column.of(point));
        let (u, v) = (ms(self.wind_u) * KN_PER_MS, ms(self.wind_v) * KN_PER_MS);
        let (sin, cos) = self.turns.get(node).copied().unwrap_or((0.0, 1.0));
        // The numbers of the file are not exact to more digits than these.
        (f64::from((u * cos + v * sin) as f32), f64::from((v * cos - u * sin) as f32))
    }

    /// The larger gust of the two steps around a time. Some models give the peak
    /// since the last step and some the gust at that moment, and taking the
    /// larger one is safe for both.
    fn gust_kn(&self, earlier: usize, later_share: f64, nodes: &[WeightedNode; 4]) -> Option<f64> {
        let gust = self.gust?;
        let at_step = |step: usize| {
            nodes
                .iter()
                .filter(|(_, share)| *share > 0.0)
                .map(|&(node, share)| in_kn(self.file.value(gust, step, node)) * share)
                .sum::<f64>()
        };
        let later = if later_share > 0.0 { at_step(earlier + 1) } else { f64::NAN };
        let gust = at_step(earlier).max(later);
        (!gust.is_nan()).then_some(gust)
    }
}

/// Which points have no wind has to stay the same through the whole file. The
/// hand over to the next model depends on it, and a lost hour must not go unseen.
fn check_missing_points(
    mut values: impl Iterator<Item = f32>,
    is_missing: &[bool],
) -> Result<(), WindFileError> {
    if values.by_ref().zip(is_missing.iter().cycle()).all(|(value, &missing)| value.is_nan() == missing) {
        Ok(())
    } else {
        Err(WindFileError::Damaged("some of the wind is missing for part of the time".into()))
    }
}

fn in_kn(ms: f32) -> f64 {
    // Rounded like the values of the file, so that no digit is made up.
    f64::from((f64::from(ms) * KN_PER_MS) as f32)
}
