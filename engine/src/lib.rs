//! Finds the fastest sailing route through forecast wind.
//!
//! The library does no input or output of its own. The browser and the
//! command line program hand it bytes and get answers back.

pub mod best_wind;
pub mod boat;
pub mod boat_file;
mod cells;
pub mod conditions;
pub mod grid;
mod interpolation;
pub mod land;
pub mod land_file;
pub mod limits;
mod motion;
pub mod plan;
pub mod route;
mod search;
pub mod simulator;
pub mod sphere;
pub mod water_models;
mod water_path;
pub mod wind;
pub mod wind_file;
pub mod wind_model;
