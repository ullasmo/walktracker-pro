/**
 * app.js — Main application controller for WalkTracker Pro
 * Wires together GPS, Map, UI, DB, Stats, and Export modules.
 */

(async () => {
  // ─── Splash screen ────────────────────────────────────────────────────────
  window.addEventListener('load', () => {
    setTimeout(() => {
      const splash = document.getElementById('splash');
      const app    = document.getElementById('app');
      splash.classList.add('fade-out');
      app.classList.remove('hidden');
      setTimeout(() => splash.remove(), 450);
    }, 900);
  });

  // ─── Init map ─────────────────────────────────────────────────────────────
  MapCtrl.init('map');

  // ─── Init tabs ────────────────────────────────────────────────────────────
  UI.initTabs(async (tab) => {
    if (tab === 'history') await loadHistory();
    if (tab === 'stats')   await loadStats();
  });

  // ─── Mode selector ────────────────────────────────────────────────────────
  let currentMode = 'walk';
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMode = btn.dataset.mode;
      UI.setModeBadge(currentMode);
      if (GPS.isTracking) GPS.setMode(currentMode);
    });
  });

  // ─── Auto-pause toggle ────────────────────────────────────────────────────
  document.getElementById('auto-pause-toggle')?.addEventListener('change', (e) => {
    GPS.setAutoPause(e.target.checked);
  });

  // ─── Map buttons ──────────────────────────────────────────────────────────
  document.getElementById('btn-recenter')?.addEventListener('click', () => {
    if (lastFilteredPoint) MapCtrl.recenter(lastFilteredPoint.lat, lastFilteredPoint.lon);
  });
  document.getElementById('btn-map-style')?.addEventListener('click', () => {
    MapCtrl.toggleMapStyle();
  });

  // ─── Period buttons (stats) ───────────────────────────────────────────────
  document.querySelectorAll('.period-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      await loadStats(btn.dataset.period);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // GPS tracking state
  // ─────────────────────────────────────────────────────────────────────────
  let lastFilteredPoint = null;
  let segmentStartDistM = 0; // distance at start of current pace window
  let segmentStartTime  = 0;
  let paceWindowPts     = []; // rolling window for current pace

  // ─── GPS callbacks ────────────────────────────────────────────────────────
  GPS.on('onGpsQuality', (quality, accuracy) => {
    UI.setGpsQuality(quality, accuracy);
  });

  GPS.on('onPoint', (filtered) => {
    lastFilteredPoint = filtered;
    const distKm = GPS.getTotalDistKm();

    // Update map
    MapCtrl.addPoint(filtered.lat, filtered.lon, distKm * 1000);

    // Update distance display
    UI.updateDistance(distKm);

    // Current pace — rolling 30-second window
    const now = Date.now();
    paceWindowPts.push({ distM: GPS.getTotalDistKm() * 1000, ts: now });
    paceWindowPts = paceWindowPts.filter(p => now - p.ts < 30000);

    let currentPaceSec = 0;
    if (paceWindowPts.length >= 2) {
      const oldest = paceWindowPts[0];
      const dM  = (GPS.getTotalDistKm() * 1000) - oldest.distM;
      const dtS = (now - oldest.ts) / 1000;
      currentPaceSec = dM > 5 ? (dtS / (dM / 1000)) : 0;
    }

    // Average pace
    const elapsedSec = GPS.getElapsedMs() / 1000;
    const avgPaceSec = distKm > 0.01 ? elapsedSec / distKm : 0;

    UI.updatePace(currentPaceSec, avgPaceSec);
    UI.updateSpeed(filtered.speed != null ? filtered.speed * 3.6 : GPS.lastSpeed);
  });

  GPS.on('onAutoPause', () => {
    UI.setAutoPauseNotice(true);
    UI.toast('Auto-paused — you stopped moving', 'info');
  });

  GPS.on('onAutoResume', () => {
    UI.setAutoPauseNotice(false);
    UI.toast('Resumed', 'success');
  });

  GPS.on('onError', (msg) => {
    UI.toast(msg, 'error');
    UI.showControls('idle');
    UI.stopMetricTimer();
    UI.setGpsWaiting();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Start
  // ─────────────────────────────────────────────────────────────────────────
  document.getElementById('btn-start')?.addEventListener('click', async () => {
    const autoPause = document.getElementById('auto-pause-toggle')?.checked ?? true;
    const started   = GPS.start(currentMode, autoPause);
    if (!started) return;

    lastFilteredPoint = null;
    paceWindowPts     = [];

    MapCtrl.startTracking();
    UI.showControls('active');
    UI.setModeBadge(currentMode);
    UI.updateDistance(0);
    UI.updatePace(0, 0);
    UI.updateSpeed(0);
    UI.setGpsWaiting();
    UI.setAutoPauseNotice(false);
    UI.startMetricTimer(() => GPS.getElapsedMs());

    UI.toast('Tracking started', 'success');
  });

  // ─── Pause ────────────────────────────────────────────────────────────────
  document.getElementById('btn-pause')?.addEventListener('click', () => {
    GPS.pause();
    UI.showControls('paused');
    UI.setAutoPauseNotice(false);
    UI.toast('Paused');
  });

  // ─── Resume ───────────────────────────────────────────────────────────────
  document.getElementById('btn-resume')?.addEventListener('click', () => {
    GPS.resume();
    UI.showControls('active');
    UI.toast('Resumed', 'success');
  });

  // ─── Stop (both from active and paused) ───────────────────────────────────
  async function handleStop() {
    const result = GPS.stop();
    if (!result) return;

    UI.stopMetricTimer();
    UI.showControls('idle');
    UI.setAutoPauseNotice(false);
    UI.setGpsWaiting();

    const distKm     = (result.totalDistM / 1000);
    const elapsedSec = result.elapsedMs / 1000;
    const avgPaceSec = distKm > 0.01 ? elapsedSec / distKm : 0;
    const avgPaceStr = avgPaceSec > 0 ? UI.formatPaceMs(avgPaceSec * 1000) : '--:--';

    if (lastFilteredPoint) {
      MapCtrl.finishTracking(lastFilteredPoint.lat, lastFilteredPoint.lon);
    }

    if (distKm < 0.02) {
      UI.toast('Too short to save (< 20 m)', 'error');
      MapCtrl.clearTracking();
      UI.updateDistance(0);
      UI.updatePace(0, 0);
      UI.updateSpeed(0);
      return;
    }

    UI.openSaveModal(
      {
        km:   distKm.toFixed(2),
        dur:  UI.formatDuration(result.elapsedMs),
        pace: avgPaceStr,
      },
      async (name) => {
        // Save
        const activity = {
          name,
          mode:        currentMode,
          startTime:   result.startTime,
          endTime:     result.endTime,
          elapsedMs:   result.elapsedMs,
          totalDistM:  result.totalDistM,
          avgPace:     avgPaceStr,
          rawPoints:   result.rawPoints,
          filtPoints:  result.filtPoints,
        };
        await DB.saveActivity(activity);
        UI.toast(`Saved — ${distKm.toFixed(2)} km`, 'success');
        resetTrackingUI();
      },
      () => {
        // Discard
        UI.toast('Activity discarded');
        resetTrackingUI();
      }
    );
  }

  document.getElementById('btn-stop')?.addEventListener('click', handleStop);
  document.getElementById('btn-stop-paused')?.addEventListener('click', handleStop);

  function resetTrackingUI() {
    MapCtrl.clearTracking();
    UI.updateDistance(0);
    UI.updatePace(0, 0);
    UI.updateSpeed(0);
    document.getElementById('metric-duration').textContent = '00:00';
    lastFilteredPoint = null;
    paceWindowPts     = [];
  }

  // ─────────────────────────────────────────────────────────────────────────
  // History
  // ─────────────────────────────────────────────────────────────────────────
  async function loadHistory() {
    const activities = await DB.getAllActivities();
    UI.renderHistory(activities, async (id) => {
      const act = await DB.getActivity(id);
      if (!act) return;
      UI.openActivityModal(act, async (delId) => {
        await DB.deleteActivity(delId);
        UI.toast('Activity deleted');
        await loadHistory();
        await loadStats();
      });
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Stats
  // ─────────────────────────────────────────────────────────────────────────
  async function loadStats(period = 'week') {
    const activities = await DB.getAllActivities();
    Stats.render(activities, period);
  }

  // ─── PWA install prompt ───────────────────────────────────────────────────
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    // Show a subtle toast hint after 30 seconds
    setTimeout(() => {
      if (deferredInstall) UI.toast('💡 Install WalkTracker for offline use');
    }, 30000);
  });

  // ─── Register Service Worker ──────────────────────────────────────────────
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch (e) {
      console.warn('SW registration failed:', e);
    }
  }

})();
