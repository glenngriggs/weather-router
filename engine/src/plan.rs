//! Plans a route and sails it, to see that it keeps clear of land and inside the limits.
//!
//! The simulator tacks and turns at slightly other places and times than the search. So a
//! route that is fine for the search can still go past a limit when it is sailed. Then the
//! search has to look again.

use thiserror::Error;

use crate::limits::Limits;
use crate::route::{Passage, Route, RouteError, find_route};
use crate::simulator::{SailError, SailedRoute, sail};
use crate::sphere::Position;

/// The search keeps this share of each limit. If the sailed route still breaks one, it
/// tries again with the next share.
const LIMIT_SHARES: [f64; 3] = [0.98, 0.93, 0.85];
/// If no route fits, the search tries this close to the limits, and then goes past them.
const LOOSER_SHARES: [f64; 6] = [0.995, 1.1, 1.25, 1.5, 2.0, 3.0];

#[derive(Debug, Error)]
pub enum PlanError {
    #[error(transparent)]
    Route(#[from] RouteError),
    #[error(transparent)]
    Sail(#[from] SailError),
}

pub struct Plan {
    pub route: Route,
    pub sailed: SailedRoute,
    /// Where the sailed route touches land or a closed area, because the boat had no heading
    /// left that keeps clear. The caller has to say so.
    pub touches: Vec<Position>,
}

/// The fastest route inside the limits. If the search finds none, the limits are raised together
/// until there is one. `SailedRoute::broken_limits` tells what that route breaks.
pub fn plan(passage: &Passage) -> Result<Plan, PlanError> {
    if !passage.limits.are_set() {
        return plan_with(passage, &Limits::NONE);
    }
    let mut closest = None;
    for share in LIMIT_SHARES {
        let Ok(plan) = plan_with(passage, &passage.limits.times(share)) else { break };
        if plan.sailed.broken_limits(passage.limits).is_empty() {
            return Ok(plan);
        }
        closest.get_or_insert(plan);
    }
    if let Some(plan) = closest {
        return Ok(plan);
    }
    let looser =
        LOOSER_SHARES.iter().find_map(|&share| plan_with(passage, &passage.limits.times(share)).ok());
    looser.map_or_else(|| plan_with(passage, &Limits::NONE), Ok)
}

fn plan_with(passage: &Passage, limits: &Limits) -> Result<Plan, PlanError> {
    let passage = Passage { limits, ..*passage };
    let route = find_route(&passage)?;
    let sailed = sail(&passage, &route)?;
    let legs = sailed.points.windows(2).map(|leg| (leg[0].position, leg[1].position));
    let touching = legs.filter(|&(from, to)| passage.barriers.is_crossed(from, to));
    let touches = touching.map(|(from, _)| from).collect();
    Ok(Plan { route, sailed, touches })
}
