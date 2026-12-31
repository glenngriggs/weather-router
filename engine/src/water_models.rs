//! Current and waves from files, ready to be asked about any place and time.
//!
//! Both files have the form of a wind file, with other variables. On land they have no
//! values.

use crate::conditions::{Current, CurrentField, WaveField, Waves};
use crate::grid::Grid;
use crate::interpolation::surrounding_times;
use crate::sphere::Position;
use crate::wind_file::{Unpacked, WindAxes, WindFileError};
use crate::wind_model::KN_PER_MS;

/// Almost 30 knots. No current is that strong, so more than this means a damaged file.
const MOST_CURRENT_MS: f64 = 15.0;
/// The highest significant wave height a buoy has measured is 19 m (WMO, 2016).
const MOST_WAVE_M: f64 = 30.0;

/// Some variables on one grid at some times.
struct GridSeries<const N: usize> {
    valid_times_unix_s: Vec<i64>,
    grid: Grid,
    nodes: usize,
    variables: [Vec<f32>; N],
}

impl<const N: usize> GridSeries<N> {
    fn new(file: Unpacked, variables: [Vec<f32>; N]) -> Result<Self, WindFileError> {
        if file.header.wind_axes != WindAxes::TrueNorth {
            return Err(damaged("its directions do not refer to true north"));
        }
        let nodes = file.header.grid.node_count();
        let mut hours = variables.iter().flat_map(|variable| variable.chunks(nodes));
        if hours.any(|hour| hour.iter().all(|value| value.is_nan())) {
            return Err(damaged("it has an hour without any values"));
        }
        let (valid_times_unix_s, grid) = (file.header.valid_times_unix_s, file.header.grid);
        Ok(Self { valid_times_unix_s, grid, nodes, variables })
    }

    /// Nothing outside the area and the hours of the file, and on land. Close to the shore
    /// only the grid points on the water count, or the current would fade where tides are
    /// often strongest.
    fn sample(&self, position: Position, time_unix_s: f64) -> Option<[f64; N]> {
        let (earlier, later_share) = surrounding_times(&self.valid_times_unix_s, time_unix_s)?;
        let nodes = self.grid.surrounding_nodes(position)?;
        let (mut sums, mut total) = ([0.0; N], 0.0);
        for (step, time_share) in [(earlier, 1.0 - later_share), (earlier + 1, later_share)] {
            for (node, node_share) in nodes {
                let share = time_share * node_share;
                if share == 0.0 {
                    continue;
                }
                let index = step * self.nodes + node;
                let values: [f64; N] = std::array::from_fn(|i| f64::from(self.variables[i][index]));
                if values.iter().any(|value| value.is_nan()) {
                    continue;
                }
                for (sum, value) in sums.iter_mut().zip(values) {
                    *sum += value * share;
                }
                total += share;
            }
        }
        (total > 0.0).then(|| sums.map(|sum| sum / total))
    }
}

fn damaged(what: &str) -> WindFileError {
    WindFileError::Damaged(what.into())
}

/// One or more current files. At each place the first one that has a current there counts.
pub struct BestCurrent {
    models: Vec<GridSeries<2>>,
    strongest_kn: f64,
}

impl GridSeries<2> {
    /// Points on land do not count, because the larger of a number and NaN is the number.
    fn strongest_ms(&self) -> f64 {
        let [east, north] = &self.variables;
        east.iter().zip(north).map(|(&u, &v)| f64::from(u).hypot(f64::from(v))).fold(0.0, f64::max)
    }
}

impl BestCurrent {
    pub fn from_files<'a>(files: impl IntoIterator<Item = &'a [u8]>) -> Result<Self, WindFileError> {
        let mut strongest_ms: f64 = 0.0;
        let read = |bytes| {
            let file = Unpacked::from_bytes(bytes)?;
            let variables = [file.required("current_u", "m/s")?, file.required("current_v", "m/s")?];
            let model = GridSeries::new(file, variables)?;
            strongest_ms = strongest_ms.max(model.strongest_ms());
            if strongest_ms > MOST_CURRENT_MS {
                return Err(damaged("it has a current that is too strong to be real"));
            }
            Ok(model)
        };
        let models = files.into_iter().map(read).collect::<Result<_, _>>()?;
        Ok(Self { models, strongest_kn: strongest_ms * KN_PER_MS })
    }
}

impl CurrentField for BestCurrent {
    fn current(&self, position: Position, time_unix_s: f64) -> Option<Current> {
        let [east_ms, north_ms] = self.models.iter().find_map(|model| model.sample(position, time_unix_s))?;
        Some(Current { east_kn: east_ms * KN_PER_MS, north_kn: north_ms * KN_PER_MS })
    }

    fn strongest_kn(&self) -> f64 {
        self.strongest_kn
    }
}

/// One or more wave files. At each place the first one that has waves there counts.
pub struct BestWaves {
    models: Vec<GridSeries<4>>,
}

impl BestWaves {
    pub fn from_files<'a>(files: impl IntoIterator<Item = &'a [u8]>) -> Result<Self, WindFileError> {
        let read = |bytes| {
            let file = Unpacked::from_bytes(bytes)?;
            let variables = [
                file.required("wave_height", "m")?,
                file.required("wave_period", "s")?,
                file.required("wave_east", "m")?,
                file.required("wave_north", "m")?,
            ];
            let model = GridSeries::new(file, variables)?;
            let is_too_high = |&height_m: &f32| f64::from(height_m) > MOST_WAVE_M;
            if model.variables[0].iter().any(is_too_high) {
                return Err(damaged("it has waves that are too high to be real"));
            }
            Ok(model)
        };
        Ok(Self { models: files.into_iter().map(read).collect::<Result<_, _>>()? })
    }
}

impl WaveField for BestWaves {
    fn waves(&self, position: Position, time_unix_s: f64) -> Option<Waves> {
        let [height_m, period_s, east, north] =
            self.models.iter().find_map(|model| model.sample(position, time_unix_s))?;
        // The arrow is as long as the waves are high, so that high waves count for more
        // when its direction is worked out between two grid points.
        let length = east.hypot(north).max(f64::MIN_POSITIVE);
        Some(Waves { height_m, period_s, to_east: east / length, to_north: north / length })
    }
}
