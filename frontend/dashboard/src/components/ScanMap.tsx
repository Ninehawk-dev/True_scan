import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { formatCoords, formatDateTime } from '../lib/format';
import { useTheme } from '../lib/theme';
import type { MapPoint } from '../lib/types';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Scan pins on OpenStreetMap: green for genuine, red for could not verify. */
export default function ScanMap({ points, short = false, showAccuracy = false }: { points: MapPoint[]; short?: boolean; showAccuracy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const signature = points.map((p) => `${p.lat},${p.lng},${p.genuine ? 1 : 0},${p.accuracy_m ?? ''}`).join('|');
  const pointsRef = useRef(points);
  pointsRef.current = points;
  // Pin colours are read from the theme tokens when the map is drawn, so redraw when the theme changes.
  const { resolved } = useTheme();

  useEffect(() => {
    const el = ref.current;
    const current = pointsRef.current;
    if (!el || current.length === 0) return;
    const map = L.map(el, { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    const ok = token('--ok', '#1e7f4f');
    const bad = token('--bad', '#b8322a');
    const markers = current.map((p) => {
      const color = p.genuine ? ok : bad;
      if (showAccuracy && p.accuracy_m) {
        L.circle([p.lat, p.lng], { radius: p.accuracy_m, color, weight: 1, fillOpacity: 0.12 }).addTo(map);
      }
      return L.circleMarker([p.lat, p.lng], { radius: 7, color: '#ffffff', weight: 2, fillColor: color, fillOpacity: 0.95 }).bindPopup(
        [
          `<b>${escapeHtml(p.serial ?? 'Label')}</b>`,
          p.genuine ? 'Genuine' : 'Could not verify',
          p.created_at ? escapeHtml(formatDateTime(p.created_at)) : '',
          escapeHtml(formatCoords(p.lat, p.lng, p.accuracy_m)),
        ]
          .filter(Boolean)
          .join('<br>'),
      );
    });
    const group = L.featureGroup(markers).addTo(map);
    const first = current[0];
    if (current.length === 1 && first) map.setView([first.lat, first.lng], 15);
    else map.fitBounds(group.getBounds(), { padding: [28, 28], maxZoom: 14 });
    return () => {
      map.remove();
    };
  }, [signature, showAccuracy, resolved]);

  if (points.length === 0) {
    return (
      <div className={`map${short ? ' short' : ''}`}>
        <div className="map-empty">No scans with a shared location yet. Shoppers are asked to share their location on every scan.</div>
      </div>
    );
  }
  return <div ref={ref} className={`map${short ? ' short' : ''}`} role="region" aria-label="Map of scan locations" />;
}
