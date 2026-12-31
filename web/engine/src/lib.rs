//! The engine as the browser sees it. Files go in as bytes, requests and answers
//! are JSON. The TypeScript side of it is web/src/engine/engine.ts.

use js_sys::Uint8Array;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::boat::Boat;
use weather_router_engine::conditions::{Current, WindField};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::{BrokenLimit, Limit, Limits, UncheckedLimit};
use weather_router_engine::plan::{Plan, plan};
use weather_router_engine::route::{Passage, way_over_water};
use weather_router_engine::simulator::SailedPoint;
use weather_router_engine::sphere::Position;
use weather_router_engine::water_models::{BestCurrent, BestWaves};
use weather_router_engine::wind::Wind;
use weather_router_engine::wind_model::WindModel;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    start: Place,
    finish: Place,
    departure_unix_s: f64,
    limits: Limits,
}

#[derive(Deserialize)]
struct Ends {
    start: Place,
    finish: Place,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Place {
    lat_deg: f64,
    lon_deg: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    finish_unix_s: f64,
    /// When the search expected to finish. It has to agree with the time above.
    searched_finish_unix_s: f64,
    track: Vec<TrackPoint>,
    /// Empty if the route stays inside all limits.
    broken_limits: Vec<Broken>,
    /// Limits that could not be checked everywhere, because the forecast lacks a value.
    unchecked_limits: Vec<Unchecked>,
    /// Where the track still touches land or a closed area. Empty if all is well.
    touches: Vec<Place>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Broken {
    limit: Limit,
    #[serde(flatten)]
    place: Place,
    time_unix_s: f64,
    value: f64,
    allowed: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Unchecked {
    limit: Limit,
    #[serde(flatten)]
    place: Place,
    time_unix_s: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrackPoint {
    #[serde(flatten)]
    place: Place,
    time_unix_s: f64,
    heading_deg: f64,
    speed_kn: f64,
    wind_kn: f64,
    wind_from_deg: f64,
    gust_kn: Option<f64>,
    /// Nothing where the current is not known. The boat is then sailed without one.
    current: Option<FlowPoint>,
    waves: Option<WavePoint>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FlowPoint {
    speed_kn: f64,
    to_deg: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WavePoint {
    height_m: f64,
    period_s: f64,
    from_deg: f64,
}

/// The land of one passage. It comes first, because the way around it decides which
/// weather to load.
#[wasm_bindgen]
pub struct Coastline {
    land: Land,
}

#[wasm_bindgen]
impl Coastline {
    #[wasm_bindgen(constructor)]
    pub fn new(files: Vec<Uint8Array>) -> Result<Coastline, JsError> {
        let files: Vec<Vec<u8>> = files.iter().map(Uint8Array::to_vec).collect();
        Ok(Self { land: Land::from_files(files.iter().map(Vec::as_slice))? })
    }

    /// The corners of a short way over water, with both ends.
    pub fn way_over_water(&self, ends_json: &str) -> Result<String, JsError> {
        let ends: Ends = serde_json::from_str(ends_json)?;
        let way = way_over_water(
            Barriers { land: &self.land, closed: &[] },
            ends.start.into(),
            ends.finish.into(),
        )?;
        Ok(serde_json::to_string(&way.into_iter().map(Place::from).collect::<Vec<_>>())?)
    }
}

/// The area that the land was loaded for, in degrees.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Area {
    south_deg: f64,
    west_deg: f64,
    north_deg: f64,
    east_deg: f64,
}

impl Area {
    fn holds(&self, Position { lat_deg, lon_deg }: Position) -> bool {
        // An area all around the earth has the same edge twice.
        let width_deg = self.east_deg - self.west_deg;
        let width_deg = if width_deg == 360.0 { width_deg } else { width_deg.rem_euclid(360.0) };
        (self.south_deg..=self.north_deg).contains(&lat_deg)
            && (lon_deg - self.west_deg).rem_euclid(360.0) <= width_deg
    }
}

/// Wind files can reach far past the loaded land, where every coast would look like open
/// water. So the wind ends where the land ends, and the search with it.
struct WindNearLoadedLand {
    wind: BestWind,
    area: Area,
}

impl WindField for WindNearLoadedLand {
    fn wind(&self, position: Position, time_unix_s: f64) -> Option<Wind> {
        self.area.holds(position).then(|| self.wind.wind(position, time_unix_s))?
    }

    fn end_unix_s(&self) -> f64 {
        self.wind.end_unix_s()
    }
}

/// The weather, land and boat of one passage, ready to be routed.
#[wasm_bindgen]
pub struct Engine {
    wind: WindNearLoadedLand,
    current: BestCurrent,
    waves: BestWaves,
    land: Land,
    /// Shallow water and areas the crew wants to avoid.
    closed: Vec<Land>,
    boat: Boat,
}

#[wasm_bindgen]
impl Engine {
    /// Files of one kind go from the best model to the last resort. Without current or
    /// wave files the boat is sailed without them.
    #[wasm_bindgen(constructor)]
    pub fn new(
        coastline: Coastline,
        area_json: &str,
        wind_files: Vec<Uint8Array>,
        current_files: Vec<Uint8Array>,
        wave_files: Vec<Uint8Array>,
        boat_json: &str,
    ) -> Result<Engine, JsError> {
        let models = wind_files.iter().map(|file| WindModel::from_bytes(&file.to_vec()));
        let bytes = |files: Vec<Uint8Array>| files.iter().map(Uint8Array::to_vec).collect::<Vec<_>>();
        let (current_files, wave_files) = (bytes(current_files), bytes(wave_files));
        Ok(Self {
            wind: WindNearLoadedLand {
                wind: BestWind::new(models.collect::<Result<_, _>>()?),
                area: serde_json::from_str(area_json)?,
            },
            current: BestCurrent::from_files(current_files.iter().map(Vec::as_slice))?,
            waves: BestWaves::from_files(wave_files.iter().map(Vec::as_slice))?,
            land: coastline.land,
            closed: Vec::new(),
            boat: Boat::from_json(boat_json)?,
        })
    }

    /// Closes areas to the boat, in place of the ones closed before. Every area is a list of
    /// corners.
    pub fn close_areas(&mut self, areas_json: &str) -> Result<(), JsError> {
        let areas: Vec<Vec<Place>> = serde_json::from_str(areas_json)?;
        let area = |corners: Vec<Place>| Land::new(vec![corners.into_iter().map(Into::into).collect()]);
        self.closed = areas.into_iter().map(area).collect();
        Ok(())
    }

    pub fn find_route(&self, request_json: &str) -> Result<String, JsError> {
        let request: Request = serde_json::from_str(request_json)?;
        let closed: Vec<&Land> = self.closed.iter().collect();
        let passage = Passage {
            start: request.start.into(),
            finish: request.finish.into(),
            departure_unix_s: request.departure_unix_s,
            boat: &self.boat,
            wind: &self.wind,
            current: Some(&self.current),
            waves: Some(&self.waves),
            barriers: Barriers { land: &self.land, closed: &closed },
            limits: &request.limits,
        };
        let Plan { route, sailed, touches } = plan(&passage)?;
        let answer = Answer {
            finish_unix_s: sailed.finish_unix_s,
            searched_finish_unix_s: request.departure_unix_s + route.duration_s(),
            broken_limits: sailed.broken_limits(&request.limits).into_iter().map(Broken::from).collect(),
            unchecked_limits: sailed
                .unchecked_limits(&request.limits)
                .into_iter()
                .map(Unchecked::from)
                .collect(),
            touches: touches.into_iter().map(Place::from).collect(),
            track: sailed.points.iter().map(TrackPoint::from).collect(),
        };
        Ok(serde_json::to_string(&answer)?)
    }
}

/// The direction of an arrow, from 0 to 360.
fn bearing_deg(east: f64, north: f64) -> f64 {
    east.atan2(north).to_degrees().rem_euclid(360.0)
}

impl From<BrokenLimit> for Broken {
    fn from(BrokenLimit { limit, position, time_unix_s, value, allowed }: BrokenLimit) -> Self {
        Self { limit, place: position.into(), time_unix_s, value, allowed }
    }
}

impl From<UncheckedLimit> for Unchecked {
    fn from(UncheckedLimit { limit, position, time_unix_s }: UncheckedLimit) -> Self {
        Self { limit, place: position.into(), time_unix_s }
    }
}

impl From<Position> for Place {
    fn from(Position { lat_deg, lon_deg }: Position) -> Self {
        Self { lat_deg, lon_deg }
    }
}

impl From<Place> for Position {
    fn from(Place { lat_deg, lon_deg }: Place) -> Self {
        Self { lat_deg, lon_deg }
    }
}

impl From<&SailedPoint> for TrackPoint {
    fn from(point: &SailedPoint) -> Self {
        Self {
            place: point.position.into(),
            time_unix_s: point.time_unix_s,
            heading_deg: point.heading_deg,
            speed_kn: point.speed_kn,
            wind_kn: point.wind.speed_kn,
            wind_from_deg: point.wind.from_deg,
            gust_kn: point.wind.gust_kn,
            current: point.current.map(|Current { east_kn, north_kn }| FlowPoint {
                speed_kn: east_kn.hypot(north_kn),
                to_deg: bearing_deg(east_kn, north_kn),
            }),
            waves: point.waves.map(|waves| WavePoint {
                height_m: waves.height_m,
                period_s: waves.period_s,
                from_deg: bearing_deg(-waves.to_east, -waves.to_north),
            }),
        }
    }
}
