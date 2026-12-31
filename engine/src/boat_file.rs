//! Reads a boat with its speed table from JSON.

use serde::Deserialize;
use thiserror::Error;

use crate::boat::{Boat, BoatSpeedError, BoatSpeeds, WindRow};

#[derive(Debug, Error)]
pub enum BoatFileError {
    #[error("this is not a boat file: {0}")]
    Json(#[from] serde_json::Error),
    #[error("in the row for {0} kn of wind, the angles and speeds differ in number")]
    RowLength(f64),
    #[error(transparent)]
    Speeds(#[from] BoatSpeedError),
}

/// The parts of a boat file that routing needs. The rest is for people to read.
#[derive(Deserialize)]
struct BoatFile {
    tack_cost_s: f64,
    gybe_cost_s: f64,
    speeds: Vec<SpeedRow>,
}

#[derive(Deserialize)]
struct SpeedRow {
    wind_kn: f64,
    angles_deg: Vec<f64>,
    speeds_kn: Vec<f64>,
}

impl Boat {
    pub fn from_json(json: &str) -> Result<Self, BoatFileError> {
        let file: BoatFile = serde_json::from_str(json)?;
        let rows = file.speeds.into_iter().map(|row| {
            if row.angles_deg.len() != row.speeds_kn.len() {
                return Err(BoatFileError::RowLength(row.wind_kn));
            }
            Ok(WindRow {
                wind_kn: row.wind_kn,
                speeds: row.angles_deg.into_iter().zip(row.speeds_kn).collect(),
            })
        });
        Ok(Self {
            speeds: BoatSpeeds::new(rows.collect::<Result<_, _>>()?)?,
            tack_cost_s: file.tack_cost_s,
            gybe_cost_s: file.gybe_cost_s,
        })
    }
}
