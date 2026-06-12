/**
 * export.js — Activity export to GPX, GeoJSON, KML
 *
 * All exports use filtered GPS points for clean output.
 */

const Exporter = (() => {

  /** Trigger browser file download */
  function _download(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  function _safeDate(ts) {
    return new Date(ts).toISOString();
  }

  /** ── GPX ─────────────────────────────────────────────────────────────── */
  function toGPX(activity) {
    const pts = activity.filtPoints || [];
    const trkpts = pts.map(p => {
      const ele  = p.altitude != null ? `<ele>${p.altitude.toFixed(1)}</ele>` : '';
      const time = `<time>${_safeDate(p.ts)}</time>`;
      return `    <trkpt lat="${p.lat.toFixed(8)}" lon="${p.lon.toFixed(8)}">${ele}${time}</trkpt>`;
    }).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="WalkTracker Pro"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${activity.name || 'Activity'}</name>
    <time>${_safeDate(activity.startTime)}</time>
  </metadata>
  <trk>
    <name>${activity.name || 'Activity'}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

    _download(`${_fileName(activity)}.gpx`, xml, 'application/gpx+xml');
  }

  /** ── GeoJSON ─────────────────────────────────────────────────────────── */
  function toGeoJSON(activity) {
    const pts = activity.filtPoints || [];
    const coords = pts.map(p => [p.lon, p.lat]);

    const geojson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: {
            name:       activity.name || 'Activity',
            startTime:  _safeDate(activity.startTime),
            distanceKm: (activity.totalDistM / 1000).toFixed(3),
            durationMs: activity.elapsedMs,
            avgPace:    activity.avgPace || null,
          },
        },
      ],
    };

    _download(`${_fileName(activity)}.geojson`, JSON.stringify(geojson, null, 2), 'application/json');
  }

  /** ── KML ─────────────────────────────────────────────────────────────── */
  function toKML(activity) {
    const pts = activity.filtPoints || [];
    const coords = pts.map(p => `${p.lon.toFixed(8)},${p.lat.toFixed(8)},0`).join('\n          ');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${activity.name || 'Activity'}</name>
    <Style id="trackStyle">
      <LineStyle><color>ff00e5a0</color><width>4</width></LineStyle>
    </Style>
    <Placemark>
      <name>${activity.name || 'Activity'}</name>
      <description>Distance: ${(activity.totalDistM/1000).toFixed(2)} km</description>
      <styleUrl>#trackStyle</styleUrl>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>
          ${coords}
        </coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;

    _download(`${_fileName(activity)}.kml`, kml, 'application/vnd.google-earth.kml+xml');
  }

  function _fileName(activity) {
    const d = new Date(activity.startTime);
    const ds = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    return `walktracker-${ds}`;
  }

  return { toGPX, toGeoJSON, toKML };
})();
