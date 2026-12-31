//! One pass of the search: spreads out from one end of the passage step by step.
//!
//! All points of one round have the same time, so their outline is an isochrone.
//! The same code also runs backward in time from the finish. That gives the latest
//! moment at which the boat can leave each place and still arrive by a deadline.

use rustc_hash::FxHashMap;

use crate::cells::{Area, Cell, Cells, Miles};
use crate::conditions::Current;
use crate::motion::{Angle, Conditions, Course, Motion};
use crate::route::{Passage, Route, RoutePoint, Tack};
use crate::sphere::{FlatSea, Position, distance_nm};

const HOUR_S: f64 = 3600.0;
const ANGLE_STEP_DEG: f64 = 3.0;
/// A step of level n takes 2 to the power of n units of time.
const LONGEST_LEVEL: usize = 5;
/// Near an end of the passage, or a corner of the path over water, a step covers at
/// most this share of the way to it.
const STEP_SHARE_OF_DISTANCE: f64 = 0.25;
/// In a calm the time to the goal would be endless, and so could not be compared.
const SLOWEST_KN: f64 = 0.1;
/// Along the best line many points are equally good. Without this they would keep
/// replacing each other over rounding errors.
const ROUNDING_S: f64 = 0.1;
/// A first guess that is worse by this share of a step is dropped at once.
const CLEARLY_WORSE_SHARE: f64 = 0.02;
const BEAM_DEG: f64 = 90.0;
/// How close together the limits are checked along a step. The finest forecast we use has
/// 1.6 miles between its points, and is read in straight lines between them.
const LIMIT_CHECK_NM: f64 = 0.5;
const NO_PARENT: u32 = u32::MAX;

/// Step lengths in time, and the cell size that goes with them.
#[derive(Clone, Copy)]
pub struct Steps {
    unit_s: f64,
    /// How fast the boat usually goes on this passage.
    usual_kn: f64,
    /// Side of a cell, compared with one step at the usual speed.
    cell_share: f64,
    most_points: usize,
}

impl Steps {
    pub fn new(longest_s: f64, usual_kn: f64, cell_share: f64, most_points: usize) -> Self {
        Self { unit_s: longest_s / f64::from(units(LONGEST_LEVEL)), usual_kn, cell_share, most_points }
    }

    pub fn longest_s(self) -> f64 {
        self.unit_s * f64::from(units(LONGEST_LEVEL))
    }

    fn length_nm(self, level: usize) -> f64 {
        self.unit_s * f64::from(units(level)) / HOUR_S * self.usual_kn
    }

    fn cell_nm(self, level: usize) -> f64 {
        self.length_nm(level) * self.cell_share
    }

    /// The level of steps this far from the nearest end or corner.
    fn level_at(self, distance_nm: f64) -> usize {
        let fits = |level: &usize| self.length_nm(*level) <= STEP_SHARE_OF_DISTANCE * distance_nm;
        (1..=LONGEST_LEVEL).rev().find(fits).unwrap_or(0)
    }
}

fn units(level: usize) -> u32 {
    1 << level
}

struct Node {
    position: Position,
    round: u32,
    parent: u32,
    key: NodeKey,
}

/// Points are compared with others in the same place and on the same tack.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct NodeKey {
    place: Place,
    tack: Tack,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Place {
    /// A cell for steps of one level.
    Cell { level: u8, cell: Cell },
    /// A corner of the path over water. It is never thrown out by another point in its
    /// cell, which might be on the other side of the land.
    Corner(u32),
}

/// How many seconds longer it takes to the goal from one mile further east and north.
type Slope = [f64; 2];

/// The best point so far for one key.
struct Occupant {
    node: u32,
    /// How every later point in this cell is compared with this one.
    slope: Slope,
    score_s: f64,
}

struct Arrival {
    time_s: f64,
    parent: u32,
    tack: Tack,
}

/// The point a step starts from.
struct Departure<'a> {
    node: u32,
    sea: FlatSea,
    to_goal: Miles,
    round: u32,
    units: u32,
    tack: Tack,
    time_unix_s: f64,
    here: Conditions<'a>,
    slope: Slope,
}

/// Where a step ends.
struct Landing {
    position: Position,
    round: u32,
    key: NodeKey,
    slope: Slope,
    score_s: f64,
}

pub struct SearchEnd {
    pub route: Option<Route>,
    pub visited: Area,
    /// The search stopped because it had tried too many points.
    pub gave_up: bool,
    /// No point was left to go on from, and lack of time was not the reason.
    pub died_out: bool,
}

pub struct Search<'a> {
    passage: &'a Passage<'a>,
    steps: Steps,
    /// 1 when sailing forward in time, -1 when working back from the finish.
    direction: f64,
    origin: FlatSea,
    origin_unix_s: f64,
    goal: FlatSea,
    /// Corners of a path over water, without its ends.
    corners: &'a [Position],
    /// If given, the search stays inside this area.
    area: Option<&'a Area>,
    /// Cells for each level of steps.
    cells: [Cells; LONGEST_LEVEL + 1],
    /// The level of steps in each of the largest cells.
    levels: FxHashMap<Cell, u8>,
    angles: Vec<Angle>,
    nodes: Vec<Node>,
    rounds: Vec<Vec<u32>>,
    occupants: FxHashMap<NodeKey, Occupant>,
    visited: Area,
    time_limit_s: f64,
    /// At least one point could no longer reach the goal before the time limit.
    ran_out_of_time: bool,
    arrival: Option<Arrival>,
}

impl<'a> Search<'a> {
    pub fn forward(
        passage: &'a Passage<'a>,
        corners: &'a [Position],
        steps: Steps,
        area: Option<&'a Area>,
        latest_finish_unix_s: f64,
    ) -> Self {
        let origin_unix_s = passage.departure_unix_s;
        let time_limit_s = latest_finish_unix_s.min(passage.wind.end_unix_s()) - origin_unix_s;
        Self::new(passage, corners, steps, area, time_limit_s, origin_unix_s, 1.0)
    }

    /// Works back from the finish through the places the forward search has reached.
    pub fn backward(
        passage: &'a Passage<'a>,
        corners: &'a [Position],
        steps: Steps,
        area: &'a Area,
        latest_finish_unix_s: f64,
    ) -> Self {
        let origin_unix_s = latest_finish_unix_s.min(passage.wind.end_unix_s());
        let time_limit_s = origin_unix_s - passage.departure_unix_s;
        Self::new(passage, corners, steps, Some(area), time_limit_s, origin_unix_s, -1.0)
    }

    fn new(
        passage: &'a Passage<'a>,
        corners: &'a [Position],
        steps: Steps,
        area: Option<&'a Area>,
        time_limit_s: f64,
        origin_unix_s: f64,
        direction: f64,
    ) -> Self {
        let (start, finish) = (FlatSea::around(passage.start), FlatSea::around(passage.finish));
        let (origin, goal) = if direction > 0.0 { (start, finish) } else { (finish, start) };
        let cells: [Cells; LONGEST_LEVEL + 1] =
            std::array::from_fn(|level| Cells::new(steps.cell_nm(level), passage.start.lon_deg));
        let visited = Area::new(cells[LONGEST_LEVEL].clone());
        let angle_count = (180.0 / ANGLE_STEP_DEG) as u32;
        Self {
            passage,
            steps,
            direction,
            origin,
            origin_unix_s,
            goal,
            corners,
            area,
            cells,
            levels: FxHashMap::default(),
            angles: (0..=angle_count).map(|step| Angle::new(f64::from(step) * ANGLE_STEP_DEG)).collect(),
            nodes: Vec::new(),
            rounds: Vec::new(),
            occupants: FxHashMap::default(),
            visited,
            time_limit_s,
            ran_out_of_time: false,
            arrival: None,
        }
    }

    pub fn run(mut self) -> SearchEnd {
        // The first tack costs nothing, so the search starts on both.
        for tack in [Tack::Port, Tack::Starboard] {
            let (level, cell, _) = self.locate(self.origin.middle);
            let key = NodeKey { place: Place::Cell { level, cell }, tack };
            self.nodes.push(Node { position: self.origin.middle, round: 0, parent: NO_PARENT, key });
        }
        self.rounds.push(vec![0, 1]);
        self.visited.add(self.origin.middle, 0.0);
        let mut round = 0;
        while round < self.rounds.len() && self.elapsed_s(round as u32) < self.time_limit_s {
            for node in std::mem::take(&mut self.rounds[round]) {
                self.expand(node);
            }
            if self.nodes.len() > self.steps.most_points {
                return SearchEnd {
                    route: self.route(),
                    visited: self.visited,
                    gave_up: true,
                    died_out: false,
                };
            }
            round += 1;
        }
        let died_out = !self.ran_out_of_time;
        SearchEnd { route: self.route(), visited: self.visited, gave_up: false, died_out }
    }

    /// The level of steps at a place, its cell, and where it is from the middle of the cell.
    fn locate(&mut self, position: Position) -> (u8, Cell, Miles) {
        let (largest, _) = self.cells[LONGEST_LEVEL].locate(position);
        let level = *self.levels.entry(largest).or_insert_with(|| {
            let middle = self.cells[LONGEST_LEVEL].middle_of(largest);
            let ends = [self.origin.middle, self.goal.middle];
            let places = ends.iter().chain(self.corners);
            let nearest_nm = places.map(|&place| distance_nm(middle, place)).fold(f64::INFINITY, f64::min);
            self.steps.level_at(nearest_nm) as u8
        });
        let (cell, from_middle) = self.cells[usize::from(level)].locate(position);
        (level, cell, from_middle)
    }

    fn elapsed_s(&self, round: u32) -> f64 {
        f64::from(round) * self.steps.unit_s
    }

    /// Tries every useful course from one point.
    fn expand(&mut self, node: u32) {
        let Node { position, round, parent, key } = self.nodes[node as usize];
        let is_replaced = self.occupants.get(&key).is_some_and(|occupant| occupant.node != node);
        if is_replaced && parent != NO_PARENT {
            return;
        }
        let time_unix_s = self.origin_unix_s + self.direction * self.elapsed_s(round);
        let Some(here) = Conditions::at(self.passage, position, time_unix_s) else { return };
        let sea = FlatSea::around(position);
        let to_goal = sea.way_to(&self.goal);
        let (level, _, _) = self.locate(position);
        let from = Departure {
            node,
            sea,
            to_goal,
            round,
            units: units(usize::from(level)),
            tack: key.tack,
            time_unix_s,
            here,
            slope: self.guessed_slope(&here, to_goal),
        };
        if self.direction > 0.0 {
            self.try_to_arrive(&from);
        }
        self.head_for_corners(&from);
        if here.speeds.speed_kn(BEAM_DEG) < SLOWEST_KN {
            // All headings are the same in a calm. The boat drifts until the next look.
            self.step(&from, Course::WindAngle { tack: key.tack, angle: Angle::new(BEAM_DEG) });
            return;
        }

        let best_upwind = Angle::new(here.speeds.best_upwind_deg);
        let best_downwind = Angle::new(here.speeds.best_downwind_deg);
        self.step_on_both_tacks(&from, best_upwind);
        self.step_on_both_tacks(&from, best_downwind);
        for index in 0..self.angles.len() {
            let angle = self.angles[index];
            if angle.deg > best_upwind.deg {
                self.step_on_both_tacks(&from, angle);
            }
        }
        self.step(&from, Course::Track { bearing_deg: self.bearing_deg(to_goal) });
    }

    /// Gaps can be narrower than a step, so the search would often jump past them. The
    /// corners of the path over water lead it through.
    fn head_for_corners(&mut self, from: &Departure) {
        let corners = self.corners;
        let longest_s = self.steps.longest_s();
        for (number, &corner) in corners.iter().enumerate() {
            let way = from.sea.way_to(&FlatSea::around(corner));
            let Some((leg_s, tack)) = self.straight_leg(from, way, longest_s) else { continue };
            // Rounds have fixed times, so the boat waits at the corner for the next one.
            let round = from.round + (leg_s / self.steps.unit_s).ceil().max(1.0) as u32;
            let score_s = self.elapsed_s(round);
            let key = NodeKey { place: Place::Corner(number as u32), tack };
            let is_first =
                self.occupants.get(&key).is_none_or(|occupant| score_s < occupant.score_s - ROUNDING_S);
            if is_first && self.is_in_time(corner, score_s) {
                self.add(from, Landing { position: corner, round, key, slope: from.slope, score_s });
            }
        }
    }

    /// The direction the boat sails to use this way. Backward in time the boat comes
    /// from the goal, so it sails away from it.
    fn bearing_deg(&self, [east_nm, north_nm]: Miles) -> f64 {
        (self.direction * east_nm).atan2(self.direction * north_nm).to_degrees()
    }

    fn step_on_both_tacks(&mut self, from: &Departure, angle: Angle) {
        for tack in [Tack::Port, Tack::Starboard] {
            self.step(from, Course::WindAngle { tack, angle });
        }
    }

    fn step(&mut self, from: &Departure, course: Course) {
        if let Some(landing) = self.sail(from, course) {
            self.add(from, landing);
        }
    }

    fn add(&mut self, from: &Departure, landing: Landing) {
        let Landing { position, round, key, slope, score_s } = landing;
        if self.is_blocked(from, position, self.elapsed_s(round) - self.elapsed_s(from.round)) {
            return;
        }
        let node = self.nodes.len() as u32;
        self.nodes.push(Node { position, round, parent: from.node, key });
        self.occupants.insert(key, Occupant { node, slope, score_s });
        self.visited.add(position, self.elapsed_s(round));
        let round = round as usize;
        if self.rounds.len() <= round {
            self.rounds.resize_with(round + 1, Vec::new);
        }
        self.rounds[round].push(node);
    }

    /// Whether land, a closed area or a limit is in the way anywhere along a straight leg.
    fn is_blocked(&self, from: &Departure, to: Position, leg_s: f64) -> bool {
        if self.passage.barriers.is_crossed(from.sea.middle, to) {
            return true;
        }
        if !self.passage.limits.are_set() {
            return false;
        }
        let way = from.sea.way_to(&FlatSea::around(to));
        let hours = self.direction * leg_s / HOUR_S;
        let (east_kn, north_kn) = (way[0] / hours, way[1] / hours);
        let checks = (length_nm(way) / LIMIT_CHECK_NM).ceil().max(1.0) as u32;
        (1..=checks).any(|check| {
            let share = f64::from(check) / f64::from(checks);
            let place = from.sea.offset(way[0] * share, way[1] * share);
            let time_unix_s = from.time_unix_s + self.direction * leg_s * share;
            Conditions::at(self.passage, place, time_unix_s).is_none_or(|there| {
                // In a current the bow does not point the way the boat goes.
                let (east_kn, north_kn) =
                    (east_kn - there.current.east_kn, north_kn - there.current.north_kn);
                !there.may_head(east_kn.atan2(north_kn).to_degrees())
            })
        })
    }

    /// Sails one step with the conditions halfway. The first guess uses the conditions
    /// at the start. If that is clearly no use, the step ends there, which saves most
    /// of the work.
    fn sail(&mut self, from: &Departure, course: Course) -> Option<Landing> {
        let step_s = self.elapsed_s(from.units);
        let first = from.here.motion(course)?;
        self.landing(from, first, CLEARLY_WORSE_SHARE * step_s)?;
        let there = self.conditions_after(from, first, step_s / 2.0)?;
        self.landing(from, there.motion(course)?, 0.0)
    }

    fn conditions_after(&self, from: &Departure, motion: Motion, time_s: f64) -> Option<Conditions<'a>> {
        let [east_nm, north_nm] = motion.miles_in(self.direction * time_s);
        let position = from.sea.offset(east_nm, north_nm);
        Conditions::at(self.passage, position, from.time_unix_s + self.direction * time_s)
    }

    /// Where a step ends, if that point is worth keeping. Its score may be worse than
    /// the best one in its cell by the spare time.
    fn landing(&mut self, from: &Departure, motion: Motion, spare_s: f64) -> Option<Landing> {
        // A turn can take longer than a short step, so it makes the step longer.
        let turning_s = self.turning_s(from.tack, motion);
        let units = from.units + (turning_s / self.steps.unit_s).ceil() as u32;
        let [east_nm, north_nm] = motion.miles_in(self.direction * (self.elapsed_s(units) - turning_s));
        let round = from.round + units;
        let elapsed_s = self.elapsed_s(round);
        let to_goal_nm = length_nm([from.to_goal[0] - east_nm, from.to_goal[1] - north_nm]);
        if elapsed_s + self.least_time_s(to_goal_nm) > self.time_limit_s {
            self.ran_out_of_time = true;
            return None;
        }
        let position = from.sea.offset(east_nm, north_nm);
        if !self.is_in_time(position, elapsed_s) {
            return None;
        }
        let (level, cell, from_middle) = self.locate(position);
        let key = NodeKey { place: Place::Cell { level, cell }, tack: motion.tack };
        let occupant = self.occupants.get(&key);
        // The wind changes with time, so both points are judged by the same slope.
        let slope = occupant.map_or(from.slope, |occupant| occupant.slope);
        let score_s = elapsed_s + slope[0] * from_middle[0] + slope[1] * from_middle[1];
        // A boat in very light wind may stay in its own cell for a while.
        let is_worse = occupant.is_some_and(|occupant| {
            occupant.node != from.node && occupant.score_s <= score_s + ROUNDING_S - spare_s
        });
        (!is_worse).then_some(Landing { position, round, key, slope, score_s })
    }

    /// Whether the last search was at this place, and early enough to use it now.
    fn is_in_time(&self, position: Position, elapsed_s: f64) -> bool {
        let Some(area) = self.area else { return true };
        let left_s = self.time_limit_s - elapsed_s + self.steps.longest_s();
        area.reached_after_s(position).is_some_and(|after_s| after_s <= left_s)
    }

    fn turning_s(&self, tack: Tack, motion: Motion) -> f64 {
        if motion.tack == tack {
            0.0
        } else if motion.angle_deg < 90.0 {
            self.passage.boat.tack_cost_s
        } else {
            self.passage.boat.gybe_cost_s
        }
    }

    fn least_time_s(&self, distance_nm: f64) -> f64 {
        distance_nm / self.passage.fastest_over_ground_kn() * HOUR_S
    }

    /// How the time to the goal changes with the position if the wind stays as it is
    /// here. Only used to choose between two points in the same small cell.
    fn guessed_slope(&self, here: &Conditions, to_goal: Miles) -> Slope {
        const TRIAL_NM: f64 = 0.1;
        let time_from = |east_nm: f64, north_nm: f64| {
            self.guessed_time_s(here, [to_goal[0] - east_nm, to_goal[1] - north_nm])
        };
        [
            (time_from(TRIAL_NM, 0.0) - time_from(-TRIAL_NM, 0.0)) / (2.0 * TRIAL_NM),
            (time_from(0.0, TRIAL_NM) - time_from(0.0, -TRIAL_NM)) / (2.0 * TRIAL_NM),
        ]
    }

    fn guessed_time_s(&self, here: &Conditions, to_goal: Miles) -> f64 {
        const ROUNDS: usize = 5;
        const TRIAL_S: f64 = 1.0;
        let sailed = to_goal.map(|miles| self.direction * miles);
        let Current { east_kn, north_kn } = here.current;
        // The time through the water to a goal that the current carries along with it.
        let time_through_water_s = |adrift_s: f64| {
            let hours = adrift_s / HOUR_S;
            let way = [sailed[0] - east_kn * hours, sailed[1] - north_kn * hours];
            let (_, angle_deg) = here.wind_angle(way[0].atan2(way[1]).to_degrees());
            length_nm(way) / here.speeds.made_good_kn(angle_deg).max(SLOWEST_KN) * HOUR_S
        };
        if east_kn == 0.0 && north_kn == 0.0 {
            return time_through_water_s(0.0);
        }
        // Newton's method finds the time at which both agree. The curve only bends one
        // way, so from zero it never goes past the first such time.
        let longest_s = length_nm(to_goal) / SLOWEST_KN * HOUR_S;
        let mut time_s = 0.0;
        for _ in 0..ROUNDS {
            let missing_s = time_through_water_s(time_s) - time_s;
            let missing_later_s = time_through_water_s(time_s + TRIAL_S) - time_s - TRIAL_S;
            let gained_share = (missing_s - missing_later_s) / TRIAL_S;
            if gained_share <= 0.0 {
                return longest_s;
            }
            time_s = (time_s + missing_s / gained_share).min(longest_s);
        }
        time_s
    }

    /// Time and tack for a leg straight along a way, with the turn onto it. Nothing if
    /// it takes too long.
    fn straight_leg(&self, from: &Departure, way: Miles, longest_s: f64) -> Option<(f64, Tack)> {
        const ROUNDS: usize = 3;
        let distance_nm = length_nm(way);
        if distance_nm == 0.0 || self.least_time_s(distance_nm) > longest_s {
            return None;
        }
        let course = Course::Track { bearing_deg: self.bearing_deg(way) };
        let mut now = from.here.motion(course)?;
        let mut leg_s = 0.0;
        for _ in 0..ROUNDS {
            leg_s = distance_nm / now.east_kn.hypot(now.north_kn) * HOUR_S;
            if leg_s > longest_s {
                return None;
            }
            now = self.conditions_after(from, now, leg_s / 2.0)?.motion(course)?;
        }
        Some((leg_s + self.turning_s(from.tack, now), now.tack))
    }

    /// Ends the route with a leg straight to the goal, if that takes at most one step.
    fn try_to_arrive(&mut self, from: &Departure) {
        let Some((leg_s, tack)) = self.straight_leg(from, from.to_goal, self.elapsed_s(from.units)) else {
            return;
        };
        let time_s = self.elapsed_s(from.round) + leg_s;
        if time_s < self.time_limit_s && !self.is_blocked(from, self.goal.middle, leg_s) {
            self.time_limit_s = time_s;
            self.arrival = Some(Arrival { time_s, parent: from.node, tack });
        }
    }

    fn route(&self) -> Option<Route> {
        let arrival = self.arrival.as_ref()?;
        let point = |position, elapsed_s, tack| RoutePoint {
            position,
            time_unix_s: self.origin_unix_s + elapsed_s,
            tack,
        };
        let mut points = vec![point(self.goal.middle, arrival.time_s, arrival.tack)];
        let mut index = arrival.parent;
        while index != NO_PARENT {
            let node = &self.nodes[index as usize];
            points.push(point(node.position, self.elapsed_s(node.round), node.key.tack));
            index = node.parent;
        }
        points.reverse();
        Some(Route { points })
    }
}

fn length_nm([east_nm, north_nm]: Miles) -> f64 {
    (east_nm * east_nm + north_nm * north_nm).sqrt()
}
