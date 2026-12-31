//! The map grids that weather models use, and how to find a place on them.

use serde::Deserialize;

use crate::sphere::{NM_PER_DEGREE, Position, initial_bearing_deg, normalize_lon_deg};

const M_PER_NM: f64 = 1852.0;
/// Points this close to a grid line, in cells, count as being on it. Model files
/// round their positions, which can put a grid point a little off its own line.
const ROUNDING_CELLS: f64 = 1e-3;

/// More rows or columns than any weather model has. It keeps a damaged header
/// from asking for more memory than a browser can count.
const MAX_SIDE: usize = 65_535;

/// A cone map keeps its radius for latitudes up to this one, and works it out beyond.
const HIGHEST_KEPT_LAT_DEG: usize = 80;
/// Between two of them the radius is less than 2 centimeters off.
const KEPT_LATS_PER_DEGREE: usize = 10;

/// A grid point and how much it counts at a place between grid points.
pub type WeightedNode = (usize, f64);

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Grid {
    LatLon(PlaneGrid<LatLon>),
    RotatedLatLon(PlaneGrid<RotatedLatLon>),
    Lambert(PlaneGrid<Lambert>),
    ReducedGaussian(ReducedGaussian),
}

/// The part of a model grid that is in the file, counted on the whole grid.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Crop {
    pub first_row: usize,
    pub first_column: usize,
    pub rows: usize,
    pub columns: usize,
}

/// A grid with even steps on some flat map.
#[derive(Clone, Debug, Deserialize)]
pub struct PlaneGrid<M> {
    #[serde(flatten)]
    map: M,
    model_rows: usize,
    model_columns: usize,
    #[serde(default)]
    wraps: bool,
    crop: Crop,
}

/// Turns places on earth into map coordinates and back.
pub trait FlatMap {
    /// Column and row on the whole grid. Whole numbers are grid points.
    fn to_cell(&self, position: Position) -> (f64, f64);
    fn to_position(&self, column: f64, row: f64) -> Position;
    /// The row change that goes up the map, the way positive v points.
    fn up_row_step(&self) -> f64;
    fn cell_size_nm(&self, row: f64) -> (f64, f64);
    fn is_usable(&self) -> bool;
}

#[derive(Clone, Debug, Deserialize)]
pub struct LatLon {
    first_lat_deg: f64,
    lat_step_deg: f64,
    first_lon_deg: f64,
    lon_step_deg: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RotatedLatLon {
    south_pole_lat_deg: f64,
    south_pole_lon_deg: f64,
    #[serde(flatten)]
    turned: LatLon,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(from = "LambertHeader")]
pub struct Lambert {
    central_lon_deg: f64,
    step_m: f64,
    /// How much of a full turn the flattened cone covers.
    cone: f64,
    /// Radius on the map of latitude 0 times its tangent term.
    scale_m: f64,
    first_x_m: f64,
    first_y_m: f64,
    /// Meters from the tip of the cone for even steps of latitude from the south, and how many
    /// more there are per step. The formula took a tenth of a whole search.
    radii_m: Vec<(f64, f64)>,
}

#[derive(Deserialize)]
struct LambertHeader {
    earth_radius_m: f64,
    tangent_lat_deg: f64,
    central_lon_deg: f64,
    first_lat_deg: f64,
    first_lon_deg: f64,
    step_m: f64,
}

/// ECMWF's grid, with fewer points in the rows near the poles.
#[derive(Clone, Debug, Deserialize)]
#[serde(from = "ReducedGaussianHeader")]
pub struct ReducedGaussian {
    n: usize,
    first_row: usize,
    row_crops: Vec<RowCrop>,
    /// The number of points before each row.
    points_before: Vec<usize>,
}

#[derive(Deserialize)]
struct ReducedGaussianHeader {
    n: usize,
    first_row: usize,
    row_crops: Vec<RowCrop>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
struct RowCrop {
    first_point: usize,
    points: usize,
}

impl Grid {
    pub fn node_count(&self) -> usize {
        match self {
            Grid::LatLon(grid) => grid.node_count(),
            Grid::RotatedLatLon(grid) => grid.node_count(),
            Grid::Lambert(grid) => grid.node_count(),
            Grid::ReducedGaussian(grid) => grid.row_crops.iter().map(|row| row.points).sum(),
        }
    }

    /// The four grid points around a place, or nothing if it is outside the file.
    pub fn surrounding_nodes(&self, position: Position) -> Option<[WeightedNode; 4]> {
        match self {
            Grid::LatLon(grid) => grid.surrounding_nodes(position),
            Grid::RotatedLatLon(grid) => grid.surrounding_nodes(position),
            Grid::Lambert(grid) => grid.surrounding_nodes(position),
            Grid::ReducedGaussian(grid) => grid.surrounding_nodes(position),
        }
    }

    /// The true direction in which the grid's own "up" points, for every node.
    pub fn up_directions_deg(&self) -> Vec<f64> {
        match self {
            Grid::LatLon(grid) => vec![0.0; grid.node_count()],
            Grid::RotatedLatLon(grid) => grid.up_directions_deg(),
            Grid::Lambert(grid) => grid.up_directions_deg(),
            Grid::ReducedGaussian(_) => vec![0.0; self.node_count()],
        }
    }

    /// The same grid points, and how far the place is inside the edge of the whole model. Global
    /// grids have no edge and give infinity.
    pub fn nodes_and_edge_nm(&self, position: Position) -> Option<([WeightedNode; 4], f64)> {
        match self {
            Grid::LatLon(grid) => grid.nodes_and_edge_nm(position),
            Grid::RotatedLatLon(grid) => grid.nodes_and_edge_nm(position),
            Grid::Lambert(grid) => grid.nodes_and_edge_nm(position),
            Grid::ReducedGaussian(grid) => Some((grid.surrounding_nodes(position)?, f64::INFINITY)),
        }
    }

    /// How far each node is from the nearest node that has no value.
    pub fn distances_to_missing_nm(&self, is_missing: &[bool]) -> Vec<f64> {
        match self {
            Grid::LatLon(grid) => grid.distances_to_missing_nm(is_missing),
            Grid::RotatedLatLon(grid) => grid.distances_to_missing_nm(is_missing),
            Grid::Lambert(grid) => grid.distances_to_missing_nm(is_missing),
            Grid::ReducedGaussian(_) => vec![f64::INFINITY; is_missing.len()],
        }
    }

    /// Says what is wrong with the grid description, if anything.
    pub fn problem(&self) -> Option<&'static str> {
        match self {
            Grid::LatLon(grid) => grid.problem(),
            Grid::RotatedLatLon(grid) => grid.problem(),
            Grid::Lambert(grid) => grid.problem(),
            Grid::ReducedGaussian(grid) => grid.problem(),
        }
    }
}

impl<M: FlatMap> PlaneGrid<M> {
    fn node_count(&self) -> usize {
        self.crop.rows * self.crop.columns
    }

    fn problem(&self) -> Option<&'static str> {
        let crop = &self.crop;
        let (rows, columns) = (self.model_rows, self.model_columns);
        let first_column_limit = if self.wraps { columns } else { columns.saturating_sub(crop.columns) + 1 };
        if rows > MAX_SIDE || columns > MAX_SIDE {
            Some("the model grid is too large")
        } else if crop.rows < 2 || crop.columns < 2 {
            Some("the crop needs at least 2 rows and 2 columns")
        } else if crop.rows > rows || crop.first_row > rows - crop.rows {
            Some("the crop has rows outside the model grid")
        } else if crop.columns > columns || crop.first_column >= first_column_limit {
            Some("the crop has columns outside the model grid")
        } else if !self.map.is_usable() {
            Some("the map settings do not make sense")
        } else {
            None
        }
    }

    fn surrounding_nodes(&self, position: Position) -> Option<[WeightedNode; 4]> {
        self.nodes_around(self.map.to_cell(position))
    }

    /// Finding the place on the map takes longer than all the rest, so it is done once for both.
    fn nodes_and_edge_nm(&self, position: Position) -> Option<([WeightedNode; 4], f64)> {
        let cell = self.map.to_cell(position);
        Some((self.nodes_around(cell)?, self.distance_inside_edge_nm(cell)))
    }

    /// The place is given as column and row on the whole grid.
    fn nodes_around(&self, (column, row): (f64, f64)) -> Option<[WeightedNode; 4]> {
        let mut column = column - self.crop.first_column as f64;
        if self.wraps {
            let around = self.model_columns as f64;
            column = (column + ROUNDING_CELLS).rem_euclid(around) - ROUNDING_CELLS;
        }
        let goes_around = self.wraps && self.crop.columns == self.model_columns;
        let (left, right, right_share) = neighbors(column, self.crop.columns, goes_around)?;
        let (low, high, high_share) = neighbors(row - self.crop.first_row as f64, self.crop.rows, false)?;
        let node = |r: usize, c: usize| r * self.crop.columns + c;
        Some([
            (node(low, left), (1.0 - high_share) * (1.0 - right_share)),
            (node(low, right), (1.0 - high_share) * right_share),
            (node(high, left), high_share * (1.0 - right_share)),
            (node(high, right), high_share * right_share),
        ])
    }

    fn up_directions_deg(&self) -> Vec<f64> {
        // Small enough to be a direction, large enough to stay clear of rounding.
        const STEP_CELLS: f64 = 0.01;
        let row_step = self.map.up_row_step() * STEP_CELLS;
        self.whole_grid_cells()
            .map(|(column, row)| {
                let here = self.map.to_position(column, row);
                initial_bearing_deg(here, self.map.to_position(column, row + row_step))
            })
            .collect()
    }

    fn whole_grid_cells(&self) -> impl Iterator<Item = (f64, f64)> {
        let crop = self.crop;
        (0..crop.rows).flat_map(move |r| {
            (0..crop.columns).map(move |c| ((crop.first_column + c) as f64, (crop.first_row + r) as f64))
        })
    }

    fn distance_inside_edge_nm(&self, (column, row): (f64, f64)) -> f64 {
        if self.wraps {
            return f64::INFINITY;
        }
        let (column_nm, row_nm) = self.map.cell_size_nm(row);
        let columns_inside = column.min((self.model_columns - 1) as f64 - column);
        let rows_inside = row.min((self.model_rows - 1) as f64 - row);
        (columns_inside * column_nm).min(rows_inside * row_nm).max(0.0)
    }

    /// Sweeps the grid forward and back, passing the distance from node to node.
    /// The answer can be a few percent long, which is fine for a fade.
    fn distances_to_missing_nm(&self, is_missing: &[bool]) -> Vec<f64> {
        let mut distances: Vec<f64> =
            is_missing.iter().map(|&missing| if missing { 0.0 } else { f64::INFINITY }).collect();
        if !is_missing.contains(&true) {
            return distances;
        }
        let (rows, columns) = (self.crop.rows as isize, self.crop.columns as isize);
        let sizes: Vec<(f64, f64)> =
            (0..self.crop.rows).map(|r| self.map.cell_size_nm((self.crop.first_row + r) as f64)).collect();
        let mut relax = |r: isize, c: isize, neighbors: [(isize, isize); 4]| {
            let (column_nm, row_nm) = sizes[r as usize];
            for (dr, dc) in neighbors {
                let (nr, nc) = (r + dr, c + dc);
                if nr < 0 || nr >= rows || nc < 0 || nc >= columns {
                    continue;
                }
                let step_nm = (dr as f64 * row_nm).hypot(dc as f64 * column_nm);
                let through = distances[(nr * columns + nc) as usize] + step_nm;
                let here = &mut distances[(r * columns + c) as usize];
                *here = here.min(through);
            }
        };
        for r in 0..rows {
            for c in 0..columns {
                relax(r, c, [(0, -1), (-1, -1), (-1, 0), (-1, 1)]);
            }
        }
        for r in (0..rows).rev() {
            for c in (0..columns).rev() {
                relax(r, c, [(0, 1), (1, 1), (1, 0), (1, -1)]);
            }
        }
        distances
    }
}

/// The grid points before and after a coordinate, and the share of the one after.
/// On a row that goes around the earth, the first point follows the last one.
fn neighbors(coordinate: f64, points: usize, goes_around: bool) -> Option<(usize, usize, f64)> {
    let last = if goes_around { points } else { points - 1 };
    if !(-ROUNDING_CELLS..=last as f64 + ROUNDING_CELLS).contains(&coordinate) {
        return None;
    }
    let nearest = coordinate.round();
    let on_a_line = (coordinate - nearest).abs() <= ROUNDING_CELLS;
    let coordinate = if on_a_line { nearest } else { coordinate };
    let before = (coordinate.floor() as usize).min(last - 1);
    Some((before, (before + 1) % points, coordinate - before as f64))
}

impl FlatMap for LatLon {
    fn to_cell(&self, position: Position) -> (f64, f64) {
        // Measured from the first column, so that a grid may start anywhere.
        let half_step = self.lon_step_deg / 2.0;
        let east_deg = (position.lon_deg - self.first_lon_deg + half_step).rem_euclid(360.0) - half_step;
        (east_deg / self.lon_step_deg, (position.lat_deg - self.first_lat_deg) / self.lat_step_deg)
    }

    fn to_position(&self, column: f64, row: f64) -> Position {
        Position {
            lat_deg: self.first_lat_deg + row * self.lat_step_deg,
            lon_deg: normalize_lon_deg(self.first_lon_deg + column * self.lon_step_deg),
        }
    }

    fn up_row_step(&self) -> f64 {
        self.lat_step_deg.signum()
    }

    fn cell_size_nm(&self, row: f64) -> (f64, f64) {
        let lat_deg = self.first_lat_deg + row * self.lat_step_deg;
        let column_nm = self.lon_step_deg * NM_PER_DEGREE * lat_deg.to_radians().cos();
        (column_nm.max(0.0), self.lat_step_deg.abs() * NM_PER_DEGREE)
    }

    fn is_usable(&self) -> bool {
        let starts = self.first_lat_deg.abs() <= 90.0 && self.first_lon_deg.abs() <= 360.0;
        starts
            && (0.0..90.0).contains(&self.lat_step_deg.abs())
            && self.lat_step_deg != 0.0
            && self.lon_step_deg > 0.0
            && self.lon_step_deg < 90.0
    }
}

impl RotatedLatLon {
    /// Turns a point around the axis that moves the pole. `tilt_sign` picks the way.
    fn tilt(&self, lat_deg: f64, lon_deg: f64, tilt_sign: f64) -> (f64, f64) {
        let (tilt_sin, tilt_cos) = (90.0 + self.south_pole_lat_deg).to_radians().sin_cos();
        let tilt_sin = tilt_sin * tilt_sign;
        let (lat_sin, lat_cos) = lat_deg.to_radians().sin_cos();
        let (lon_sin, lon_cos) = lon_deg.to_radians().sin_cos();
        let (x, y, z) = (lat_cos * lon_cos, lat_cos * lon_sin, lat_sin);
        let (turned_x, turned_z) = (tilt_cos * x + tilt_sin * z, tilt_cos * z - tilt_sin * x);
        (turned_z.clamp(-1.0, 1.0).asin().to_degrees(), y.atan2(turned_x).to_degrees())
    }
}

impl FlatMap for RotatedLatLon {
    fn to_cell(&self, position: Position) -> (f64, f64) {
        let lon_from_pole = position.lon_deg - self.south_pole_lon_deg;
        let (lat_deg, lon_deg) = self.tilt(position.lat_deg, lon_from_pole, 1.0);
        // A point just west of the grid must come out negative, not almost a full turn east.
        let west_of_first = normalize_lon_deg(lon_deg - self.turned.first_lon_deg);
        let column = west_of_first / self.turned.lon_step_deg;
        (column, (lat_deg - self.turned.first_lat_deg) / self.turned.lat_step_deg)
    }

    fn to_position(&self, column: f64, row: f64) -> Position {
        let turned = self.turned.to_position(column, row);
        let (lat_deg, lon_from_pole) = self.tilt(turned.lat_deg, turned.lon_deg, -1.0);
        Position { lat_deg, lon_deg: normalize_lon_deg(lon_from_pole + self.south_pole_lon_deg) }
    }

    fn up_row_step(&self) -> f64 {
        self.turned.up_row_step()
    }

    fn cell_size_nm(&self, row: f64) -> (f64, f64) {
        self.turned.cell_size_nm(row)
    }

    fn is_usable(&self) -> bool {
        let pole = self.south_pole_lat_deg.abs() <= 90.0 && self.south_pole_lon_deg.abs() <= 360.0;
        pole && self.turned.is_usable()
    }
}

/// The term by which a cone map stretches latitude.
fn lambert_tangent(lat_deg: f64) -> f64 {
    (45.0 + lat_deg / 2.0).to_radians().tan()
}

impl From<LambertHeader> for Lambert {
    /// Formulas from Snyder, Map Projections: A Working Manual, USGS 1987, page 107.
    fn from(header: LambertHeader) -> Self {
        let cone = header.tangent_lat_deg.to_radians().sin();
        let tangent_cos = header.tangent_lat_deg.to_radians().cos();
        let scale_m =
            header.earth_radius_m * tangent_cos * lambert_tangent(header.tangent_lat_deg).powf(cone) / cone;
        let mut map = Lambert {
            central_lon_deg: header.central_lon_deg,
            step_m: header.step_m,
            cone,
            scale_m,
            first_x_m: 0.0,
            first_y_m: 0.0,
            radii_m: Vec::new(),
        };
        map.radii_m = (0..=2 * HIGHEST_KEPT_LAT_DEG * KEPT_LATS_PER_DEGREE)
            .map(|step| {
                let lat_deg = step as f64 / KEPT_LATS_PER_DEGREE as f64 - HIGHEST_KEPT_LAT_DEG as f64;
                let radius_m = map.exact_radius_m(lat_deg);
                let per_radian_m = -cone * radius_m / lat_deg.to_radians().cos();
                (radius_m, per_radian_m * (1.0 / KEPT_LATS_PER_DEGREE as f64).to_radians())
            })
            .collect();
        let first = Position { lat_deg: header.first_lat_deg, lon_deg: header.first_lon_deg };
        (map.first_x_m, map.first_y_m) = map.to_plane_m(first);
        map
    }
}

impl Lambert {
    fn exact_radius_m(&self, lat_deg: f64) -> f64 {
        self.scale_m / lambert_tangent(lat_deg).powf(self.cone)
    }

    /// The same from the kept radii, along a curve that has their slopes too.
    fn radius_m(&self, lat_deg: f64) -> f64 {
        let step = (lat_deg + HIGHEST_KEPT_LAT_DEG as f64) * KEPT_LATS_PER_DEGREE as f64;
        // South of the first one the step is negative, and that must not count as the first.
        let after = if step >= 0.0 { self.radii_m.get(step as usize..) } else { None };
        let Some(&[(before_m, before_slope), (after_m, after_slope), ..]) = after else {
            return self.exact_radius_m(lat_deg);
        };
        let share = step.fract();
        let left = 1.0 - share;
        left * left * ((1.0 + 2.0 * share) * before_m + share * before_slope)
            + share * share * ((1.0 + 2.0 * left) * after_m - left * after_slope)
    }

    /// Meters east of the central longitude, and north of the tip of the cone.
    fn to_plane_m(&self, position: Position) -> (f64, f64) {
        let radius_m = self.radius_m(position.lat_deg);
        let lon_from_center = normalize_lon_deg(position.lon_deg - self.central_lon_deg);
        let (sin, cos) = (self.cone * lon_from_center.to_radians()).sin_cos();
        (radius_m * sin, -radius_m * cos)
    }
}

impl FlatMap for Lambert {
    fn to_cell(&self, position: Position) -> (f64, f64) {
        let (x_m, y_m) = self.to_plane_m(position);
        ((x_m - self.first_x_m) / self.step_m, (y_m - self.first_y_m) / self.step_m)
    }

    fn to_position(&self, column: f64, row: f64) -> Position {
        let x_m = self.first_x_m + column * self.step_m;
        let y_m = self.first_y_m + row * self.step_m;
        let tangent = (self.scale_m / x_m.hypot(y_m)).powf(1.0 / self.cone);
        let lon_from_center = x_m.atan2(-y_m).to_degrees() / self.cone;
        Position {
            lat_deg: 2.0 * tangent.atan().to_degrees() - 90.0,
            lon_deg: normalize_lon_deg(self.central_lon_deg + lon_from_center),
        }
    }

    fn up_row_step(&self) -> f64 {
        1.0
    }

    fn cell_size_nm(&self, _row: f64) -> (f64, f64) {
        (self.step_m / M_PER_NM, self.step_m / M_PER_NM)
    }

    fn is_usable(&self) -> bool {
        let first = self.to_position(0.0, 0.0);
        self.step_m > 0.0 && self.scale_m > 0.0 && first.lat_deg.is_finite() && first.lon_deg.is_finite()
    }
}

impl From<ReducedGaussianHeader> for ReducedGaussian {
    fn from(ReducedGaussianHeader { n, first_row, row_crops }: ReducedGaussianHeader) -> Self {
        let mut points: usize = 0;
        // A damaged header can ask for more points than can be counted. The size check finds that.
        let before = |row: &RowCrop| {
            let before = points;
            points = points.saturating_add(row.points);
            before
        };
        let points_before = row_crops.iter().map(before).collect();
        Self { n, first_row, row_crops, points_before }
    }
}

impl ReducedGaussian {
    fn problem(&self) -> Option<&'static str> {
        if self.n > MAX_SIDE / 2 {
            return Some("the model grid is too large");
        }
        let rows = 2 * self.n;
        if self.row_crops.len() < 2 || self.row_crops.iter().any(|row| row.points < 2) {
            return Some("the crop needs at least 2 rows with 2 points each");
        }
        if self.row_crops.len() > rows || self.first_row > rows - self.row_crops.len() {
            return Some("the crop has rows outside the model grid");
        }
        let fits = |(row, crop): (usize, &RowCrop)| {
            let points = self.points_in_row(self.first_row + row);
            crop.first_point < points && crop.points <= points
        };
        let all_fit = self.row_crops.iter().enumerate().all(fits);
        (!all_fit).then_some("the crop has points outside a row of the model grid")
    }

    /// Even spacing differs from the real Gaussian rows by at most 0.0011 degrees.
    fn row_step_deg(&self) -> f64 {
        180.0 / (2.0 * self.n as f64 + 0.5)
    }

    fn points_in_row(&self, row: usize) -> usize {
        const POINTS_IN_FIRST_ROW: usize = 20;
        const POINTS_ADDED_PER_ROW: usize = 4;
        let rows_from_pole = row.min(2 * self.n - 1 - row);
        POINTS_IN_FIRST_ROW + POINTS_ADDED_PER_ROW * rows_from_pole
    }

    fn surrounding_nodes(&self, position: Position) -> Option<[WeightedNode; 4]> {
        let row = (self.n as f64 - 0.5) - position.lat_deg / self.row_step_deg();
        let (upper, lower, lower_share) =
            neighbors(row - self.first_row as f64, self.row_crops.len(), false)?;
        let (above, below) = (self.points_before[upper], self.points_before[lower]);
        let [a, b] = self.nodes_in_row(upper, position.lon_deg)?;
        let [c, d] = self.nodes_in_row(lower, position.lon_deg)?;
        Some([
            (above + a.0, a.1 * (1.0 - lower_share)),
            (above + b.0, b.1 * (1.0 - lower_share)),
            (below + c.0, c.1 * lower_share),
            (below + d.0, d.1 * lower_share),
        ])
    }

    fn nodes_in_row(&self, crop_row: usize, lon_deg: f64) -> Option<[WeightedNode; 2]> {
        let crop = self.row_crops[crop_row];
        let points_around = self.points_in_row(self.first_row + crop_row);
        let around = points_around as f64;
        let point = lon_deg.rem_euclid(360.0) / 360.0 * around - crop.first_point as f64;
        let point = (point + ROUNDING_CELLS).rem_euclid(around) - ROUNDING_CELLS;
        let (left, right, right_share) = neighbors(point, crop.points, crop.points == points_around)?;
        Some([(left, 1.0 - right_share), (right, right_share)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The grid of HRRR. The step of 0.0137 degrees does not fall on the kept latitudes.
    #[test]
    fn a_cone_map_has_the_radius_of_the_formula_at_every_latitude() {
        let map = Lambert::from(LambertHeader {
            earth_radius_m: 6_371_229.0,
            tangent_lat_deg: 38.5,
            central_lon_deg: -97.5,
            first_lat_deg: 21.138123,
            first_lon_deg: -122.719528,
            step_m: 3000.0,
        });
        for step in -6500..=6500 {
            let lat_deg = f64::from(step) * 0.0137;
            let off_m = map.radius_m(lat_deg) - map.exact_radius_m(lat_deg);
            assert!(off_m.abs() < 0.02, "{off_m} m at {lat_deg}");
        }
    }
}
