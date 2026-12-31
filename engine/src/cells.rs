//! Square cells on the sea, and which of them a search has reached.

use crate::sphere::{NM_PER_DEGREE, Position, normalize_lon_deg, offset};

/// Latitude bands of one degree, each with one width of cells.
const BANDS: usize = 180;

#[derive(Clone)]
pub struct Cells {
    size_nm: f64,
    /// Longitudes are measured from here, so that the date line is far away.
    middle_lon_deg: f64,
    /// Miles in one degree of longitude, for each band.
    nm_per_lon_degree: [f64; BANDS],
}

/// Row and column of a cell.
pub type Cell = (i32, i32);

/// Miles east and north.
pub type Miles = [f64; 2];

impl Cells {
    pub fn new(size_nm: f64, middle_lon_deg: f64) -> Self {
        let nm_per_lon_degree =
            std::array::from_fn(|band| NM_PER_DEGREE * (band as f64 - 89.5).to_radians().cos());
        Self { size_nm, middle_lon_deg, nm_per_lon_degree }
    }

    /// The cell a point is in, and where the point is from the middle of the cell.
    pub fn locate(&self, position: Position) -> (Cell, Miles) {
        let north = position.lat_deg * NM_PER_DEGREE / self.size_nm;
        let row = north.floor();
        let east_deg = normalize_lon_deg(position.lon_deg - self.middle_lon_deg);
        let east = east_deg * self.nm_per_lon_degree(row) / self.size_nm;
        let column = east.floor();
        let from_middle = [(east - column - 0.5) * self.size_nm, (north - row - 0.5) * self.size_nm];
        ((row as i32, column as i32), from_middle)
    }

    /// A cell and the ones around it. Rows have cells of different widths, so the
    /// neighbors are found by position.
    fn around(&self, cell: Cell) -> impl Iterator<Item = Cell> {
        let middle = self.middle_of(cell);
        (-1..=1).flat_map(|north| (-1..=1).map(move |east| (east, north))).map(move |(east, north)| {
            let (east_nm, north_nm) = (f64::from(east) * self.size_nm, f64::from(north) * self.size_nm);
            self.locate(offset(middle, east_nm, north_nm)).0
        })
    }

    pub fn middle_of(&self, (row, column): Cell) -> Position {
        let (row, column) = (f64::from(row), f64::from(column));
        let east_deg = (column + 0.5) * self.size_nm / self.nm_per_lon_degree(row);
        Position {
            lat_deg: (row + 0.5) * self.size_nm / NM_PER_DEGREE,
            lon_deg: normalize_lon_deg(self.middle_lon_deg + east_deg),
        }
    }

    /// Goes by the middle of the row, because every cell of a row needs the same
    /// width or they would not line up.
    fn nm_per_lon_degree(&self, row: f64) -> f64 {
        let middle_lat_deg = (row + 0.5) * self.size_nm / NM_PER_DEGREE;
        self.nm_per_lon_degree[((middle_lat_deg + 90.0).max(0.0) as usize).min(BANDS - 1)]
    }
}

/// A value for each of some cells. A search asks for them millions of times, and with rows of
/// values side by side that is faster than in a hash table.
pub struct CellMap<T> {
    first_row: i32,
    rows: Vec<Row<T>>,
}

struct Row<T> {
    first_column: i32,
    values: Vec<Option<T>>,
}

impl<T: Copy> CellMap<T> {
    pub fn new() -> Self {
        Self { first_row: 0, rows: Vec::new() }
    }

    pub fn get(&self, (row, column): Cell) -> Option<T> {
        let row = self.rows.get(usize::try_from(row - self.first_row).ok()?)?;
        *row.values.get(usize::try_from(column - row.first_column).ok()?)?
    }

    /// The place for the value of a cell, which may be empty still.
    pub fn place(&mut self, (row, column): Cell) -> &mut Option<T> {
        let empty_row = || Row { first_column: column, values: Vec::new() };
        let row = reach(&mut self.rows, &mut self.first_row, row, empty_row);
        reach(&mut row.values, &mut row.first_column, column, || None)
    }

    fn iter(&self) -> impl Iterator<Item = (Cell, T)> {
        (self.first_row..).zip(&self.rows).flat_map(|(number, row)| {
            let values = (row.first_column..).zip(&row.values);
            values.filter_map(move |(column, value)| Some(((number, column), (*value)?)))
        })
    }
}

/// The item with a number, after filling up the list to it at either end.
fn reach<'a, I>(items: &'a mut Vec<I>, first: &mut i32, number: i32, empty: impl FnMut() -> I) -> &'a mut I {
    if items.is_empty() {
        *first = number;
    }
    if number < *first {
        let missing = (*first - number) as usize;
        items.splice(0..0, std::iter::repeat_with(empty).take(missing));
        *first = number;
        return &mut items[0];
    }
    let index = (number - *first) as usize;
    if index >= items.len() {
        items.resize_with(index + 1, empty);
    }
    &mut items[index]
}

/// Which cells a search has been in, and when it first got there, counted from its
/// own start.
pub struct Area {
    cells: Cells,
    reached_after_s: CellMap<f64>,
}

impl Area {
    pub fn new(cells: Cells) -> Self {
        Self { cells, reached_after_s: CellMap::new() }
    }

    pub fn reached_after_s(&self, position: Position) -> Option<f64> {
        self.reached_after_s.get(self.cells.locate(position).0)
    }

    pub fn add(&mut self, position: Position, after_s: f64) {
        self.add_cell(self.cells.locate(position).0, after_s);
    }

    /// Adds the cells next to the known ones, since a search jumps over some.
    pub fn widened(&self) -> Self {
        let mut wider = Self::new(self.cells.clone());
        for (cell, after_s) in self.reached_after_s.iter() {
            for near in self.cells.around(cell) {
                wider.add_cell(near, after_s);
            }
        }
        wider
    }

    /// The middle of each cell, and when the search was there.
    pub fn cells(&self) -> impl Iterator<Item = (Position, f64)> {
        self.reached_after_s.iter().map(|(cell, after_s)| (self.cells.middle_of(cell), after_s))
    }

    fn add_cell(&mut self, cell: Cell, after_s: f64) {
        let known = self.reached_after_s.place(cell);
        *known = Some(known.map_or(after_s, |known| known.min(after_s)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cell_map_grows_to_every_side() {
        let mut map = CellMap::new();
        let cells = [(2, 5), (2, 3), (4, 7), (-1, -6), (2, 9)];
        for (number, cell) in cells.into_iter().enumerate() {
            assert_eq!(map.get(cell), None);
            *map.place(cell) = Some(number);
        }
        for (number, cell) in cells.into_iter().enumerate() {
            assert_eq!(map.get(cell), Some(number));
        }
        assert_eq!([(2, 4), (3, 7), (5, 7), (-2, 0), (2, 10), (2, 2)].map(|cell| map.get(cell)), [None; 6]);
        let found: Vec<Cell> = map.iter().map(|(cell, _)| cell).collect();
        assert_eq!(found, [(-1, -6), (2, 3), (2, 5), (2, 9), (4, 7)]);
    }
}
