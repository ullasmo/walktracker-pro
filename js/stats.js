/**
 * stats.js — Statistics aggregation and chart rendering for WalkTracker Pro
 */

const Stats = (() => {

  let _currentPeriod = 'week';
  let _activities    = [];

  // ─── Period filtering ──────────────────────────────────────────────────

  function _filterByPeriod(activities, period) {
    const now   = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (period === 'week') {
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - today.getDay()); // Sunday
      return activities.filter(a => new Date(a.startTime) >= weekStart);
    }
    if (period === 'month') {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      return activities.filter(a => new Date(a.startTime) >= monthStart);
    }
    return activities; // 'all'
  }

  // ─── Aggregation ──────────────────────────────────────────────────────

  function _aggregate(activities) {
    const totalDistKm = activities.reduce((s, a) => s + (a.totalDistM || 0) / 1000, 0);
    const totalMs     = activities.reduce((s, a) => s + (a.elapsedMs  || 0), 0);
    return { totalDistKm, totalMs, count: activities.length };
  }

  function _personalRecords(all) {
    if (!all.length) return {};
    const longest     = all.reduce((best, a) => a.totalDistM > (best.totalDistM||0) ? a : best, {});
    const fastestPace = all.filter(a => a.totalDistM > 500).reduce((best, a) => {
      const pace = a.elapsedMs / (a.totalDistM / 1000);
      const bpace = best.elapsedMs ? best.elapsedMs / ((best.totalDistM||1)/1000) : Infinity;
      return pace < bpace ? a : best;
    }, {});
    const longestTime = all.reduce((best, a) => a.elapsedMs > (best.elapsedMs||0) ? a : best, {});

    // Most active day (by distance)
    const byDay = {};
    all.forEach(a => {
      const d = new Date(a.startTime).toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
      byDay[d] = (byDay[d] || 0) + (a.totalDistM || 0) / 1000;
    });
    const mostActiveDay = Object.entries(byDay).sort((a,b) => b[1]-a[1])[0];

    return { longest, fastestPace, longestTime, mostActiveDay };
  }

  // ─── Daily bar chart ──────────────────────────────────────────────────

  function _buildDailyData(activities, period) {
    // Build map of date-string → km
    const map = {};

    if (period === 'week') {
      const today = new Date();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today); d.setDate(today.getDate() - i);
        const key = d.toLocaleDateString('en-US', { weekday:'short' });
        map[key] = 0;
      }
      activities.forEach(a => {
        const d   = new Date(a.startTime);
        const key = d.toLocaleDateString('en-US', { weekday:'short' });
        if (key in map) map[key] += (a.totalDistM||0)/1000;
      });
    } else {
      // last 14 days for month/all
      const today = new Date();
      for (let i = 13; i >= 0; i--) {
        const d = new Date(today); d.setDate(today.getDate() - i);
        const key = d.toLocaleDateString('en-US', { month:'short', day:'numeric' });
        map[key] = 0;
      }
      activities.forEach(a => {
        const d   = new Date(a.startTime);
        const key = d.toLocaleDateString('en-US', { month:'short', day:'numeric' });
        if (key in map) map[key] += (a.totalDistM||0)/1000;
      });
    }
    return map;
  }

  function _drawChart(canvasId, dataMap) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx    = canvas.getContext('2d');
    const labels = Object.keys(dataMap);
    const values = Object.values(dataMap);
    const maxVal = Math.max(...values, 1);
    const W      = canvas.offsetWidth || 320;
    const H      = 120;
    canvas.width  = W * window.devicePixelRatio;
    canvas.height = H * window.devicePixelRatio;
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);

    const padL = 8, padR = 8, padT = 10, padB = 28;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const barW   = Math.max(4, (chartW / labels.length) - 4);
    const gap    = (chartW - barW * labels.length) / labels.length;

    ctx.clearRect(0, 0, W, H);

    labels.forEach((label, i) => {
      const x      = padL + i * (barW + gap) + gap / 2;
      const barH   = Math.max(2, (values[i] / maxVal) * chartH);
      const y      = padT + chartH - barH;
      const radius = Math.min(4, barW / 2);

      // Bar
      const isToday = i === labels.length - 1;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, [radius, radius, 0, 0]);
      ctx.fillStyle = isToday ? '#00e5a0' : 'rgba(0,229,160,0.35)';
      ctx.fill();

      // Value label
      if (values[i] > 0) {
        ctx.fillStyle = isToday ? '#00e5a0' : 'rgba(136,153,187,0.9)';
        ctx.font = `500 ${Math.max(9, barW * 0.6)}px system-ui`;
        ctx.textAlign = 'center';
        ctx.fillText(values[i].toFixed(1), x + barW / 2, y - 3);
      }

      // Day label
      ctx.fillStyle = 'rgba(74,90,122,0.9)';
      ctx.font      = `500 10px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText(label, x + barW / 2, H - padB + 14);
    });
  }

  // ─── Public ────────────────────────────────────────────────────────────

  function render(activities, period = 'week') {
    _activities    = activities;
    _currentPeriod = period;

    const filtered = _filterByPeriod(activities, period);
    const agg      = _aggregate(filtered);
    const prs      = _personalRecords(activities); // PRs always from all-time
    const daily    = _buildDailyData(filtered, period);

    // Summary
    const totalH = Math.floor(agg.totalMs / 3600000);
    const totalM = Math.floor((agg.totalMs % 3600000) / 60000);

    _set('stat-total-dist',  agg.totalDistKm.toFixed(1));
    _set('stat-total-acts',  agg.count);
    _set('stat-total-time',  `${totalH}h ${totalM}m`);

    // PRs
    _set('pr-longest',      prs.longest?.totalDistM
      ? `${(prs.longest.totalDistM/1000).toFixed(2)} km` : '--');
    _set('pr-best-pace',    prs.fastestPace?.elapsedMs
      ? _formatPace(prs.fastestPace.elapsedMs / ((prs.fastestPace.totalDistM||1)/1000)) : '--');
    _set('pr-longest-time', prs.longestTime?.elapsedMs
      ? _formatDuration(prs.longestTime.elapsedMs) : '--');
    _set('pr-most-active',  prs.mostActiveDay ? prs.mostActiveDay[0] : '--');

    // Chart
    setTimeout(() => _drawChart('weekly-chart', daily), 50);
  }

  function _set(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function _formatPace(secPerKm) {
    const m = Math.floor(secPerKm / 60);
    const s = Math.round(secPerKm % 60);
    return `${m}:${String(s).padStart(2,'0')}/km`;
  }

  function _formatDuration(ms) {
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`;
  }

  return { render };
})();
