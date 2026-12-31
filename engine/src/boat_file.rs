//! Reads a boat with its speed table from JSON.

use serde::Deserialize;
use thiserror::Error;

use crate::boat::{Boat, BoatSpeedError, BoatSpeeds, WaveDrag, WindRow};
use crate::sails::{SailRow, SailSet, SailTable};

#[derive(Debug, Error)]
pub enum BoatFileError {
    #[error("this is not a boat file: {0}")]
    Json(#[from] serde_json::Error),
    #[error("in the row for {0} kn of wind, the angles and speeds differ in number")]
    RowLength(f64),
    #[error("the periods of the wave drag have to rise and need one value each")]
    WaveDrag,
    #[error("each row needs one sail set from the list for every angle, and the file the cost of a change")]
    Sails,
    #[error(transparent)]
    Speeds(#[from] BoatSpeedError),
}

/// The parts of a boat file that routing needs. The rest is for people to read.
#[derive(Deserialize)]
struct BoatFile {
    tack_cost_s: f64,
    gybe_cost_s: f64,
    /// A file can leave out all that is about sails.
    sail_change_cost_s: Option<f64>,
    #[serde(default)]
    sail_sets: Vec<String>,
    speeds: Vec<SpeedRow>,
    wave_drag: Option<WaveDragRows>,
}

/// The extra time that waves of 1 meter from dead ahead cost, by their period.
#[derive(Deserialize)]
struct WaveDragRows {
    periods_s: Vec<f64>,
    extra_time_per_m2: Vec<f64>,
}

#[derive(Deserialize)]
struct SpeedRow {
    wind_kn: f64,
    angles_deg: Vec<f64>,
    speeds_kn: Vec<f64>,
    /// Numbers from the list of the file.
    #[serde(default)]
    sail_sets: Vec<SailSet>,
    /// Empty if there are sails for all angles.
    #[serde(default)]
    no_sails_deg: Vec<(f64, f64)>,
}

impl Boat {
    pub fn from_json(json: &str) -> Result<Self, BoatFileError> {
        let file: BoatFile = serde_json::from_str(json)?;
        let sails = file.sails()?;
        let rows = file.speeds.into_iter().map(|row| {
            if row.angles_deg.len() != row.speeds_kn.len() {
                return Err(BoatFileError::RowLength(row.wind_kn));
            }
            Ok(WindRow {
                wind_kn: row.wind_kn,
                speeds: row.angles_deg.into_iter().zip(row.speeds_kn).collect(),
                no_sails_deg: row.no_sails_deg,
            })
        });
        Ok(Self {
            speeds: BoatSpeeds::new(rows.collect::<Result<_, _>>()?)?,
            tack_cost_s: file.tack_cost_s,
            gybe_cost_s: file.gybe_cost_s,
            wave_drag: file.wave_drag.map(WaveDrag::try_from).transpose()?,
            sails,
            motoring: None,
        })
    }
}

impl BoatFile {
    fn sails(&self) -> Result<Option<SailTable>, BoatFileError> {
        if self.sail_sets.is_empty() {
            return Ok(None);
        }
        let row = |row: &SpeedRow| {
            let sets = row.angles_deg.iter().copied().zip(row.sail_sets.iter().copied()).collect();
            let has_all = row.sail_sets.len() == row.angles_deg.len();
            has_all.then_some(SailRow { wind_kn: row.wind_kn, sets })
        };
        let rows = self.speeds.iter().map(row).collect::<Option<Vec<_>>>();
        let table = self.sail_change_cost_s.zip(rows);
        let table = table.and_then(|(cost_s, rows)| SailTable::new(self.sail_sets.clone(), cost_s, rows));
        table.map(Some).ok_or(BoatFileError::Sails)
    }
}

impl TryFrom<WaveDragRows> for WaveDrag {
    type Error = BoatFileError;

    fn try_from(rows: WaveDragRows) -> Result<Self, BoatFileError> {
        let is_usable = rows.periods_s.len() == rows.extra_time_per_m2.len()
            && rows.periods_s.is_sorted_by(|a, b| a < b)
            && rows.extra_time_per_m2.iter().all(|extra| *extra >= 0.0);
        if !is_usable {
            return Err(BoatFileError::WaveDrag);
        }
        Ok(Self { by_period: rows.periods_s.into_iter().zip(rows.extra_time_per_m2).collect() })
    }
}
