/**
 * map.js — Leaflet map controller for WalkTracker Pro
 *
 * Manages:
 *  - Map initialization (light/dark tile layers)
 *  - Live route polyline drawing
 *  - Start / end / km markers
 *  - Static replay of saved routes (for history modal)
 */

const MapCtrl = (() => {
  // ─── State ────────────────────────────────────────────────────────────────
  let _map          = null;
  let _routeLine    = null;   // live tracking polyline
  let _userMarker   = null;   // pulsing current-location marker
  let _startMarker  = null;
  let _endMarker    = null;
  let _kmMarkers    = [];
  let _isDark       = true;

  let _tileLight = null;
  let _tileDark  = null;

  // km marker accumulator
  let _lastKmMarkerAt = 0;    // total distance (metres) at last km label placed

  // ─── Tile URL templates ────────────────────────────────────────────────────
  const TILES = {
    light: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    dark:  'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', // same source, CSS-inverted
  };

  // ─── Initialization ───────────────────────────────────────────────────────

  function init(containerId) {
    _map = L.map(containerId, {
      zoomControl:       false,
      attributionControl: false,
      preferCanvas:      true,    // faster rendering of many polyline points
    });

    _tileLight = L.tileLayer(TILES.light, { maxZoom: 19 });
    _tileDark  = L.tileLayer(TILES.dark,  { maxZoom: 19 });

    _tileDark.addTo(_map);
    _map.getContainer().classList.add('map-dark');
    _isDark = true;

    _map.setView([12.9716, 77.5946], 15);

    // Kick-off user position immediately
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => _map.setView([pos.coords.latitude, pos.coords.longitude], 16),
        () => {},
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }

    return _map;
  }

  function initModal(containerId) {
    const modalMap = L.map(containerId, {
      zoomControl:       true,
      attributionControl: false,
      preferCanvas:      true,
    });
    L.tileLayer(TILES.dark, { maxZoom: 19 }).addTo(modalMap);
    modalMap.getContainer().classList.add('map-dark');
    return modalMap;
  }

  // ─── Live Tracking ────────────────────────────────────────────────────────

  function startTracking() {
    _clearTrackLayers();
    _lastKmMarkerAt = 0;

    _routeLine = L.polyline([], {
      color:     '#00e5a0',
      weight:    4,
      opacity:   0.92,
      lineJoin:  'round',
      lineCap:   'round',
    }).addTo(_map);
  }

  /**
   * Add a new filtered GPS point to the live route.
   * @param {number} lat
   * @param {number} lon
   * @param {number} totalDistM  running total in metres (for km label placement)
   */
  function addPoint(lat, lon, totalDistM) {
    if (!_routeLine) return;

    _routeLine.addLatLng([lat, lon]);

    // Place/update start marker
    if (!_startMarker) {
      _startMarker = _makeMarker(lat, lon, '🟢', 'start-marker-icon').addTo(_map);
    }

    // Pan map to follow user
    _map.panTo([lat, lon], { animate: true, duration: 0.5 });

    // Update live user dot
    if (_userMarker) {
      _userMarker.setLatLng([lat, lon]);
    } else {
      _userMarker = L.circleMarker([lat, lon], {
        radius:      8,
        fillColor:   '#00e5a0',
        color:       '#0a0e1a',
        weight:      2.5,
        fillOpacity: 1,
        className:   'user-dot',
      }).addTo(_map);
    }

    // Place km markers
    const km = Math.floor(totalDistM / 1000);
    if (km > 0 && totalDistM - _lastKmMarkerAt >= 1000) {
      _placeKmMarker(lat, lon, km);
      _lastKmMarkerAt = totalDistM;
    }
  }

  function finishTracking(lat, lon) {
    if (_userMarker) { _map.removeLayer(_userMarker); _userMarker = null; }
    if (lat != null) {
      _endMarker = _makeMarker(lat, lon, '🔴', 'end-marker-icon').addTo(_map);
      if (_routeLine) {
        const bounds = _routeLine.getBounds();
        if (bounds.isValid()) _map.fitBounds(bounds, { padding: [40, 40] });
      }
    }
  }

  function clearTracking() {
    _clearTrackLayers();
  }

  // ─── History / Modal Route ────────────────────────────────────────────────

  /**
   * Draw a saved route on a given Leaflet map instance.
   * @param {object} modalMap  Leaflet map (from initModal)
   * @param {Array}  points    [{lat,lon}]
   */
  function drawSavedRoute(modalMap, points) {
    if (!points || points.length < 2) return;

    const line = L.polyline(points.map(p => [p.lat, p.lon]), {
      color: '#00e5a0', weight: 4, opacity: 0.92,
    }).addTo(modalMap);

    const first = points[0];
    const last  = points[points.length - 1];
    _makeMarker(first.lat, first.lon, '🟢', 'start-marker-icon').addTo(modalMap);
    _makeMarker(last.lat,  last.lon,  '🔴', 'end-marker-icon').addTo(modalMap);

    // Km markers
    let accumulated = 0;
    let lastKm = 0;
    for (let i = 1; i < points.length; i++) {
      accumulated += haversineMetres(points[i-1].lat, points[i-1].lon, points[i].lat, points[i].lon);
      const km = Math.floor(accumulated / 1000);
      if (km > lastKm) {
        const icon = L.divIcon({
          className: '',
          html: `<div class="km-marker">${km}</div>`,
          iconSize:  [26, 26],
          iconAnchor:[13, 13],
        });
        L.marker([points[i].lat, points[i].lon], { icon }).addTo(modalMap);
        lastKm = km;
      }
    }

    const bounds = line.getBounds();
    if (bounds.isValid()) modalMap.fitBounds(bounds, { padding: [40, 40] });
  }

  // ─── Map Controls ─────────────────────────────────────────────────────────

  function recenter(lat, lon) {
    if (_map && lat != null) _map.setView([lat, lon], 17, { animate: true });
  }

  function toggleMapStyle() {
    if (!_map) return;
    if (_isDark) {
      _map.removeLayer(_tileDark);
      _tileLight.addTo(_map);
      _map.getContainer().classList.remove('map-dark');
    } else {
      _map.removeLayer(_tileLight);
      _tileDark.addTo(_map);
      _map.getContainer().classList.add('map-dark');
    }
    _isDark = !_isDark;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function _makeMarker(lat, lon, emoji, cls) {
    const icon = L.divIcon({
      className: '',
      html: `<div class="${cls}">${emoji}</div>`,
      iconSize:  [32, 32],
      iconAnchor:[16, 16],
    });
    return L.marker([lat, lon], { icon });
  }

  function _placeKmMarker(lat, lon, km) {
    const icon = L.divIcon({
      className: '',
      html: `<div class="km-marker">${km}</div>`,
      iconSize:  [26, 26],
      iconAnchor:[13, 13],
    });
    const m = L.marker([lat, lon], { icon }).addTo(_map);
    _kmMarkers.push(m);
  }

  function _clearTrackLayers() {
    if (_routeLine)   { _map?.removeLayer(_routeLine);   _routeLine   = null; }
    if (_startMarker) { _map?.removeLayer(_startMarker); _startMarker = null; }
    if (_endMarker)   { _map?.removeLayer(_endMarker);   _endMarker   = null; }
    if (_userMarker)  { _map?.removeLayer(_userMarker);  _userMarker  = null; }
    _kmMarkers.forEach(m => _map?.removeLayer(m));
    _kmMarkers = [];
  }

  function getMap() { return _map; }

  return {
    init, initModal,
    startTracking, addPoint, finishTracking, clearTracking,
    drawSavedRoute,
    recenter, toggleMapStyle,
    getMap,
  };
})();
