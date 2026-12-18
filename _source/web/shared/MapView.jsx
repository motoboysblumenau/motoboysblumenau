import { useEffect, useRef } from 'preact/hooks';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MAP_STYLE, DEFAULT_CENTER } from './config.js';

function pin(letter, cls) {
  const el = document.createElement('div');
  el.className = `mb-pin ${cls}`;
  el.innerHTML = `<span>${letter}</span>`;
  return el;
}

function courierEl() {
  const el = document.createElement('div');
  el.className = 'mb-courier';
  el.innerHTML = '<div class="mb-courier-pulse"></div><div class="mb-courier-dot">🏍️</div>';
  return el;
}

const EMPTY = { type: 'FeatureCollection', features: [] };
const line = (coords) =>
  coords && coords.length > 1
    ? { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} }
    : EMPTY;

/**
 * pickup / delivery / courier: {lat,lng}
 * route: [[lng,lat]...] coleta → destino
 * leg:   [[lng,lat]...] posição atual → próximo ponto
 * fitKey: muda quando o mapa deve reenquadrar
 */
export function MapView({ pickup, delivery, courier, route, leg, fitKey, className = '' }) {
  const box = useRef(null);
  const map = useRef(null);
  const markers = useRef({});
  const ready = useRef(false);
  const latest = useRef({});
  latest.current = { pickup, delivery, courier, route, leg };

  useEffect(() => {
    const m = new maplibregl.Map({
      container: box.current,
      style: MAP_STYLE,
      center: DEFAULT_CENTER,
      zoom: 11,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('load', () => {
      // Créditos do mapa recolhidos (ícone "i"), para não cobrir a rota
      box.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      m.addSource('route', { type: 'geojson', data: EMPTY });
      m.addSource('leg', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'route-casing', type: 'line', source: 'route', paint: { 'line-color': '#111', 'line-width': 8, 'line-opacity': 0.55 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#f28c1b', 'line-width': 5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'leg', type: 'line', source: 'leg', paint: { 'line-color': '#e52521', 'line-width': 4, 'line-dasharray': [1.5, 1.5] }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      ready.current = true;
      draw(true);
    });
    map.current = m;
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);

  function setMarker(key, point, factory) {
    const m = map.current;
    const existing = markers.current[key];
    if (!point || !Number.isFinite(point.lat)) {
      existing?.remove();
      delete markers.current[key];
      return;
    }
    if (existing) existing.setLngLat([point.lng, point.lat]);
    else markers.current[key] = new maplibregl.Marker({ element: factory(), anchor: key === 'courier' ? 'center' : 'bottom' })
      .setLngLat([point.lng, point.lat])
      .addTo(m);
  }

  function draw(fit) {
    const m = map.current;
    if (!m || !ready.current) return;
    const { pickup, delivery, courier, route, leg } = latest.current;
    setMarker('pickup', pickup, () => pin('C', 'mb-pin-pickup'));
    setMarker('delivery', delivery, () => pin('E', 'mb-pin-delivery'));
    setMarker('courier', courier, courierEl);
    m.getSource('route')?.setData(line(route));
    m.getSource('leg')?.setData(line(leg));
    if (fit) {
      const pts = [pickup, delivery, courier].filter((p) => p && Number.isFinite(p.lat));
      (route || []).forEach(([lng, lat]) => pts.push({ lat, lng }));
      if (pts.length === 1) m.jumpTo({ center: [pts[0].lng, pts[0].lat], zoom: 14 });
      else if (pts.length > 1) {
        const b = new maplibregl.LngLatBounds();
        pts.forEach((p) => b.extend([p.lng, p.lat]));
        m.fitBounds(b, { padding: 48, maxZoom: 15, duration: 0 });
      }
    }
  }

  useEffect(() => { draw(false); }, [pickup?.lat, pickup?.lng, delivery?.lat, delivery?.lng, courier?.lat, courier?.lng, route, leg]);
  useEffect(() => { draw(true); }, [fitKey]);

  return <div ref={box} class={`mb-map ${className}`} />;
}
