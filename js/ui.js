/**
 * ui.js — UI controller for WalkTracker Pro
 *
 * Handles:
 *  - Tab switching
 *  - Live metric updates (distance, pace, speed, duration)
 *  - History list rendering
 *  - Activity detail modal
 *  - Save modal
 *  - Toast notifications
 */

const UI = (() => {
  // ─── Tab system ───────────────────────────────────────────────────────────
  function initTabs(onTabChange) {
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
        document.getElementById(`tab-${tab}`)?.classList.add('active');
        onTabChange?.(tab);
      });
    });
  }

  // ─── Metrics display ──────────────────────────────────────────────────────
  let _timerInterval = null;
  let _elapsedFn     = null;

  function startMetricTimer(elapsedFn) {
    _elapsedFn = elapsedFn;
    _timerInterval = setInterval(_updateDuration, 1000);
  }

  function stopMetricTimer() {
    clearInterval(_timerInterval);
    _timerInterval = null;
  }

  function _updateDuration() {
    if (!_elapsedFn) return;
    const ms = _elapsedFn();
    document.getElementById('metric-duration').textContent = formatDuration(ms);
  }

  function updateDistance(km) {
    document.getElementById('metric-distance').textContent = km.toFixed(2);
  }

  function updatePace(secPerKm, avgSecPerKm) {
    document.getElementById('metric-pace').textContent =
      secPerKm > 0 ? formatPaceMs(secPerKm * 1000) : '--:--';
    document.getElementById('metric-avg-pace').textContent =
      avgSecPerKm > 0 ? formatPaceMs(avgSecPerKm * 1000) : '--:--';
  }

  function updateSpeed(kmh) {
    document.getElementById('metric-speed').textContent = kmh.toFixed(1);
  }

  function setGpsQuality(quality, accuracy) {
    const dot   = document.getElementById('gps-dot');
    const label = document.getElementById('gps-label');
    if (!dot || !label) return;
    dot.className = `gps-dot ${quality}`;
    const qLabels = {
      excellent: `GPS ±${accuracy?.toFixed(0)}m`,
      good:      `GPS ±${accuracy?.toFixed(0)}m`,
      fair:      `GPS ±${accuracy?.toFixed(0)}m (fair)`,
      poor:      `GPS poor`,
    };
    label.textContent = qLabels[quality] || 'GPS...';
  }

  function setGpsWaiting() {
    const dot   = document.getElementById('gps-dot');
    const label = document.getElementById('gps-label');
    if (dot)   dot.className   = 'gps-dot';
    if (label) label.textContent = 'GPS: acquiring…';
  }

  // ─── Control button states ────────────────────────────────────────────────
  function showControls(state) {
    // state: 'idle' | 'active' | 'paused'
    document.getElementById('controls')?.classList.toggle('hidden', state !== 'idle');
    document.getElementById('controls-active')?.classList.toggle('hidden', state !== 'active');
    document.getElementById('controls-paused')?.classList.toggle('hidden', state !== 'paused');
  }

  function setAutoPauseNotice(visible) {
    document.getElementById('auto-pause-notice')?.classList.toggle('hidden', !visible);
  }

  function setModeBadge(mode) {
    const el = document.getElementById('mode-badge');
    if (!el) return;
    const labels = { walk: 'Walk', jog: 'Jog', run: 'Run' };
    el.textContent = labels[mode] || mode;
  }

  // ─── History list ─────────────────────────────────────────────────────────
  function renderHistory(activities, onCardClick) {
    const container = document.getElementById('history-list');
    if (!container) return;

    if (!activities.length) {
      container.innerHTML = `
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.3">
            <path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>
          </svg>
          <p>No activities yet</p>
          <span>Complete a walk to see it here</span>
        </div>`;
      return;
    }

    container.innerHTML = activities.map(a => {
      const km    = ((a.totalDistM || 0) / 1000).toFixed(2);
      const dur   = formatDuration(a.elapsedMs || 0);
      const pace  = a.avgPace ? a.avgPace : '--:--';
      const date  = new Date(a.startTime).toLocaleDateString('en-IN', {
        weekday:'short', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'
      });
      const icon  = a.mode === 'run' ? '⚡' : a.mode === 'jog' ? '🏃' : '🚶';

      return `
        <div class="history-card" data-id="${a.id}">
          <div class="history-card-icon">${icon}</div>
          <div class="history-card-body">
            <div class="history-card-name">${escHtml(a.name || 'Activity')}</div>
            <div class="history-card-date">${date}</div>
            <div class="history-card-stats">
              <div class="history-stat">
                <span class="history-stat-val">${km}</span>
                <span class="history-stat-label">km</span>
              </div>
              <div class="history-stat">
                <span class="history-stat-val">${dur}</span>
                <span class="history-stat-label">time</span>
              </div>
              <div class="history-stat">
                <span class="history-stat-val">${pace}</span>
                <span class="history-stat-label">avg pace</span>
              </div>
            </div>
          </div>
        </div>`;
    }).join('');

    container.querySelectorAll('.history-card').forEach(card => {
      card.addEventListener('click', () => onCardClick?.(Number(card.dataset.id)));
    });
  }

  // ─── Activity detail modal ────────────────────────────────────────────────
  let _modalMap      = null;
  let _currentActId  = null;

  function openActivityModal(activity, onDelete) {
    _currentActId = activity.id;
    const modal   = document.getElementById('activity-modal');
    if (!modal) return;

    modal.classList.remove('hidden');

    document.getElementById('modal-title').textContent =
      activity.name || 'Activity';

    // Metrics
    const km   = ((activity.totalDistM || 0) / 1000).toFixed(2);
    const dur  = formatDuration(activity.elapsedMs || 0);
    const pace = activity.avgPace || '--:--';

    document.getElementById('modal-metrics').innerHTML = `
      <div class="modal-metric"><div class="modal-metric-val">${km}</div><div class="modal-metric-label">km</div></div>
      <div class="modal-metric"><div class="modal-metric-val">${dur}</div><div class="modal-metric-label">duration</div></div>
      <div class="modal-metric"><div class="modal-metric-val">${pace}</div><div class="modal-metric-label">avg pace</div></div>`;

    // Map — destroy old instance
    const mapEl = document.getElementById('modal-map');
    mapEl.innerHTML = '';
    if (_modalMap) { _modalMap.remove(); _modalMap = null; }
    setTimeout(() => {
      _modalMap = MapCtrl.initModal('modal-map');
      MapCtrl.drawSavedRoute(_modalMap, activity.filtPoints || []);
    }, 100);

    // Export
    document.getElementById('modal-export-gpx').onclick    = () => Exporter.toGPX(activity);
    document.getElementById('modal-export-geojson').onclick = () => Exporter.toGeoJSON(activity);
    document.getElementById('modal-export-kml').onclick    = () => Exporter.toKML(activity);
    document.getElementById('modal-delete').onclick        = () => {
      if (confirm('Delete this activity?')) {
        closeActivityModal();
        onDelete?.(activity.id);
      }
    };

    // Close
    document.getElementById('modal-close').onclick  = closeActivityModal;
    document.getElementById('modal-overlay').onclick = closeActivityModal;
  }

  function closeActivityModal() {
    document.getElementById('activity-modal')?.classList.add('hidden');
    if (_modalMap) { _modalMap.remove(); _modalMap = null; }
    _currentActId = null;
  }

  // ─── Save modal ───────────────────────────────────────────────────────────
  function openSaveModal(summaryData, onSave, onDiscard) {
    const modal = document.getElementById('save-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    const nameEl    = document.getElementById('save-name');
    const summaryEl = document.getElementById('save-summary');

    // Suggest a default name
    const hour = new Date().getHours();
    const tod  = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    nameEl.value = `${tod} walk`;

    summaryEl.innerHTML = `
      📍 ${summaryData.km} km &nbsp;·&nbsp;
      ⏱ ${summaryData.dur} &nbsp;·&nbsp;
      🏃 ${summaryData.pace} avg pace`;

    document.getElementById('save-confirm').onclick = () => {
      const name = nameEl.value.trim() || 'Activity';
      closeSaveModal();
      onSave?.(name);
    };
    document.getElementById('save-discard').onclick = () => {
      closeSaveModal();
      onDiscard?.();
    };

    nameEl.focus();
    nameEl.select();
  }

  function closeSaveModal() {
    document.getElementById('save-modal')?.classList.add('hidden');
  }

  // ─── Toast ────────────────────────────────────────────────────────────────
  let _toastTimer = null;

  function toast(message, type = 'info') {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent  = message;
    el.className    = `toast toast-${type}`;
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────
  function formatDuration(ms) {
    const s   = Math.floor(ms / 1000);
    const h   = Math.floor(s / 3600);
    const min = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    return `${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
  }

  function formatPaceMs(ms) {
    const totalSec = ms / 1000;
    const m = Math.floor(totalSec / 60);
    const s = Math.round(totalSec % 60);
    return `${m}:${String(s).padStart(2,'0')}`;
  }

  function escHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[c]));
  }

  return {
    initTabs,
    startMetricTimer, stopMetricTimer,
    updateDistance, updatePace, updateSpeed,
    setGpsQuality, setGpsWaiting,
    showControls, setAutoPauseNotice, setModeBadge,
    renderHistory,
    openActivityModal, closeActivityModal,
    openSaveModal, closeSaveModal,
    toast,
    formatDuration, formatPaceMs,
  };
})();
