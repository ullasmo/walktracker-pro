/**
 * kalman.js — 1D Kalman Filter for GPS coordinate smoothing
 *
 * Applies a separate filter to latitude and longitude independently.
 * This dramatically reduces GPS noise while preserving genuine path changes
 * (loop shapes, turns, direction reversals) — exactly what Google Fit
 * struggles to preserve.
 *
 * Reference: standard discrete Kalman filter equations.
 *   x̂ₖ = x̂ₖ₋₁ + K(zₖ − x̂ₖ₋₁)
 *   K   = P / (P + R)
 *   P   = P + Q    (after update)
 */

class KalmanFilter1D {
  /**
   * @param {number} R  Measurement noise covariance (GPS accuracy variance, metres²)
   * @param {number} Q  Process noise covariance (how fast real position can change)
   */
  constructor(R = 3, Q = 0.001) {
    this.R = R;          // measurement noise
    this.Q = Q;          // process noise
    this.P = 1;          // estimate error covariance
    this.x = null;       // state estimate (null = uninitialized)
    this.lastTs = null;
  }

  /**
   * Feed a new measurement, get the smoothed estimate back.
   * @param {number} measurement   raw GPS value (lat or lon)
   * @param {number} accuracy      GPS accuracy in metres (used to scale R)
   * @param {number} timestampMs   epoch ms of measurement
   * @returns {number} smoothed estimate
   */
  update(measurement, accuracy = 10, timestampMs = Date.now()) {
    // Scale R by GPS accuracy: poor signal → trust measurement less
    const R = Math.max(accuracy * accuracy * 0.01, this.R);

    if (this.x === null) {
      // First measurement — initialize
      this.x     = measurement;
      this.P     = R;
      this.lastTs = timestampMs;
      return this.x;
    }

    // Time delta helps scale Q for fast/slow movement
    const dtSec = Math.max(0.1, (timestampMs - this.lastTs) / 1000);
    const dynQ  = this.Q * dtSec;

    // Prediction step — covariance grows with time
    this.P = this.P + dynQ;

    // Kalman gain
    const K = this.P / (this.P + R);

    // Update step
    this.x = this.x + K * (measurement - this.x);
    this.P = (1 - K) * this.P;

    this.lastTs = timestampMs;
    return this.x;
  }

  reset() {
    this.x = null; this.P = 1; this.lastTs = null;
  }
}


/**
 * GPSKalman — paired lat/lon Kalman filters with outlier rejection.
 *
 * Outlier rejection strategy:
 *   1. Compute implied speed from previous point to candidate point.
 *   2. If implied speed > maxSpeedKmh (default 50 km/h for walking/running),
 *      reject the point — it is an unphysical GPS jump.
 *   3. Points with accuracy > accuracyThresholdM are also rejected.
 */
class GPSKalman {
  /**
   * @param {object} opts
   * @param {number} opts.accuracyThresholdM   Max acceptable GPS accuracy (metres). Default 15.
   * @param {number} opts.maxSpeedKmh          Max plausible speed. Default 40 km/h.
   * @param {number} opts.minDistanceM         Min distance between stored points (metres). Default 2.
   */
  constructor(opts = {}) {
    this.accuracyThreshold = opts.accuracyThresholdM ?? 15;
    this.maxSpeedKmh       = opts.maxSpeedKmh       ?? 40;
    this.minDistanceM      = opts.minDistanceM       ?? 2;

    this.latFilter = new KalmanFilter1D(3, 0.0001);
    this.lonFilter = new KalmanFilter1D(3, 0.0001);

    this.lastFiltered = null;  // { lat, lon, ts }
  }

  /**
   * Process a raw GeolocationPosition.
   * Returns { lat, lon, accepted, reason } — rejected points have accepted=false.
   */
  process(position) {
    const { latitude, longitude, accuracy } = position.coords;
    const ts = position.timestamp || Date.now();

    // ── Step 1: accuracy gate ──────────────────────────────────
    if (accuracy > this.accuracyThreshold) {
      return { lat: latitude, lon: longitude, accepted: false, reason: `accuracy ${accuracy.toFixed(0)}m > ${this.accuracyThreshold}m` };
    }

    // ── Step 2: apply Kalman smoothing ────────────────────────
    const filtLat = this.latFilter.update(latitude,  accuracy, ts);
    const filtLon = this.lonFilter.update(longitude, accuracy, ts);

    // ── Step 3: outlier / speed gate ─────────────────────────
    if (this.lastFiltered) {
      const distM  = haversineMetres(this.lastFiltered.lat, this.lastFiltered.lon, filtLat, filtLon);
      const dtSec  = Math.max(0.1, (ts - this.lastFiltered.ts) / 1000);
      const kmh    = (distM / dtSec) * 3.6;

      if (kmh > this.maxSpeedKmh) {
        return { lat: filtLat, lon: filtLon, accepted: false, reason: `speed ${kmh.toFixed(1)} km/h > ${this.maxSpeedKmh}` };
      }

      // ── Step 4: minimum distance gate ────────────────────────
      if (distM < this.minDistanceM) {
        return { lat: filtLat, lon: filtLon, accepted: false, reason: `too close ${distM.toFixed(1)}m` };
      }
    }

    this.lastFiltered = { lat: filtLat, lon: filtLon, ts };
    return { lat: filtLat, lon: filtLon, accuracy, ts, accepted: true, reason: 'ok' };
  }

  reset() {
    this.latFilter.reset();
    this.lonFilter.reset();
    this.lastFiltered = null;
  }
}


/**
 * Haversine distance in metres between two lat/lon points.
 * Used internally and exported for the rest of the app.
 */
function haversineMetres(lat1, lon1, lat2, lon2) {
  const R    = 6371000; // Earth radius metres
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a    = Math.sin(dLat / 2) ** 2
             + Math.cos(lat1 * Math.PI / 180)
             * Math.cos(lat2 * Math.PI / 180)
             * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
