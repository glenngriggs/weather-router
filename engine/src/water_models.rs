//! Current and waves from files, ready to be asked about any place and time.
//!
//! Both files have the form of a wind file, with other variables. On land they have no
//! values.

use std::io::Read;

use crate::conditions::{Current, CurrentField, WaveField, Waves};
use crate::interpolation::surrounding_times;
use crate::sphere::{Position, length};
use crate::wind_file::{Column, WeatherFile, WindAxes, WindFileError};
use crate::wind_model::KN_PER_MS;

/// Almost 30 knots. No current is that strong, so more than this means a damaged file.
const MOST_CURRENT_MS: f64 = 15.0;
/// The highest significant wave height a buoy has measured is 19 m (WMO, 2016).
const MOST_WAVE_M: f64 = 30.0;

/// Some variables on one grid at some times.
struct GridSeries<const N: usize> {
    file: WeatherFile,
    columns: [Column; N],
}

impl<const N: usize> GridSeries<N> {
    /// Takes the variables with these names and units.
    fn read(file: impl Read, variables: [(&'static str, &'static str); N]) -> Result<Self, WindFileError> {
        let file = WeatherFile::read(file)?;
        if file.header.wind_axes != WindAxes::TrueNorth {
            return Err(damaged("its directions do not refer to true north"));
        }
        let mut columns = [Column::default(); N];
        for (column, (name, units)) in columns.iter_mut().zip(variables) {
            *column = file.required(name, units)?;
            let hours = file.header.valid_times_unix_s.len();
            let is_empty = |hour| (0..file.nodes).all(|node| file.value(*column, hour, node).is_nan());
            if (0..hours).any(is_empty) {
                return Err(damaged("it has an hour without any values"));
            }
        }
        Ok(Self { file, columns })
    }

    /// Nothing outside the area and the hours of the file, and on land. Close to the shore
    /// only the grid points on the water count, or the current would fade where tides are
    /// often strongest.
    fn sample(&self, position: Position, time_unix_s: f64) -> Option<[f64; N]> {
        let (earlier, later_share) = surrounding_times(&self.file.header.valid_times_unix_s, time_unix_s)?;
        let nodes = self.file.header.grid.surrounding_nodes(position)?;
        let (mut sums, mut total) = ([0.0; N], 0.0);
        for (step, time_share) in [(earlier, 1.0 - later_share), (earlier + 1, later_share)] {
            for (node, node_share) in nodes {
                let share = time_share * node_share;
                if share == 0.0 {
                    continue;
                }
                let point = self.file.point(step, node);
                let values = self.columns.map(|column| f64::from(column.of(point)));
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
        let [east, north] = self.columns.map(|column| self.file.all(column).map(f64::from));
        east.zip(north).map(|(u, v)| length([u, v])).fold(0.0, f64::max)
    }
}

impl BestCurrent {
    pub fn from_files(files: impl IntoIterator<Item = impl Read>) -> Result<Self, WindFileError> {
        let mut strongest_ms: f64 = 0.0;
        let read = |file| {
            let model = GridSeries::read(file, [("current_u", "m/s"), ("current_v", "m/s")])?;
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
    pub fn from_files(files: impl IntoIterator<Item = impl Read>) -> Result<Self, WindFileError> {
        let read = |file| {
            let variables =
                [("wave_height", "m"), ("wave_period", "s"), ("wave_east", "m"), ("wave_north", "m")];
            let model = GridSeries::read(file, variables)?;
            if model.file.all(model.columns[0]).any(|height_m| f64::from(height_m) > MOST_WAVE_M) {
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
        let length = length([east, north]).max(f64::MIN_POSITIVE);
        Some(Waves { height_m, period_s, to_east: east / length, to_north: north / length })
    }
}
