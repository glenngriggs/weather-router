//! Values between known points.

/// A curve through points with rising x that never goes above or below them. After Fritsch
/// and Butland, "A Method for Constructing Local Monotone Piecewise Cubic Interpolants",
/// SIAM Journal on Scientific and Statistical Computing 5, 1984.
pub struct SmoothCurve {
    x: Vec<f64>,
    y: Vec<f64>,
    slopes: Vec<f64>,
}

impl SmoothCurve {
    /// The points must have rising x, and there must be at least two.
    pub fn new(points: &[(f64, f64)]) -> Self {
        let steps: Vec<(f64, f64)> =
            points.windows(2).map(|pair| (pair[1].0 - pair[0].0, pair[1].1 - pair[0].1)).collect();
        let chords: Vec<f64> = steps.iter().map(|(dx, dy)| dy / dx).collect();
        let slopes = (0..points.len())
            .map(|i| {
                if i == 0 {
                    return chords[0];
                }
                if i == chords.len() {
                    return chords[i - 1];
                }
                let (before, after) = (chords[i - 1], chords[i]);
                if before * after <= 0.0 {
                    return 0.0;
                }
                // This weighted harmonic mean keeps the curve from overshooting.
                let (dx_before, dx_after) = (steps[i - 1].0, steps[i].0);
                let (w1, w2) = (2.0 * dx_after + dx_before, dx_after + 2.0 * dx_before);
                (w1 + w2) / (w1 / before + w2 / after)
            })
            .collect();
        let (x, y) = points.iter().copied().unzip();
        Self { x, y, slopes }
    }

    /// The value at x. Outside the points it stays at the nearest one.
    pub fn at(&self, x: f64) -> f64 {
        let last = self.x.len() - 1;
        if x <= self.x[0] {
            return self.y[0];
        }
        if x >= self.x[last] {
            return self.y[last];
        }
        let i = self.x.partition_point(|&known| known <= x) - 1;
        let dx = self.x[i + 1] - self.x[i];
        let t = (x - self.x[i]) / dx;
        let (t2, t3) = (t * t, t * t * t);
        (2.0 * t3 - 3.0 * t2 + 1.0) * self.y[i]
            + (t3 - 2.0 * t2 + t) * dx * self.slopes[i]
            + (3.0 * t2 - 2.0 * t3) * self.y[i + 1]
            + (t3 - t2) * dx * self.slopes[i + 1]
    }
}

/// The step before a time, and how far the time is on the way to the next step.
/// Nothing for a time before the first step or after the last.
pub fn surrounding_times(times_unix_s: &[i64], time_unix_s: f64) -> Option<(usize, f64)> {
    let later = times_unix_s.partition_point(|&time| time as f64 <= time_unix_s);
    if later == 0 {
        return None;
    }
    if later == times_unix_s.len() {
        let at_the_end = times_unix_s[later - 1] as f64 == time_unix_s;
        return at_the_end.then_some((later - 1, 0.0));
    }
    let (start, end) = (times_unix_s[later - 1] as f64, times_unix_s[later] as f64);
    Some((later - 1, (time_unix_s - start) / (end - start)))
}
