//! Reads the coastline files. See docs/LAND_FILE.md.

use std::io::Read;

use flate2::read::GzDecoder;
use thiserror::Error;

use crate::land::{Land, ShorePoint, Tile};
use crate::sphere::Position;

const MARK: &[u8] = b"WLND";
const VERSION: u8 = 1;
const STEPS_PER_DEGREE: f64 = 100_000.0;
const TILE_DEG: f64 = 5.0;
/// Far more than any tile holds. A damaged file must not fill the memory.
const MOST_BYTES: u64 = 200_000_000;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum LandFileError {
    #[error("this is not a land file")]
    NotALandFile,
    #[error("this land file has version {0}, but only version {VERSION} can be read")]
    Version(u8),
    #[error("the land file is damaged")]
    Damaged,
}

impl Land {
    /// Puts several tiles together.
    pub fn from_files(files: impl IntoIterator<Item = impl Read>) -> Result<Self, LandFileError> {
        let tiles = files.into_iter().map(read_tile).collect::<Result<_, _>>()?;
        Ok(Self::from_tiles(tiles))
    }
}

fn read_tile(file: impl Read) -> Result<Tile, LandFileError> {
    let mut bytes = Vec::new();
    let unpacked = GzDecoder::new(file).take(MOST_BYTES).read_to_end(&mut bytes);
    unpacked.map_err(|_| LandFileError::NotALandFile)?;
    let rest = bytes.strip_prefix(MARK).ok_or(LandFileError::NotALandFile)?;
    let (&version, rest) = rest.split_first().ok_or(LandFileError::Damaged)?;
    if version != VERSION {
        return Err(LandFileError::Version(version));
    }
    let mut numbers = Varints(rest);
    let (south_deg, west_deg) = (numbers.next_signed()? as f64, numbers.next_signed()? as f64);
    let corner_is_land = numbers.next()? == 1;
    let line_count = numbers.next()?;
    let mut points = Vec::new();
    let lengths = (0..line_count).map(|_| read_line(&mut numbers, &mut points)).collect::<Result<_, _>>()?;
    points.shrink_to_fit();
    Ok(Tile {
        south_deg,
        west_deg,
        height_deg: TILE_DEG,
        width_deg: TILE_DEG,
        corner_is_land,
        points,
        lengths,
    })
}

/// Adds the points of a line to those of its tile, and gives their number.
fn read_line(numbers: &mut Varints, points: &mut Vec<ShorePoint>) -> Result<usize, LandFileError> {
    let (mut lat, mut lon) = (0, 0);
    let point_count = numbers.next()?;
    for _ in 0..point_count {
        lat += numbers.next_signed()?;
        lon += numbers.next_signed()?;
        let position =
            Position { lat_deg: lat as f64 / STEPS_PER_DEGREE, lon_deg: lon as f64 / STEPS_PER_DEGREE };
        if position.lat_deg.abs() > 90.0 || position.lon_deg.abs() > 180.0 {
            return Err(LandFileError::Damaged);
        }
        points.push(position.into());
    }
    Ok(point_count as usize)
}

/// Whole numbers of 7 bits per byte. The top bit says that more bytes follow.
struct Varints<'a>(&'a [u8]);

impl Varints<'_> {
    fn next(&mut self) -> Result<u32, LandFileError> {
        let mut number: u32 = 0;
        for shift in (0..u32::BITS).step_by(7) {
            let (&byte, rest) = self.0.split_first().ok_or(LandFileError::Damaged)?;
            self.0 = rest;
            number |= u32::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Ok(number);
            }
        }
        Err(LandFileError::Damaged)
    }

    /// Small numbers of either sign take few bytes: 0, -1, 1, -2 are stored as 0, 1, 2, 3.
    fn next_signed(&mut self) -> Result<i64, LandFileError> {
        let number = i64::from(self.next()?);
        Ok(if number % 2 == 0 { number / 2 } else { -(number + 1) / 2 })
    }
}
