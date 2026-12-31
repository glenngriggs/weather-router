//! Courses with marks between the start and the finish.
//!
//! Reaching a mark sooner is never worse, so the legs can be planned one by one, each from the
//! moment the one before it ends.

use serde::Deserialize;

use crate::land::{Barriers, Land};
use crate::limits::{BrokenLimit, Limits};
use crate::plan::{Plan, PlanError, plan};
use crate::route::{Effort, Passage, RouteError, are_same_place, way_over_water};
use crate::simulator::SailedPoint;
use crate::sphere::{Position, distance_nm, initial_bearing_deg, normalize_lon_deg, offset};

/// How far from a mark the boat passes, about 90 meters.
const PASSING_NM: f64 = 0.05;
/// From this turn on one point next to the mark would let the boat cut the corner. Then it goes
/// around by way of two points.
const TWO_POINTS_DEG: f64 = 90.0;
const HALF_BETWEEN_POINTS_DEG: f64 = 45.0;
/// A course can turn away from the side of the mark, and then the boat just passes. But if it
/// goes nearly back to where it came from, the mark is there to be rounded, the long way.
const NEARLY_BACK_DEG: f64 = 135.0;
/// A boat that beats up to a mark could pass it on the wrong side before it gets to the point next
/// to it. A line that it may not cross goes out from the mark on that side, this many times as
/// long as the way from the mark to the point. Going around its end is seldom worth it.
const LINE_SHARE: f64 = 20.0;
/// If it is worth it, the line gets this many times as long as the way before and after the mark, or
/// ends at the next land.
const LONG_LINE_SHARE: f64 = 10.0;
/// The next land is looked for in this many pieces of a long line.
const LINE_PIECES: u32 = 1000;
/// A track with the mark on the wrong side differs from the wanted one by a full turn around it.
const HALF_TURN_DEG: f64 = 180.0;
/// No island that a course goes around is wider than this from its middle.
const WIDEST_ISLAND_NM: f64 = 100.0;

/// The side of the boat on which it leaves a mark.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Port,
    Starboard,
}

#[derive(Clone, Copy, Debug)]
pub struct Mark {
    pub position: Position,
    /// Without a side the boat only has to get there.
    pub side: Option<Side>,
}

/// How the boat goes around a mark.
struct Rounding {
    mark: Position,
    /// Bearings from the mark: where the boat comes from, the points next to the mark, and where it
    /// goes. They keep turning the same way.
    bearings_deg: Vec<f64>,
    /// The points next to the mark that the boat goes by.
    points: Vec<Position>,
    /// The way over water from the place before to the place after the mark.
    length_nm: f64,
    /// How far a boat on that way turns around the mark. Clockwise counts as positive.
    turn_deg: f64,
}

/// The way to one point of the course.
struct Leg {
    /// Of the mark at its end, counted from 1. The leg to the finish comes after the last mark.
    number: usize,
    to: Position,
    /// Lines next to the marks at both ends that the boat may not cross.
    closed: Vec<Land>,
    /// The mark is behind the boat when this leg ends.
    passes_mark: bool,
}

/// Plans a course from the start of a passage past its marks to its finish.
///
/// In patches of light wind a few minutes can decide whether the boat gets through before a calm. Then
/// no search is exact, and the quick one can win by chance. So the full one sails both courses, which
/// takes about a third longer, and keeps the better one.
pub fn plan_course(passage: &Passage, marks: &[Mark], effort: Effort) -> Result<Plan, PlanError> {
    let course = plan_course_once(passage, marks, effort);
    if effort == Effort::Quick {
        return course;
    }
    choose_course(course, plan_course_once(passage, marks, Effort::Quick), passage.limits)
}

/// The safer one, and of two that are as safe the faster one. The worst danger decides: land, then the
/// wrong side of a mark, then no sails for the wind, then how far a limit is exceeded, as a share of it.
/// If neither search finds a way, the full one says why.
fn choose_course(
    full: Result<Plan, PlanError>,
    quick: Result<Plan, PlanError>,
    limits: &Limits,
) -> Result<Plan, PlanError> {
    let rank = |course: &Plan| {
        let excess_shares = course.sailed.broken_limits(limits).into_iter().map(|broken| {
            let BrokenLimit { value, allowed, .. } = broken;
            (value - allowed) / allowed
        });
        [
            f64::from(!course.touches.is_empty()),
            course.wrong_side.len() as f64,
            f64::from(course.sailed.without_sails().is_some()),
            excess_shares.fold(0.0, f64::max),
            course.sailed.finish_unix_s,
        ]
    };
    match (full, quick) {
        (Ok(full), Ok(quick)) => Ok(if rank(&quick) < rank(&full) { quick } else { full }),
        (Err(_), Ok(quick)) => Ok(quick),
        (full, Err(_)) => full,
    }
}

fn plan_course_once(passage: &Passage, marks: &[Mark], effort: Effort) -> Result<Plan, PlanError> {
    let roundings = roundings(passage, marks)?;
    let mut has_long_line = vec![false; marks.len()];
    let mut best = sail_course(passage, marks, &roundings, &has_long_line, effort)?;
    let mut wrong_side = best.wrong_side.clone();
    while wrong_side.iter().any(|&mark| !has_long_line[mark]) {
        wrong_side.iter().for_each(|&mark| has_long_line[mark] = true);
        let Ok(next) = sail_course(passage, marks, &roundings, &has_long_line, effort) else { break };
        wrong_side.clone_from(&next.wrong_side);
        if next.wrong_side.len() < best.wrong_side.len() {
            best = next;
        }
    }
    Ok(best)
}

fn sail_course(
    passage: &Passage,
    marks: &[Mark],
    roundings: &[Option<Rounding>],
    has_long_line: &[bool],
    effort: Effort,
) -> Result<Plan, PlanError> {
    let mut course = Plan::nothing_sailed(passage.departure_unix_s);
    let mut start = passage.start;
    for leg in legs(passage, marks, roundings, has_long_line) {
        let closed: Vec<&Land> = passage.barriers.closed.iter().copied().chain(&leg.closed).collect();
        let arrived = course.sailed.points.last();
        let next = Passage {
            start,
            finish: leg.to,
            departure_unix_s: course.sailed.finish_unix_s,
            tack: arrived.map_or(passage.tack, SailedPoint::tack_to_keep),
            sails: arrived.map_or(passage.sails, |point| point.sails),
            barriers: Barriers { closed: &closed, ..passage.barriers },
            ..*passage
        };
        // The start can already be right next to the first mark.
        if !(are_same_place(start, leg.to) && (leg.passes_mark || arrived.is_some())) {
            let next = plan(&next, effort).map_err(|error| {
                // Without marks there is only one leg, and its number would say nothing.
                if marks.is_empty() {
                    error
                } else {
                    PlanError::Leg { number: leg.number, error: error.into() }
                }
            })?;
            extend(&mut course, next);
        }
        if leg.passes_mark {
            course.marks.push(course.sailed.points.len().saturating_sub(1));
        }
        start = leg.to;
    }
    // Only now, because the lines next to the marks are no land.
    course.touches = course.sailed.touches(passage.barriers);
    course.wrong_side = wrong_side(&course, roundings);
    Ok(course)
}

/// The marks that the track leaves on the wrong side. It does not matter how the boat got there,
/// only how far it turned around the mark between the marks before and after.
fn wrong_side(course: &Plan, roundings: &[Option<Rounding>]) -> Vec<usize> {
    let track: Vec<Position> = course.sailed.points.iter().map(|point| point.position).collect();
    let is_wrong = |(index, rounding): (usize, &Option<Rounding>)| {
        let Rounding { mark, turn_deg, .. } = rounding.as_ref()?;
        let from = if index == 0 { 0 } else { course.marks[index - 1] };
        let to = course.marks.get(index + 1).copied().unwrap_or(track.len() - 1);
        let turned_deg = turned_around_deg(*mark, &track[from..=to]);
        ((turned_deg - turn_deg).abs() > HALF_TURN_DEG).then_some(index)
    };
    roundings.iter().enumerate().filter_map(is_wrong).collect()
}

/// How far a line turns around a place. Clockwise counts as positive.
fn turned_around_deg(place: Position, line: &[Position]) -> f64 {
    let bearings_deg: Vec<f64> = line.iter().map(|&point| initial_bearing_deg(place, point)).collect();
    bearings_deg.windows(2).map(|pair| normalize_lon_deg(pair[1] - pair[0])).sum()
}

/// How the boat goes around each mark that has a side.
fn roundings(passage: &Passage, marks: &[Mark]) -> Result<Vec<Option<Rounding>>, PlanError> {
    let mut places = vec![passage.start];
    places.extend(marks.iter().map(|mark| mark.position));
    places.push(passage.finish);
    let has_side = |place: usize| place > 0 && marks.get(place - 1).is_some_and(|mark| mark.side.is_some());
    let name = |place: usize| match place {
        0 => "start",
        place if place > marks.len() => "finish",
        _ => "mark next to it",
    };
    let mut ways = Vec::with_capacity(places.len());
    for (index, pair) in places.windows(2).enumerate() {
        let is_needed = has_side(index) || has_side(index + 1);
        if is_needed && are_same_place(pair[0], pair[1]) {
            let (number, other) = if has_side(index) { (index, index + 1) } else { (index + 1, index) };
            return Err(PlanError::MarkInSamePlace { number, other: name(other) });
        }
        ways.push(if is_needed { way_between(passage, pair[0], pair[1]) } else { Vec::new() });
    }
    let roundings = marks.iter().enumerate().map(|(index, mark)| {
        let Some(side) = mark.side else { return Ok(None) };
        let rounding = Rounding::new(passage, mark.position, side, &ways[index], &ways[index + 1]);
        rounding.map(Some).ok_or(PlanError::NoWaterAtMark { number: index + 1 })
    });
    roundings.collect()
}

/// A short way over water between two places of the course. On a coast with bays it comes to a mark
/// from another direction than a straight line would.
fn way_between(passage: &Passage, from: Position, to: Position) -> Vec<Position> {
    let barriers = passage.barriers;
    // An island is a mark too, and the way then ends in the water next to it.
    let water_near = |place: Position, other: Position| {
        if barriers.land.is_on_land(place) {
            passing_point(passage, place, initial_bearing_deg(place, other))
        } else {
            Some(place)
        }
    };
    let ends = water_near(from, to).zip(water_near(to, from));
    // Without a way the search for the leg says what is wrong.
    ends.and_then(|(from, to)| way_over_water(barriers, from, to).ok()).unwrap_or_else(|| vec![from, to])
}

impl Rounding {
    /// Nothing if there is no water to pass the mark on that side. Both ways have at least two
    /// places, and the mark is at the end of one and at the start of the other.
    fn new(
        passage: &Passage,
        mark: Position,
        side: Side,
        way_before: &[Position],
        way_after: &[Position],
    ) -> Option<Self> {
        let (_, before) = way_before.split_last()?;
        let (_, after) = way_after.split_first()?;
        let bearings_deg = bearings_from_mark(*before.last()?, mark, side, *after.first()?);
        let around = &bearings_deg[1..bearings_deg.len() - 1];
        let points: Vec<Position> =
            around.iter().map(|&deg| passing_point(passage, mark, deg)).collect::<Option<_>>()?;
        let legs = way_before.windows(2).chain(way_after.windows(2));
        let length_nm = legs.map(|leg| distance_nm(leg[0], leg[1])).sum();
        let turn_deg = turned_around_deg(mark, &[before, &points, after].concat());
        Some(Self { mark, bearings_deg, points, length_nm, turn_deg })
    }

    /// A line on the other side of the mark than the way between two of the bearings.
    fn line_on_other_side(&self, passage: &Passage, first_bearing: usize, is_long: bool) -> Land {
        let between_deg = (self.bearings_deg[first_bearing] + self.bearings_deg[first_bearing + 1]) / 2.0;
        let bearing_deg = between_deg + 180.0;
        let furthest_nm = self.points.iter().map(|&point| distance_nm(self.mark, point)).fold(0.0, f64::max);
        let short_nm = LINE_SHARE * furthest_nm;
        let end = if is_long {
            let long_nm = short_nm.max(LONG_LINE_SHARE * self.length_nm);
            self.next_land(passage, bearing_deg, long_nm)
                .unwrap_or_else(|| towards(self.mark, bearing_deg, long_nm))
        } else {
            towards(self.mark, bearing_deg, short_nm)
        };
        Land::new(vec![vec![self.mark, end]])
    }

    /// Where a line from the mark first meets land. A line that went on could close water that the
    /// boat needs later.
    fn next_land(&self, passage: &Passage, bearing_deg: f64, most_nm: f64) -> Option<Position> {
        let land = passage.barriers.land;
        let water = passing_point(passage, self.mark, bearing_deg)?;
        let water_nm = distance_nm(self.mark, water);
        let place = |piece: u32| {
            let share = f64::from(piece) / f64::from(LINE_PIECES);
            towards(self.mark, bearing_deg, water_nm + share * most_nm)
        };
        (1..=LINE_PIECES).find(|&piece| land.is_crossed(place(piece - 1), place(piece))).map(place)
    }
}

fn legs(
    passage: &Passage,
    marks: &[Mark],
    roundings: &[Option<Rounding>],
    has_long_line: &[bool],
) -> Vec<Leg> {
    let mut legs = Vec::new();
    let mut closed = Vec::new();
    for (index, (mark, rounding)) in marks.iter().zip(roundings).enumerate() {
        let number = index + 1;
        let mut add = |to: Position, passes_mark: bool, closed: &mut Vec<Land>| {
            legs.push(Leg { number, to, closed: std::mem::take(closed), passes_mark });
        };
        let Some(rounding) = rounding else {
            add(mark.position, true, &mut closed);
            continue;
        };
        let line =
            |first_bearing: usize| rounding.line_on_other_side(passage, first_bearing, has_long_line[index]);
        let points = &rounding.points;
        for (point, &to) in points.iter().enumerate() {
            closed.push(line(point));
            add(to, point + 1 == points.len(), &mut closed);
        }
        closed.push(line(points.len()));
    }
    legs.push(Leg { number: marks.len() + 1, to: passage.finish, closed, passes_mark: false });
    legs
}

/// Where the boat is on its way past a mark, as bearings from the mark: where it comes from, the
/// points next to the mark, and where it goes. They only rise if the mark is to starboard and
/// only fall if it is to port, so they can go past a full turn.
fn bearings_from_mark(before: Position, mark: Position, side: Side, after: Position) -> Vec<f64> {
    let clockwise = if side == Side::Starboard { 1.0 } else { -1.0 };
    let from_deg = initial_bearing_deg(mark, before);
    let to_deg = initial_bearing_deg(mark, after);
    // How far the course turns towards the side of the mark.
    let turn_deg = normalize_lon_deg(clockwise * (to_deg - from_deg - 180.0));
    let turn_deg = if turn_deg < -NEARLY_BACK_DEG { turn_deg + 360.0 } else { turn_deg };
    let way_around_deg = 180.0 + turn_deg;
    let middle_deg = way_around_deg / 2.0;
    let around_deg = if turn_deg < TWO_POINTS_DEG {
        vec![0.0, middle_deg, way_around_deg]
    } else {
        let (first_deg, second_deg) =
            (middle_deg - HALF_BETWEEN_POINTS_DEG, middle_deg + HALF_BETWEEN_POINTS_DEG);
        vec![0.0, first_deg, second_deg, way_around_deg]
    };
    around_deg.into_iter().map(|deg| from_deg + clockwise * deg).collect()
}

/// The nearest place in one direction from a mark that is clear of land and that the boat can
/// get to. Nothing if other land comes first, because the place would be behind that.
fn passing_point(passage: &Passage, mark: Position, bearing_deg: f64) -> Option<Position> {
    let barriers = passage.barriers;
    let steps = (WIDEST_ISLAND_NM / PASSING_NM) as u32;
    let is_island = barriers.land.is_on_land(mark);
    // Inside an island there can be lakes, which are no use.
    let can_reach = |place: Position| !is_island || way_over_water(barriers, passage.start, place).is_ok();
    let (mut last, mut last_land) = (mark, mark);
    // The water that the boat can get to, since the last land.
    let mut water = (!is_island).then_some(mark);
    for step in 1..=steps {
        let place = towards(mark, bearing_deg, f64::from(step) * PASSING_NM);
        if barriers.land.is_crossed(last, place)
            && let Some(between) = water.take()
            && !(is_island && is_one_island(barriers, last_land, between, place))
        {
            return None;
        }
        last = place;
        if barriers.land.is_on_land(place) {
            last_land = place;
            continue;
        }
        if water.is_none() && can_reach(place) {
            water = Some(place);
        }
        if water.is_some() && !barriers.is_closed(place) && !barriers.is_near(place, PASSING_NM) {
            return Some(place);
        }
    }
    None
}

/// Whether the water between two places on land is only a bay, so that they are on one island. Then a
/// line across it cuts the bay off, and there is no way from one side of the line to the other.
fn is_one_island(barriers: Barriers, a: Position, between: Position, b: Position) -> bool {
    let line = Land::new(vec![vec![a, b]]);
    let closed: Vec<&Land> = barriers.closed.iter().copied().chain([&line]).collect();
    let bearing_deg = initial_bearing_deg(a, b);
    let [left, right] =
        [-90.0, 90.0].map(|turn_deg| towards(between, bearing_deg + turn_deg, PASSING_NM / 2.0));
    let way = way_over_water(Barriers { closed: &closed, ..barriers }, left, right);
    // A gap in which the two sides are on land already is too narrow for any boat.
    matches!(way, Err(RouteError::NoWaterPath | RouteError::StartOnLand | RouteError::FinishOnLand))
}

fn towards(from: Position, bearing_deg: f64, miles: f64) -> Position {
    let (sin, cos) = bearing_deg.to_radians().sin_cos();
    offset(from, miles * sin, miles * cos)
}

/// Adds the next leg of the course.
fn extend(course: &mut Plan, mut leg: Plan) {
    if let (Some(end), Some(start)) = (course.route.points.last(), leg.route.points.first()) {
        // The search and the simulator arrive a little apart. Without this the difference of each
        // leg would be lost, and the two could no longer check each other.
        let later_s = end.time_unix_s - start.time_unix_s;
        leg.route.points.iter_mut().for_each(|point| point.time_unix_s += later_s);
    }
    course.add_sailed(leg.route, leg.sailed);
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::route::{Route, RoutePoint, Tack};
    use crate::wind::Wind;

    /// The boat arrives at the mark 5 seconds later than the search did, and then the search takes
    /// 100 seconds for the next leg.
    #[test]
    fn the_time_of_the_search_is_added_up_over_the_legs() {
        let place = Position { lat_deg: 0.0, lon_deg: 0.0 };
        let leg = |times_s: [f64; 2]| {
            let point = |time_unix_s| RoutePoint { position: place, time_unix_s, tack: Tack::Port };
            Route { points: times_s.map(point).to_vec(), corners: Vec::new() }
        };
        let plan = |times_s: [f64; 2]| {
            let mut plan = Plan::nothing_sailed(0.0);
            plan.route = leg(times_s);
            plan
        };
        let mut course = plan([0.0, 95.0]);
        extend(&mut course, plan([100.0, 200.0]));
        assert_eq!(course.route.duration_s(), 195.0);
    }

    /// Each course is worse than the one before it, and nothing further down the list makes up for that. So
    /// the worse ones are faster and break more limits.
    #[test]
    fn the_worst_danger_decides_between_two_courses() {
        let place = Position { lat_deg: 0.0, lon_deg: 0.0 };
        let limits = Limits { wind_kn: Some(20.0), ..Limits::NONE };
        let course = |finish_unix_s, wind_kn, has_no_sails, wrong_side: &[usize], touches: &[Position]| {
            let mut course = Plan::nothing_sailed(0.0);
            course.sailed.finish_unix_s = finish_unix_s;
            course.sailed.points = vec![SailedPoint {
                position: place,
                time_unix_s: 0.0,
                heading_deg: 0.0,
                speed_kn: 5.0,
                tack: Tack::Port,
                is_motoring: false,
                sails: None,
                has_no_sails,
                wind: Wind { speed_kn: wind_kn, from_deg: 90.0, gust_kn: None },
                current: None,
                waves: None,
            }];
            (course.wrong_side, course.touches) = (wrong_side.to_vec(), touches.to_vec());
            course
        };
        let ranked: [&dyn Fn() -> Plan; 8] = [
            &|| course(800.0, 20.0, false, &[], &[]),
            &|| course(900.0, 20.0, false, &[], &[]),
            &|| course(700.0, 20.5, false, &[], &[]),
            &|| course(600.0, 25.0, false, &[], &[]),
            &|| course(500.0, 20.0, true, &[], &[]),
            &|| course(400.0, 20.0, false, &[0], &[]),
            &|| course(300.0, 20.0, false, &[0, 1], &[]),
            &|| course(200.0, 20.0, false, &[], &[place]),
        ];
        for (worse, worse_course) in ranked.iter().enumerate() {
            for better_course in &ranked[..worse] {
                let expected_s = better_course().sailed.finish_unix_s;
                for (full, quick) in [(better_course(), worse_course()), (worse_course(), better_course())] {
                    let chosen = choose_course(Ok(full), Ok(quick), &limits).unwrap();
                    assert_eq!(chosen.sailed.finish_unix_s, expected_s);
                }
            }
        }
    }

    #[test]
    fn a_course_that_only_one_search_finds_is_the_answer() {
        let found = || {
            let mut course = Plan::nothing_sailed(0.0);
            course.sailed.finish_unix_s = 100.0;
            Ok(course)
        };
        let failed = |error: RouteError| Err(PlanError::Route(error));
        for (full, quick) in [(found(), failed(RouteError::TooLong)), (failed(RouteError::TooLong), found())]
        {
            assert_eq!(choose_course(full, quick, &Limits::NONE).unwrap().sailed.finish_unix_s, 100.0);
        }
        let none = choose_course(failed(RouteError::TooLong), failed(RouteError::Stuck), &Limits::NONE);
        assert!(matches!(none, Err(PlanError::Route(RouteError::TooLong))));
    }

    /// The search takes too long to sail every course here, so tests/courses.rs sails some, and this
    /// checks the shape of all of them. The straight lines between the points have to go around
    /// the mark on the right side, and may not cut the corner by much.
    #[test]
    fn straight_lines_go_around_the_mark_for_every_turn() {
        let mark = Position { lat_deg: 0.0, lon_deg: 0.0 };
        for (turn_deg, side) in (-180..180).flat_map(|deg| [(deg, Side::Port), (deg, Side::Starboard)]) {
            let (before, after) = (towards(mark, 180.0, 6.0), towards(mark, f64::from(turn_deg), 6.0));
            let bearings_deg = bearings_from_mark(before, mark, side, after);
            let clockwise = if side == Side::Starboard { 1.0 } else { -1.0 };
            let steps_deg: Vec<f64> =
                bearings_deg.windows(2).map(|pair| clockwise * (pair[1] - pair[0])).collect();
            assert!(
                // Closer to half a turn the straight line would nearly touch the mark.
                steps_deg.iter().all(|step| (0.0..158.0).contains(step)),
                "{turn_deg} {side:?}: {steps_deg:?}"
            );

            let around = &bearings_deg[1..bearings_deg.len() - 1];
            let mut places = vec![before];
            places.extend(around.iter().map(|&deg| towards(mark, deg, PASSING_NM)));
            places.push(after);
            let turned_deg: f64 = places
                .windows(2)
                .map(|leg| initial_bearing_deg(mark, leg[1]) - initial_bearing_deg(mark, leg[0]))
                .map(normalize_lon_deg)
                .sum();
            let expected_deg = clockwise * steps_deg.iter().sum::<f64>();
            assert!((turned_deg - expected_deg).abs() < 0.1, "{turn_deg} {side:?}: {turned_deg}");
        }
    }
}
