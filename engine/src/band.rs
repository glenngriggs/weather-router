//! A strip of water along a track.

use rustc_hash::FxHashSet;
use thiserror::Error;

use crate::cells::{Cell, Cells};
use crate::sphere::{FlatSea, Position, distance_nm, length, places_between};

/// The edge of a band is as rough as its cells. This many of them fit in its half width.
const CELLS_TO_EDGE: i32 = 8;
/// About a kilometer. The boat needs some room to steer, and a band of a few meters along a long
/// track would fill the memory with its cells.
const NARROWEST_NM: f64 = 0.5;

#[derive(Debug, Error, PartialEq)]
pub enum BandError {
    #[error("a band has to reach at least {NARROWEST_NM} nautical miles to each side of its track")]
    TooNarrow,
    #[error("a band needs a track with at least one place")]
    NoTrack,
}

/// The water within some distance of a track. A search that stays inside keeps to one choice
/// of route and can still tack.
pub struct Band {
    pub(crate) distance_nm: f64,
    cell_nm: f64,
    cells: Cells,
    /// A hash table, because the cells are small and a track around a coast leaves out most of them.
    inside: FxHashSet<Cell>,
}

impl Band {
    pub fn around(track: &[Position], distance_nm: f64) -> Result<Self, BandError> {
        if !(distance_nm.is_finite() && distance_nm >= NARROWEST_NM) {
            return Err(BandError::TooNarrow);
        }
        let mut last = *track.first().ok_or(BandError::NoTrack)?;
        let cell_nm = distance_nm / f64::from(CELLS_TO_EDGE);
        let cells = Cells::new(cell_nm, last.lon_deg);
        let mut inside = FxHashSet::default();
        let steps = || (-CELLS_TO_EDGE..=CELLS_TO_EDGE).map(|step| f64::from(step) * cell_nm);
        // The outer cells would reach past the edge.
        let circle: Vec<[f64; 2]> = steps()
            .flat_map(|east_nm| steps().map(move |north_nm| [east_nm, north_nm]))
            .filter(|&way| length(way) <= distance_nm - cell_nm)
            .collect();
        let mut fill_around = |place: Position| {
            let sea = FlatSea::around(place);
            for &[east_nm, north_nm] in &circle {
                inside.insert(cells.locate(sea.offset(east_nm, north_nm)).0);
            }
        };
        fill_around(last);
        for &next in track {
            // Sailed tracks have a point each minute, which is far more than the cells need.
            if self::distance_nm(last, next) >= cell_nm {
                places_between(last, next, cell_nm).for_each(&mut fill_around);
                last = next;
            }
        }
        Ok(Self { distance_nm, cell_nm, cells, inside })
    }

    pub(crate) fn holds(&self, position: Position) -> bool {
        self.inside.contains(&self.cells.locate(position).0)
    }

    /// Whether any part of the way between two places is outside. The first place is not checked.
    pub(crate) fn is_left(&self, from: Position, to: Position) -> bool {
        places_between(from, to, self.cell_nm).any(|place| !self.holds(place))
    }
}
