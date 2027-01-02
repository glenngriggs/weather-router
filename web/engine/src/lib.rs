//! The engine as the browser sees it. Files go in as bytes, requests and answers
//! are JSON. The TypeScript side of it is web/src/engine/engine.ts.

use std::io::{self, Read};

use js_sys::Uint8Array;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use weather_router_engine::band::Band;
use weather_router_engine::best_wind::BestWind;
use weather_router_engine::boat::{Boat, Motoring};
use weather_router_engine::conditions::{Current, ScaledWind, WindField};
use weather_router_engine::course::{Mark, Side, plan_course};
use weather_router_engine::land::{Barriers, Land};
use weather_router_engine::limits::{BrokenLimit, Limit, Limits, UncheckedLimit};
use weather_router_engine::nearest_water::{nearest_water, nearest_water_that_leads_far};
use weather_router_engine::plan::Plan;
use weather_router_engine::reach::{ReachedCell, reach_area};
use weather_router_engine::route::{Effort, Passage, way_over_water};
use weather_router_engine::simulator::{SailedPoint, WithoutSails};
use weather_router_engine::sphere::{Position, normalize_direction_deg};
use weather_router_engine::summary::Summary;
use weather_router_engine::water_models::{BestCurrent, BestWaves};
use weather_router_engine::wind::Wind;
use weather_router_engine::wind_model::WindModel;

/// A file in the memory of the browser. It is copied piece by piece while it is unpacked, because
/// the engine never gives memory back once it had it.
struct BrowserFile {
    bytes: Uint8Array,
    read: u32,
}

impl From<Uint8Array> for BrowserFile {
    fn from(bytes: Uint8Array) -> Self {
        Self { bytes, read: 0 }
    }
}

impl Read for BrowserFile {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let left = self.bytes.length() - self.read;
        let length = left.min(u32::try_from(buffer.len()).unwrap_or(u32::MAX));
        let part = self.bytes.subarray(self.read, self.read + length);
        part.copy_to(&mut buffer[..length as usize]);
        self.read += length;
        Ok(length as usize)
    }
}

/// What a route and an area have in common.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Trip {
    start: Place,
    finish: Place,
    departure_unix_s: f64,
    limits: Limits,
    /// How fast this crew sails, compared with the table of the boat.
    #[serde(default = "as_it_is")]
    performance_factor: f64,
    /// All wind of the forecast is taken this many times as strong. Gusts and limits follow.
    #[serde(default = "as_it_is")]
    wind_factor: f64,
    motoring: Option<Motoring>,
}

fn as_it_is() -> f64 {
    1.0
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RouteRequest {
    #[serde(flatten)]
    trip: Trip,
    #[serde(default)]
    marks: Vec<MarkPlace>,
    band: Option<BandRequest>,
    #[serde(default)]
    is_quick: bool,
}

#[derive(Deserialize)]
struct MarkPlace {
    #[serde(flatten)]
    place: Place,
    side: Option<Side>,
}

/// The route stays within this distance of a track.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BandRequest {
    track: Vec<Place>,
    distance_nm: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AreaRequest {
    #[serde(flatten)]
    trip: Trip,
    latest_finish_unix_s: f64,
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
struct Answer<'a> {
    finish_unix_s: f64,
    /// When the search expected to finish. It has to agree with the time above.
    searched_finish_unix_s: f64,
    track: Vec<TrackPoint<'a>>,
    /// Empty if the route stays inside all limits.
    broken_limits: Vec<Broken>,
    /// Limits that could not be checked everywhere, because the forecast lacks a value.
    unchecked_limits: Vec<Unchecked>,
    /// Where the track still touches land or a closed area. Empty if all is well.
    touches: Vec<Place>,
    /// For each mark, the number of the track point at which the boat has passed it.
    mark_points: Vec<usize>,
    /// The marks that the boat leaves on the wrong side, counted from 0. Empty if all is well.
    wrong_side_marks: Vec<usize>,
    /// Nothing if the boat has sails for all headings on the route.
    without_sails: Option<NoSails>,
    summary: Summary,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AreaAnswer {
    latest_finish_unix_s: f64,
    cell_nm: f64,
    cells: Vec<CellAnswer>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CellAnswer {
    #[serde(flatten)]
    middle: Place,
    earliest_arrival_unix_s: f64,
    spare_s: f64,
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
    /// When the boat first goes past the limit. The place and time above are those of the worst.
    first_time_unix_s: f64,
}

/// Where the wind is strongest on a heading for which the boat has no sails.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NoSails {
    #[serde(flatten)]
    place: Place,
    time_unix_s: f64,
    wind_kn: f64,
    /// When the boat first is on such a heading.
    first_time_unix_s: f64,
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
struct TrackPoint<'a> {
    #[serde(flatten)]
    place: Place,
    time_unix_s: f64,
    heading_deg: f64,
    speed_kn: f64,
    /// The engine runs from here to the next point.
    is_motoring: bool,
    /// The sails that are up, or that were before the engine started. Nothing if the boat has no
    /// list of them.
    sails: Option<&'a str>,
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
        Ok(Self { land: Land::from_files(files.into_iter().map(BrowserFile::from))? })
    }

    /// The place itself, or the nearest open water if a boat cannot sail from it. `null` if there is
    /// none within 4 miles.
    pub fn nearest_water(&self, place_json: &str) -> Result<String, JsError> {
        let place: Place = serde_json::from_str(place_json)?;
        Ok(serde_json::to_string(&nearest_water(&self.land, place.into()).map(Place::from))?)
    }

    /// The same, but only for water that leads 10 miles away, so the land has to reach that far too. To
    /// ask for if there is no way over water between the two ends of a passage.
    pub fn nearest_water_that_leads_far(&self, place_json: &str) -> Result<String, JsError> {
        let place: Place = serde_json::from_str(place_json)?;
        let water = nearest_water_that_leads_far(&self.land, place.into());
        Ok(serde_json::to_string(&water.map(Place::from))?)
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
        Ok(Self {
            wind: WindNearLoadedLand { wind: read_wind(wind_files)?, area: serde_json::from_str(area_json)? },
            current: BestCurrent::from_files(current_files.into_iter().map(BrowserFile::from))?,
            waves: BestWaves::from_files(wave_files.into_iter().map(BrowserFile::from))?,
            land: coastline.land,
            closed: Vec::new(),
            boat: Boat::from_json(boat_json)?,
        })
    }

    /// Takes other wind files in place of the ones before and keeps everything else, as for the
    /// next member of an ensemble.
    pub fn replace_wind(&mut self, wind_files: Vec<Uint8Array>) -> Result<(), JsError> {
        // The old wind goes first, because both together may not fit in memory.
        self.wind.wind = BestWind::new(Vec::new());
        self.wind.wind = read_wind(wind_files)?;
        Ok(())
    }

    /// Closes areas to the boat, in place of the ones closed before. Every area is a list of
    /// corners.
    pub fn close_areas(&mut self, areas_json: &str) -> Result<(), JsError> {
        let areas: Vec<Vec<Place>> = serde_json::from_str(areas_json)?;
        let area = |corners: Vec<Place>| Land::new(vec![corners.into_iter().map(Into::into).collect()]);
        self.closed = areas.into_iter().map(area).collect();
        Ok(())
    }

    /// The fastest route past all marks, as JSON.
    pub fn find_route(&self, request_json: &str) -> Result<String, JsError> {
        let RouteRequest { trip, marks, band, is_quick } = serde_json::from_str(request_json)?;
        let band = band.map(BandRequest::into_band).transpose()?;
        let marks = marks.into_iter().map(|MarkPlace { place, side }| Mark { position: place.into(), side });
        let effort = if is_quick { Effort::Quick } else { Effort::Full };
        let plan = self.with_passage(&trip, |passage| {
            plan_course(&Passage { band: band.as_ref(), ..*passage }, &marks.collect::<Vec<_>>(), effort)
        })??;
        let Plan { route, sailed, touches, marks: mark_points, wrong_side } = plan;
        let answer = Answer {
            finish_unix_s: sailed.finish_unix_s,
            searched_finish_unix_s: trip.departure_unix_s + route.duration_s(),
            broken_limits: sailed.broken_limits(&trip.limits).into_iter().map(Broken::from).collect(),
            unchecked_limits: sailed
                .unchecked_limits(&trip.limits)
                .into_iter()
                .map(Unchecked::from)
                .collect(),
            touches: touches.into_iter().map(Place::from).collect(),
            mark_points,
            wrong_side_marks: wrong_side,
            without_sails: sailed.without_sails().map(NoSails::from),
            summary: sailed.summary(),
            track: sailed.points.iter().map(|point| TrackPoint::new(point, &self.boat)).collect(),
        };
        Ok(serde_json::to_string(&answer)?)
    }

    /// Where the boat can be and still finish in time, as JSON.
    pub fn reach_area(&self, request_json: &str) -> Result<String, JsError> {
        let AreaRequest { trip, latest_finish_unix_s } = serde_json::from_str(request_json)?;
        let area = self.with_passage(&trip, |passage| reach_area(passage, latest_finish_unix_s))??;
        let answer = AreaAnswer {
            latest_finish_unix_s: area.latest_finish_unix_s,
            cell_nm: area.cell_nm,
            cells: area.cells.into_iter().map(CellAnswer::from).collect(),
        };
        Ok(serde_json::to_string(&answer)?)
    }
}

impl Engine {
    /// Puts a request together with the weather, the land and the boat.
    fn with_passage<T>(&self, trip: &Trip, work: impl FnOnce(&Passage) -> T) -> Result<T, JsError> {
        check_positive("wind factor", trip.wind_factor)?;
        if let Some(Motoring { below_kn, speed_kn }) = trip.motoring {
            check_positive("boat speed that starts the engine", below_kn)?;
            if !(speed_kn.is_finite() && speed_kn >= below_kn) {
                return Err(JsError::new(
                    "The boat has to motor at least as fast as the speed that starts the engine.",
                ));
            }
        }
        let mut boat = self.boat.clone();
        boat.speeds = boat.speeds.times(trip.performance_factor)?;
        boat.motoring = trip.motoring;
        let closed: Vec<&Land> = self.closed.iter().collect();
        Ok(work(&Passage {
            start: trip.start.into(),
            finish: trip.finish.into(),
            departure_unix_s: trip.departure_unix_s,
            boat: &boat,
            wind: &ScaledWind { wind: &self.wind, factor: trip.wind_factor },
            current: Some(&self.current),
            waves: Some(&self.waves),
            barriers: Barriers { land: &self.land, closed: &closed },
            limits: &trip.limits,
            tack: None,
            sails: None,
            band: None,
        }))
    }
}

impl BandRequest {
    fn into_band(self) -> Result<Band, JsError> {
        let track: Vec<Position> = self.track.into_iter().map(Position::from).collect();
        Ok(Band::around(&track, self.distance_nm)?)
    }
}

fn check_positive(name: &str, value: f64) -> Result<(), JsError> {
    if value.is_finite() && value > 0.0 {
        Ok(())
    } else {
        Err(JsError::new(&format!("The {name} has to be a number above zero.")))
    }
}

fn read_wind(files: Vec<Uint8Array>) -> Result<BestWind, JsError> {
    let models = files.into_iter().map(|file| WindModel::read(BrowserFile::from(file)));
    Ok(BestWind::new(models.collect::<Result<_, _>>()?))
}

/// The direction of an arrow, from 0 to 360.
fn bearing_deg(east: f64, north: f64) -> f64 {
    east.atan2(north).to_degrees().rem_euclid(360.0)
}

impl From<BrokenLimit> for Broken {
    fn from(broken: BrokenLimit) -> Self {
        let BrokenLimit { limit, position, time_unix_s, value, allowed, first_time_unix_s } = broken;
        Self { limit, place: position.into(), time_unix_s, value, allowed, first_time_unix_s }
    }
}

impl From<WithoutSails> for NoSails {
    fn from(WithoutSails { position, time_unix_s, wind_kn, first_time_unix_s }: WithoutSails) -> Self {
        Self { place: position.into(), time_unix_s, wind_kn, first_time_unix_s }
    }
}

impl From<UncheckedLimit> for Unchecked {
    fn from(UncheckedLimit { limit, position, time_unix_s }: UncheckedLimit) -> Self {
        Self { limit, place: position.into(), time_unix_s }
    }
}

impl From<ReachedCell> for CellAnswer {
    fn from(ReachedCell { middle, earliest_arrival_unix_s, spare_s }: ReachedCell) -> Self {
        Self { middle: middle.into(), earliest_arrival_unix_s, spare_s }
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

impl<'a> TrackPoint<'a> {
    fn new(point: &SailedPoint, boat: &'a Boat) -> Self {
        let names = boat.sails.as_ref().map_or(&[][..], |table| &table.names);
        Self {
            place: point.position.into(),
            time_unix_s: point.time_unix_s,
            heading_deg: normalize_direction_deg(point.heading_deg),
            speed_kn: point.speed_kn,
            is_motoring: point.is_motoring,
            sails: point.sails.and_then(|set| names.get(usize::from(set))).map(String::as_str),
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
