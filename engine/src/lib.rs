//! Finds the fastest sailing route through forecast wind.
//!
//! The library does no input or output of its own. The browser and the
//! command line program hand it bytes and get answers back.

pub mod best_wind;
pub mod boat;
pub mod boat_file;
mod cells;
pub mod conditions;
pub mod current_model;
pub mod grid;
mod interpolation;
pub mod land;
pub mod land_file;
mod motion;
pub mod route;
mod search;
pub mod simulator;
pub mod sphere;
mod water_path;
pub mod wind;
pub mod wind_file;
pub mod wind_model;
