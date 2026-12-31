//! A second way to find the fastest route, to check the main search against.
//!
//! It is a shortest path over a fixed grid of places. Each place counts twice, once
//! for each tack, and the places are visited in the order in which the boat can get
//! there. From each one the boat may sail a straight leg to many places around it.
//!
//! This only finds the best route if leaving a place earlier never means arriving
//! later. Along one leg that is true, even when the wind is rising: two boats on the
//! same line at the same place and time go equally fast, so the later one never gets
//! past. So waiting never helps either. The small exceptions are legs that are given up:
//! those where the boat stops, and those where the wind goes round to the other side, as
//! tacks and gybes are only made at the places of the grid. Someone who leaves later
//! may get through.
//!
//! The grid can only leave routes out, not invent faster ones. Its answers are a
//! little too slow, never too fast, apart from the error of the steps along a leg.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use weather_router_engine::conditions::wind_over_water;
use weather_router_engine::route::{Passage, Route, RoutePoint, Tack};
use weather_router_engine::sphere::{Position, distance_nm, normalize_lon_deg};

const HOUR_S: f64 = 3600.0;
const NM_PER_DEGREE: f64 = 60.0;
const TACKS: [Tack; 2] = [Tack::Port, Tack::Starboard];
/// Neighboring directions out of a place are never further apart than this. The best
/// wind angle mostly falls between two of them, which costs up to about 0.4 percent.
const WIDEST_GAP_DEG: f64 = 2.0;
/// How far the grid goes past the start and the finish on every side, compared with
/// the distance between them. Beating dead upwind on one tack needs about 0.6.
const MARGIN_SHARE: f64 = 0.65;
/// A leg on which the boat gets ahead more slowly than this is given up.
const SLOWEST_KN: f64 = 0.05;
/// Steps along a leg are halved until the pace changes by less than this share in one,
/// or until they are this short.
const STEADY_PACE: f64 = 0.1;
const SHORTEST_STEP_S: f64 = 20.0;
/// This close to dead downwind the sails can stay on either side.
const EITHER_TACK_DEG: f64 = 0.1;

/// The fastest route on a grid with about this many cells between start and finish.
pub fn fastest_route(passage: &Passage, cells: f64) -> Option<Route> {
    let grid = Grid::around(passage.start, passage.finish, cells);
    let neighbors = neighbors();
    let mut arrivals_s = vec![f64::INFINITY; grid.places() * TACKS.len()];
    let mut came_from = vec![None; arrivals_s.len()];
    let mut is_done = vec![false; arrivals_s.len()];
    let mut queue = BinaryHeap::new();
    for tack in 0..TACKS.len() {
        let node = grid.start * TACKS.len() + tack;
        arrivals_s[node] = 0.0;
        queue.push(Reverse((0, node)));
    }
    while let Some(Reverse((_, node))) = queue.pop() {
        if is_done[node] {
            continue;
        }
        is_done[node] = true;
        let (place, tack) = (node / TACKS.len(), TACKS[node % TACKS.len()]);
        if place == grid.finish {
            return Some(trace_back(passage, &grid, &arrivals_s, &came_from, node));
        }
        let from = grid.position(place);
        for next in neighbors.iter().filter_map(|&steps| grid.neighbor(place, steps)) {
            let nodes = next * TACKS.len()..(next + 1) * TACKS.len();
            let useful_until_s = arrivals_s[nodes].iter().copied().fold(0.0, f64::max);
            let leg = Leg { passage, from, to: grid.position(next), cell_nm: grid.cell_nm, useful_until_s };
            let leaves = Moment { elapsed_s: arrivals_s[node], tack };
            let Some(arrives) = leg.sail(leaves) else { continue };
            let next_node = next * TACKS.len() + usize::from(arrives.tack == TACKS[1]);
            if arrives.elapsed_s < arrivals_s[next_node] && !passage.barriers.is_crossed(leg.from, leg.to) {
                arrivals_s[next_node] = arrives.elapsed_s;
                came_from[next_node] = Some(node);
                // The bits of floats that are not negative sort like the floats.
                queue.push(Reverse((arrives.elapsed_s.to_bits(), next_node)));
            }
        }
    }
    None
}

fn trace_back(
    passage: &Passage,
    grid: &Grid,
    arrivals_s: &[f64],
    came_from: &[Option<usize>],
    last: usize,
) -> Route {
    let nodes = std::iter::successors(Some(last), |&node| came_from[node]);
    let mut points: Vec<RoutePoint> = nodes
        .map(|node| RoutePoint {
            position: grid.position(node / TACKS.len()),
            time_unix_s: passage.departure_unix_s + arrivals_s[node],
            tack: TACKS[node % TACKS.len()],
        })
        .collect();
    points.reverse();
    Route { points, corners: Vec::new() }
}

/// Rows of places going north and columns going east, evenly spread in degrees. The
/// start and the finish are both exactly on it.
struct Grid {
    southwest: Position,
    north_step_deg: f64,
    east_step_deg: f64,
    rows: usize,
    columns: usize,
    start: usize,
    finish: usize,
    cell_nm: f64,
}

impl Grid {
    fn around(start: Position, finish: Position, cells: f64) -> Self {
        let course_nm = distance_nm(start, finish);
        let cell_nm = course_nm / cells;
        let margin = (course_nm * MARGIN_SHARE / cell_nm).ceil() as usize;
        let middle_lat = f64::midpoint(start.lat_deg, finish.lat_deg).to_radians();
        let north = Axis::new(finish.lat_deg - start.lat_deg, cell_nm / NM_PER_DEGREE, margin);
        let east = Axis::new(
            normalize_lon_deg(finish.lon_deg - start.lon_deg),
            cell_nm / (NM_PER_DEGREE * middle_lat.cos()),
            margin,
        );
        Self {
            southwest: Position {
                lat_deg: start.lat_deg - north.start as f64 * north.step_deg,
                lon_deg: start.lon_deg - east.start as f64 * east.step_deg,
            },
            north_step_deg: north.step_deg,
            east_step_deg: east.step_deg,
            rows: north.count,
            columns: east.count,
            start: north.start * east.count + east.start,
            finish: north.finish * east.count + east.finish,
            cell_nm,
        }
    }

    fn places(&self) -> usize {
        self.rows * self.columns
    }

    fn position(&self, place: usize) -> Position {
        let (row, column) = (place / self.columns, place % self.columns);
        Position {
            lat_deg: self.southwest.lat_deg + row as f64 * self.north_step_deg,
            lon_deg: normalize_lon_deg(self.southwest.lon_deg + column as f64 * self.east_step_deg),
        }
    }

    fn neighbor(&self, place: usize, (north, east): (isize, isize)) -> Option<usize> {
        let row = (place / self.columns).checked_add_signed(north).filter(|&row| row < self.rows)?;
        let column =
            (place % self.columns).checked_add_signed(east).filter(|&column| column < self.columns)?;
        Some(row * self.columns + column)
    }
}

/// The rows or the columns of the grid.
struct Axis {
    step_deg: f64,
    start: usize,
    finish: usize,
    count: usize,
}

impl Axis {
    /// The step is stretched a little to make the finish fall on the grid.
    fn new(change_deg: f64, wanted_step_deg: f64, margin: usize) -> Self {
        let between = (change_deg.abs() / wanted_step_deg).round();
        assert!(between > 0.0 || change_deg == 0.0, "the grid is too coarse to have the finish on it");
        let step_deg = if between > 0.0 { change_deg.abs() / between } else { wanted_step_deg };
        let between = between as usize;
        let (start, finish) =
            if change_deg < 0.0 { (margin + between, margin) } else { (margin, margin + between) };
        Self { step_deg, start, finish, count: between + 2 * margin + 1 }
    }
}

/// Steps north and east to the places a leg can go to, all around.
///
/// Between two directions that are too far apart goes the sum of their steps. That
/// is the shortest step on the grid between them.
fn neighbors() -> Vec<(isize, isize)> {
    let mut steps = vec![(1, 0), (0, 1), (-1, 0), (0, -1), (1, 0)];
    let mut at = 0;
    while at + 1 < steps.len() {
        let ((north, east), (next_north, next_east)) = (steps[at], steps[at + 1]);
        let across = (north * next_east - east * next_north) as f64;
        let along = (north * next_north + east * next_east) as f64;
        if across.atan2(along).to_degrees() > WIDEST_GAP_DEG {
            steps.insert(at + 1, (north + next_north, east + next_east));
        } else {
            at += 1;
        }
    }
    steps.pop();
    steps
}

/// The time since departure, and the tack the boat is on.
#[derive(Clone, Copy)]
struct Moment {
    elapsed_s: f64,
    tack: Tack,
}

/// A line that is straight on a map of latitude and longitude.
struct Leg<'a> {
    passage: &'a Passage<'a>,
    from: Position,
    to: Position,
    cell_nm: f64,
    /// Both tacks have a way to get to the end of the leg by this time.
    useful_until_s: f64,
}

impl Leg<'_> {
    /// Sails in steps of at most one cell, each with the average of the pace at its two
    /// ends. Where the pace changes a lot the steps get shorter. Tacks or gybes only
    /// at the start. Gives up as soon as even the top speed would not make it in time.
    fn sail(&self, leaves: Moment) -> Option<Moment> {
        let boat = self.passage.boat;
        let top_kn =
            boat.speeds.fastest_kn() + self.passage.current.map_or(0.0, |field| field.strongest_kn());
        let leg_nm = distance_nm(self.from, self.to);
        let mut now = leaves;
        let mut sailed_nm = 0.0;
        let mut step_nm = self.cell_nm;
        let mut speed = self.speed(0.0, now.elapsed_s)?;
        if let Some(tack) = speed.tack.filter(|&tack| tack != now.tack) {
            now.elapsed_s += if speed.wind_angle_deg < 90.0 { boat.tack_cost_s } else { boat.gybe_cost_s };
            now.tack = tack;
        }
        while sailed_nm < leg_nm {
            let left_nm = leg_nm - sailed_nm;
            if now.elapsed_s + left_nm / top_kn * HOUR_S >= self.useful_until_s {
                return None;
            }
            if speed.tack.is_some_and(|tack| tack != now.tack) {
                return None;
            }
            // Try a longer step again after a short one.
            step_nm = (2.0 * step_nm).min(self.cell_nm).min(left_nm);
            let (next, step_s) = loop {
                let guess_s = step_nm / speed.ahead_kn * HOUR_S;
                let next = self.speed((sailed_nm + step_nm) / leg_nm, now.elapsed_s + guess_s)?;
                let pace_change = (speed.ahead_kn / next.ahead_kn - 1.0).abs();
                if pace_change < STEADY_PACE || guess_s < SHORTEST_STEP_S {
                    break (next, guess_s * (1.0 + speed.ahead_kn / next.ahead_kn) / 2.0);
                }
                step_nm /= 2.0;
            };
            now.elapsed_s += step_s;
            sailed_nm += step_nm;
            speed = next;
        }
        Some(now)
    }

    /// The speed along the leg after a share of it.
    fn speed(&self, share: f64, elapsed_s: f64) -> Option<Speed> {
        let north_deg = self.to.lat_deg - self.from.lat_deg;
        let east_deg = normalize_lon_deg(self.to.lon_deg - self.from.lon_deg);
        let position = Position {
            lat_deg: self.from.lat_deg + north_deg * share,
            lon_deg: normalize_lon_deg(self.from.lon_deg + east_deg * share),
        };
        let track_deg = (east_deg * position.lat_deg.to_radians().cos()).atan2(north_deg).to_degrees();
        speed_on_track(self.passage, position, elapsed_s, track_deg)
    }
}

#[derive(Clone, Copy)]
struct Speed {
    ahead_kn: f64,
    wind_angle_deg: f64,
    /// Nothing if the wind is right behind, where both tacks will do.
    tack: Option<Tack>,
}

/// How fast the boat gets along a track over the ground, or nothing if it can not follow it.
fn speed_on_track(passage: &Passage, position: Position, elapsed_s: f64, track_deg: f64) -> Option<Speed> {
    let time_unix_s = passage.departure_unix_s + elapsed_s;
    let wind = passage.wind.wind(position, time_unix_s)?;
    let current = passage.current.and_then(|field| field.current(position, time_unix_s)).unwrap_or_default();
    let wind = wind_over_water(wind, current);
    let speeds = passage.boat.speeds.in_wind(wind.speed_kn);
    let (sin, cos) = track_deg.to_radians().sin_cos();
    let current_ahead_kn = current.east_kn * sin + current.north_kn * cos;
    let current_right_kn = current.east_kn * cos - current.north_kn * sin;

    // The boat heads into the current just enough to stay on the track. How much
    // that is depends on its speed, and its speed on the heading, so go round
    // until both fit.
    const ROUNDS: usize = 30;
    const FITS_KN: f64 = 0.001;
    let mut heading_deg = track_deg;
    for _ in 0..ROUNDS {
        let from_right_deg = normalize_lon_deg(wind.from_deg - heading_deg);
        let boat_kn = speeds.speed_kn(from_right_deg.abs());
        let (sin, cos) = (heading_deg - track_deg).to_radians().sin_cos();
        let ahead_kn = boat_kn * cos + current_ahead_kn;
        if ahead_kn < SLOWEST_KN {
            return None;
        }
        if (boat_kn * sin + current_right_kn).abs() < FITS_KN {
            let is_right_behind = from_right_deg.abs() > 180.0 - EITHER_TACK_DEG;
            let tack = if from_right_deg > 0.0 { Tack::Starboard } else { Tack::Port };
            return Some(Speed {
                ahead_kn,
                wind_angle_deg: from_right_deg.abs(),
                tack: (!is_right_behind).then_some(tack),
            });
        }
        heading_deg = track_deg - (current_right_kn / boat_kn).clamp(-1.0, 1.0).asin().to_degrees();
    }
    None
}
