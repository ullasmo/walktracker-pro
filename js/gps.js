/**
 * gps.js — GPS tracking engine for WalkTracker Pro
 *
 * Responsibilities:
 *  - Start/stop/pause/resume the Geolocation watchPosition listener
 *  - Feed raw positions through GPSKalman filter
 *  - Accumulate distance using filtered points
 *  - Auto-pause when stationary
 *  - Fire callbacks for UI updates
 *
 * Mode intervals:
 *   walk  → maximumAge 3000ms
 *   jog   → maximumAge 2000ms
 *   run   → maximumAge 1000ms
 */

const GPS = (() => {
  // ─── State ────────────────────────────────────────────────────────────────
  let watchId      = null;
  let kalman       = null;

  let isTracking   = false;
  let isPaused     = false;
  let isAutoPaused = false;

  let startTime    = null;   // Date when current segment started
  let pausedMs     = 0;      // Total paused milliseconds
  let pauseStart   = null;   // When latest pause began

  let totalDistM   = 0;      // Accumulated filtered distance in metres
  let rawPoints    = [];     // All raw GPS coords
  let filtPoints   = [];     // Accepted filtered coords  [ {lat,lon,ts,accuracy} ]

  let lastMoveTs   = null;   // Timestamp of last detected movement
  let lastSpeed    = 0;      // Current speed km/h

  let autoPauseEnabled  = true;
  let autoPauseDelay    = 8000;   // ms stationary → auto-pause
  let autoResumeThresh  = 1.2;    // km/h to resume

  let trackingMode = 'walk';  // 'walk' | 'jog' | 'run'

  // Callbacks registered by UI
  const listeners = {
    onPoint:      null,   // (filteredPoint, rawPoint) — new accepted GPS point
    onRejected:   null,   // (reason) — point rejected
    onGpsQuality: null,   // (qualityLabel, accuracyM)
    onAutoPause:  null,   // ()
    onAutoResume: null,   // ()
    onError:      null,   // (message)
  };

  // Mode → geolocation options
  const MODE_OPTIONS = {
    walk: { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 },
    jog:  { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
    run:  { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 },
  };

  // ─── Public API ───────────────────────────────────────────────────────────

  function start(mode = 'walk', autoPause = true) {
    if (!navigator.geolocation) {
      listeners.onError?.('Geolocation is not supported by this browser.');
      return false;
    }

    trackingMode      = mode;
    autoPauseEnabled  = autoPause;

    kalman = new GPSKalman({
      accuracyThresholdM: 15,
      maxSpeedKmh:        45,
      minDistanceM:       2,
    });

    rawPoints    = [];
    filtPoints   = [];
    totalDistM   = 0;
    startTime    = Date.now();
    pausedMs     = 0;
    pauseStart   = null;
    lastMoveTs   = Date.now();
    lastSpeed    = 0;
    isTracking   = true;
    isPaused     = false;
    isAutoPaused = false;

    _startWatch();
    return true;
  }

  function pause() {
    if (!isTracking || isPaused) return;
    isPaused     = true;
    isAutoPaused = false;
    pauseStart   = Date.now();
    _stopWatch();
  }

  function resume() {
    if (!isTracking || !isPaused) return;
    isPaused     = false;
    isAutoPaused = false;
    if (pauseStart) { pausedMs += Date.now() - pauseStart; pauseStart = null; }
    _startWatch();
  }

  function stop() {
    if (!isTracking) return null;

    _stopWatch();

    const endTime = Date.now();
    if (isPaused && pauseStart) { pausedMs += endTime - pauseStart; }

    const elapsedMs = endTime - startTime - pausedMs;

    isTracking   = false;
    isPaused     = false;
    isAutoPaused = false;

    return {
      startTime,
      endTime,
      elapsedMs,
      totalDistM,
      rawPoints:  [...rawPoints],
      filtPoints: [...filtPoints],
    };
  }

  function setMode(mode) {
    trackingMode = mode;
    if (isTracking && !isPaused) {
      _stopWatch();
      _startWatch();
    }
  }

  function setAutoPause(enabled) {
    autoPauseEnabled = enabled;
  }

  function on(event, callback) {
    if (event in listeners) listeners[event] = callback;
  }

  function getElapsedMs() {
    if (!isTracking) return 0;
    const now = Date.now();
    const paused = pausedMs + (isPaused && pauseStart ? now - pauseStart : 0);
    return now - startTime - paused;
  }

  function getTotalDistKm() { return totalDistM / 1000; }
  function getFilteredPoints() { return [...filtPoints]; }
  function getRawPoints() { return [...rawPoints]; }

  // ─── Private helpers ──────────────────────────────────────────────────────

  function _startWatch() {
    const opts = MODE_OPTIONS[trackingMode] || MODE_OPTIONS.walk;
    watchId = navigator.geolocation.watchPosition(
      _onPosition,
      _onGeoError,
      opts
    );
  }

  function _stopWatch() {
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  function _onPosition(position) {
    const { latitude, longitude, accuracy, speed } = position.coords;
    const ts = position.timestamp || Date.now();

    // ── GPS quality indicator ─────────────────────────────────
    let quality;
    if (accuracy <= 5)       quality = 'excellent';
    else if (accuracy <= 10) quality = 'good';
    else if (accuracy <= 15) quality = 'fair';
    else                     quality = 'poor';
    listeners.onGpsQuality?.(quality, accuracy);

    // Always record raw point
    rawPoints.push({ lat: latitude, lon: longitude, accuracy, ts });

    // Don't accumulate distance if paused
    if (isPaused) return;

    // ── Kalman filter + outlier rejection ─────────────────────
    const result = kalman.process(position);

    if (!result.accepted) {
      listeners.onRejected?.(result.reason);
      return;
    }

    // ── Distance accumulation ─────────────────────────────────
    if (filtPoints.length > 0) {
      const prev = filtPoints[filtPoints.length - 1];
      const d    = haversineMetres(prev.lat, prev.lon, result.lat, result.lon);
      totalDistM += d;

      // Speed for auto-pause
      const dtSec = Math.max(0.1, (ts - prev.ts) / 1000);
      lastSpeed   = (d / dtSec) * 3.6;
    }

    filtPoints.push({ lat: result.lat, lon: result.lon, accuracy: result.accuracy, ts });

    // ── Auto-pause logic ──────────────────────────────────────
    if (autoPauseEnabled) {
      const spd = speed != null ? speed * 3.6 : lastSpeed;

      if (spd > autoResumeThresh) {
        lastMoveTs = ts;

        if (isAutoPaused) {
          // Auto-resume
          isAutoPaused = false;
          if (pauseStart) { pausedMs += Date.now() - pauseStart; pauseStart = null; }
          listeners.onAutoResume?.();
        }
      } else {
        if (!isAutoPaused && (ts - lastMoveTs) > autoPauseDelay) {
          isAutoPaused = true;
          pauseStart   = Date.now();
          listeners.onAutoPause?.();
        }
      }
    }

    if (!isAutoPaused) {
      listeners.onPoint?.(result, rawPoints[rawPoints.length - 1]);
    }
  }

  function _onGeoError(err) {
    const msgs = {
      1: 'Location permission denied. Please allow location access in your browser settings.',
      2: 'GPS signal unavailable. Try moving to an open area.',
      3: 'GPS timed out. Retrying…',
    };
    listeners.onError?.(msgs[err.code] || 'Unknown GPS error.');
  }

  return {
    start, pause, resume, stop, setMode, setAutoPause,
    on, getElapsedMs, getTotalDistKm, getFilteredPoints, getRawPoints,
    get isTracking() { return isTracking; },
    get isPaused()   { return isPaused; },
    get isAutoPaused(){ return isAutoPaused; },
    get lastSpeed()  { return lastSpeed; },
  };
})();
