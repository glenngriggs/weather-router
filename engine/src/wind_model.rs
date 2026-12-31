//! The wind of one model run, ready to be asked about any place and time.

use crate::grid::{Grid, WeightedNode};
use crate::sphere::Position;
use crate::wind::{CALM_KN, Wind, from_direction_deg};
use crate::wind_file::{WindAxes, WindFile, WindFileError};

const KN_PER_MS: f64 = 3600.0 / 1852.0;

pub struct WindModel {
    name: String,
    run_time_unix_s: i64,
    model_last_time_unix_s: i64,
    valid_times_unix_s: Vec<i64>,
    grid: Grid,
    nodes: usize,
    east_kn: Vec<f32>,
    north_kn: Vec<f32>,
    gust_kn: Option<Vec<f32>>,
    distance_to_missing_nm: Vec<f64>,
}

impl WindModel {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, WindFileError> {
        WindFile::from_bytes(bytes).map(Self::from_file)
    }

    pub fn from_file(file: WindFile) -> Self {
        let nodes = file.grid.node_count();
        let is_missing: Vec<bool> = file.wind_u_ms[..nodes].iter().map(|u| u.is_nan()).collect();
        let (east_kn, north_kn) = true_north_kn(&file, nodes);
        let to_kn = |ms: Vec<f32>| ms.into_iter().map(|ms| (f64::from(ms) * KN_PER_MS) as f32).collect();
        Self {
            distance_to_missing_nm: file.grid.distances_to_missing_nm(&is_missing),
            name: file.model,
            run_time_unix_s: file.run_time_unix_s,
            model_last_time_unix_s: file.model_last_time_unix_s,
            valid_times_unix_s: file.valid_times_unix_s,
            grid: file.grid,
            nodes,
            east_kn,
            north_kn,
            gust_kn: file.gust_ms.map(to_kn),
        }
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn run_time_unix_s(&self) -> i64 {
        self.run_time_unix_s
    }

    /// The last hour of the whole model run, not of this file.
    pub fn model_last_time_unix_s(&self) -> i64 {
        self.model_last_time_unix_s
    }

    /// The wind at a place and time, or nothing outside the forecast.
    pub fn sample(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        let (earlier, later_share) = self.surrounding_times(time_unix_s)?;
        let nodes = self.grid.surrounding_nodes(position)?;
        let (mut speed_kn, mut east_kn, mut north_kn) = (0.0, 0.0, 0.0);
        let mut strongest = (0.0, 0.0, 0.0);
        for (step, time_share) in [(earlier, 1.0 - later_share), (earlier + 1, later_share)] {
            for (node, node_share) in nodes {
                let share = time_share * node_share;
                if share == 0.0 {
                    continue;
                }
                let index = step * self.nodes + node;
                let (east, north) = (f64::from(self.east_kn[index]), f64::from(self.north_kn[index]));
                if east.is_nan() || north.is_nan() {
                    return None;
                }
                let speed = east.hypot(north);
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
        if east_kn.hypot(north_kn) < CALM_KN {
            (_, east_kn, north_kn) = strongest;
        }
        Some(Wind {
            speed_kn,
            from_deg: from_direction_deg(east_kn, north_kn),
            gust_kn: self.gust_kn(earlier, later_share, &nodes),
        })
    }

    pub fn distance_inside_edge_nm(&self, position: Position) -> f64 {
        let to_missing_nm = self.grid.surrounding_nodes(position).map_or(0.0, |nodes| {
            nodes
                .iter()
                .filter(|(_, share)| *share > 0.0)
                .map(|&(node, share)| self.distance_to_missing_nm[node] * share)
                .sum()
        });
        self.grid.distance_inside_edge_nm(position).min(to_missing_nm)
    }

    /// The step before a time, and how far the time is on the way to the next step.
    fn surrounding_times(&self, time_unix_s: f64) -> Option<(usize, f64)> {
        let times = &self.valid_times_unix_s;
        let later = times.partition_point(|&time| time as f64 <= time_unix_s);
        if later == 0 {
            return None;
        }
        if later == times.len() {
            let at_the_end = times[later - 1] as f64 == time_unix_s;
            return at_the_end.then_some((later - 1, 0.0));
        }
        let (start, end) = (times[later - 1] as f64, times[later] as f64);
        Some((later - 1, (time_unix_s - start) / (end - start)))
    }

    /// The larger gust of the two steps around a time. Some models give the peak
    /// since the last step and some the gust at that moment, and taking the
    /// larger one is safe for both.
    fn gust_kn(&self, earlier: usize, later_share: f64, nodes: &[WeightedNode; 4]) -> Option<f64> {
        let gusts = self.gust_kn.as_ref()?;
        let at_step = |step: usize| {
            nodes
                .iter()
                .filter(|(_, share)| *share > 0.0)
                .map(|&(node, share)| f64::from(gusts[step * self.nodes + node]) * share)
                .sum::<f64>()
        };
        let later = if later_share > 0.0 { at_step(earlier + 1) } else { f64::NAN };
        let gust = at_step(earlier).max(later);
        (!gust.is_nan()).then_some(gust)
    }
}

/// Turns wind given along the model's own grid to true east and north.
fn true_north_kn(file: &WindFile, nodes: usize) -> (Vec<f32>, Vec<f32>) {
    let turns: Vec<(f64, f64)> = match file.wind_axes {
        WindAxes::Grid => {
            file.grid.up_directions_deg().iter().map(|up_deg| up_deg.to_radians().sin_cos()).collect()
        }
        WindAxes::TrueNorth => vec![(0.0, 1.0); nodes],
    };
    let wind = file.wind_u_ms.iter().zip(&file.wind_v_ms);
    wind.zip(turns.iter().cycle())
        .map(|((&u, &v), (sin, cos))| {
            let (u, v) = (f64::from(u) * KN_PER_MS, f64::from(v) * KN_PER_MS);
            ((u * cos + v * sin) as f32, (v * cos - u * sin) as f32)
        })
        .unzip()
}
