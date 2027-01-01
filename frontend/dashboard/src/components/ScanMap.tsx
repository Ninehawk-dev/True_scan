import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatCoords, formatDateTime } from '../lib/format';
import { useTheme } from '../lib/theme';
import type { MapPoint } from '../lib/types';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Scan pins on OpenStreetMap: green for matched, red for not matched. */
export default function ScanMap({ points, short = false, showAccuracy = false }: { points: MapPoint[]; short?: boolean; showAccuracy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const signature = points.map((p) => `${p.lat},${p.lng},${p.genuine ? 1 : 0},${p.accuracy_m ?? ''}`).join('|');
  const pointsRef = useRef(points);
  pointsRef.current = points;
  // Pin colours are read from the theme tokens when the map is drawn, so redraw when the theme changes.
  const { resolved } = useTheme();
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;

  useEffect(() => {
    const el = ref.current;
    // The popups are plain HTML, so their links are followed here, without loading the whole app again.
    const follow = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[data-scans]') : null;
      if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      go.current(link.pathname + link.search);
    };
    const current = pointsRef.current;
    if (!el || current.length === 0) return;
    const map = L.map(el, { scrollWheelZoom: false });
    el.addEventListener('click', follow);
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
          p.serial && !short ? `<a data-scans href="/brand/scans?q=${encodeURIComponent(p.serial)}"><b>${escapeHtml(p.serial)}</b></a>` : `<b>${escapeHtml(p.serial ?? 'Label')}</b>`,
          p.genuine ? 'Matched' : 'Not matched',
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
      el.removeEventListener('click', follow);
      map.remove();
    };
  }, [signature, showAccuracy, resolved, short]);

  if (points.length === 0) {
    return (
      <div className={`map${short ? ' short' : ''}`}>
        <div className="map-empty">No scans with a shared location yet. Shoppers are asked to share their location on every scan.</div>
      </div>
    );
  }
  return <div ref={ref} className={`map${short ? ' short' : ''}`} role="region" aria-label="Map of scan locations" />;
}
