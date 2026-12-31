//! Which sails are up. The boat tables name the fastest set for each wind and angle.

/// The place of a set of sails in the list of its boat.
pub type SailSet = u8;

#[derive(Clone, Debug)]
pub struct SailTable {
    pub names: Vec<String>,
    pub change_cost_s: f64,
    /// By rising wind. The winds and angles are those of the speed table.
    rows: Vec<SailRow>,
    /// For each set the strongest wind for which any row names it.
    highest_wind_kn: Vec<f64>,
}

#[derive(Clone, Debug)]
pub struct SailRow {
    pub wind_kn: f64,
    /// Rising angles, each with its fastest set.
    pub sets: Vec<(f64, SailSet)>,
}

/// The two values around a place in a list, and whether the second one is closer.
struct Around<T> {
    values: [T; 2],
    is_second_closer: bool,
}

impl SailTable {
    /// Nothing if a row names no sets, or one that has no name.
    pub fn new(names: Vec<String>, change_cost_s: f64, rows: Vec<SailRow>) -> Option<Self> {
        let mut highest_wind_kn = vec![f64::NEG_INFINITY; names.len()];
        for row in &rows {
            for &(_, set) in &row.sets {
                let highest_kn = highest_wind_kn.get_mut(usize::from(set))?;
                *highest_kn = highest_kn.max(row.wind_kn);
            }
        }
        let is_usable = !rows.is_empty() && rows.iter().all(|row| !row.sets.is_empty());
        is_usable.then_some(Self { names, change_cost_s, rows, highest_wind_kn })
    }

    /// The sails that the crew uses, and the time it takes to change to them. The first ones are up
    /// before the start.
    pub(crate) fn change(&self, up: Option<SailSet>, wind_kn: f64, angle_deg: f64) -> (SailSet, f64) {
        let wanted = self.set_for(up, wind_kn, angle_deg);
        (wanted, if up.is_some_and(|up| up != wanted) { self.change_cost_s } else { 0.0 })
    }

    /// The set for this wind and angle, when another one is up already. The table only has the
    /// speed of the fastest set. So the crew keeps what is up as long as any of the four points of
    /// the table around this place names it, or it would change back and forth between two of them.
    ///
    /// No set is used in more wind than the table names it for. Above the table its last row counts. The
    /// set for more wind can be missing in the row where the other one ends, so the next row for
    /// stronger wind can also name what is up. Or the crew would change at each swing around that wind.
    pub fn set_for(&self, up: Option<SailSet>, wind_kn: f64, angle_deg: f64) -> SailSet {
        let rows = around(&self.rows, wind_kn, |row| row.wind_kn);
        let angles_in = |row: &SailRow| {
            let Around { values, is_second_closer } = around(&row.sets, angle_deg, |&(deg, _)| deg);
            Around { values: values.map(|&(_, set)| set), is_second_closer }
        };
        let nearest_in = |row: &SailRow| {
            let angles = angles_in(row);
            angles.values[usize::from(angles.is_second_closer)]
        };
        let stronger = self.rows.iter().find(|row| row.wind_kn > rows.values[1].wind_kn);
        let is_near = |up: &SailSet| {
            rows.values.into_iter().chain(stronger).any(|row| angles_in(row).values.contains(up))
        };
        let is_safe =
            |set: &SailSet| self.highest_wind_kn[usize::from(*set)] >= wind_kn.min(rows.values[1].wind_kn);
        up.filter(|up| is_near(up) && is_safe(up))
            .or_else(|| Some(nearest_in(rows.values[usize::from(rows.is_second_closer)])).filter(is_safe))
            .unwrap_or_else(|| nearest_in(rows.values[1]))
    }
}

/// The list must not be empty. Outside of it both values are the one at its end.
fn around<T>(list: &[T], place: f64, value: impl Fn(&T) -> f64) -> Around<&T> {
    let above = list.partition_point(|item| value(item) <= place);
    let values = [above.saturating_sub(1), above.min(list.len() - 1)].map(|index| &list[index]);
    let [below, above] = values.map(|item| (value(item) - place).abs());
    Around { values, is_second_closer: above < below }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const JIB: SailSet = 0;
    const REEFED: SailSet = 1;
    const SPINNAKER: SailSet = 2;

    fn table() -> SailTable {
        let row = |wind_kn, upwind| SailRow {
            wind_kn,
            sets: vec![(50.0, upwind), (90.0, upwind), (110.0, SPINNAKER), (150.0, SPINNAKER)],
        };
        let names = ["jib", "reefed", "spinnaker"].map(String::from).to_vec();
        SailTable::new(names, 60.0, vec![row(10.0, JIB), row(20.0, REEFED)]).unwrap()
    }

    #[test]
    fn the_nearest_row_and_angle_choose_the_first_sails() {
        let choose = |wind_kn, angle_deg| table().set_for(None, wind_kn, angle_deg);
        assert_eq!(choose(10.0, 60.0), JIB);
        assert_eq!(choose(16.0, 60.0), REEFED);
        assert_eq!(choose(10.0, 99.0), JIB);
        assert_eq!(choose(10.0, 101.0), SPINNAKER);
        // The jib is nearer, but nothing says that it is for more than 10 knots.
        assert_eq!(choose(10.1, 60.0), REEFED);
        // Outside the table the edge counts.
        assert_eq!(choose(3.0, 20.0), JIB);
        assert_eq!(choose(40.0, 180.0), SPINNAKER);
    }

    #[test]
    fn sails_stay_up_until_no_point_around_names_them() {
        let table = table();
        for (up, wind_kn, angle_deg) in [(JIB, 9.0, 105.0), (REEFED, 12.0, 60.0), (REEFED, 12.0, 105.0)] {
            assert_eq!(table.set_for(Some(up), wind_kn, angle_deg), up);
        }
        assert_eq!(table.set_for(Some(JIB), 10.1, 60.0), REEFED);
        // The row for 12 knots names only the jib, and the next one the reef.
        let row = |wind_kn, set| SailRow { wind_kn, sets: vec![(50.0, set), (150.0, set)] };
        let rows = vec![row(8.0, JIB), row(10.0, JIB), row(12.0, JIB), row(20.0, REEFED)];
        let steps = SailTable::new(table.names.clone(), 60.0, rows).unwrap();
        for (wind_kn, expected) in [(12.1, REEFED), (11.9, REEFED), (9.9, JIB)] {
            assert_eq!(steps.set_for(Some(REEFED), wind_kn, 60.0), expected);
        }
        assert_eq!(table.set_for(Some(JIB), 9.0, 112.0), SPINNAKER);
        assert_eq!(table.set_for(Some(SPINNAKER), 12.0, 95.0), SPINNAKER);
        assert_eq!(table.set_for(Some(SPINNAKER), 9.0, 85.0), JIB);
    }
}
