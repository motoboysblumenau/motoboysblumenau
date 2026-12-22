import { PRICING } from './config.js';

// Busca de endereços: Nominatim (OpenStreetMap), gratuito.
// Prioriza a região de Blumenau, mas aceita qualquer lugar do Brasil.
export async function searchAddress(query, signal) {
  const q = String(query || '').trim();
  if (q.length < 4) return [];
  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    addressdetails: '1',
    countrycodes: 'br',
    limit: '6',
    'accept-language': 'pt-BR',
    viewbox: '-49.35,-26.6,-48.75,-27.15',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { signal });
  if (!res.ok) throw new Error('Falha na busca de endereço');
  const data = await res.json();
  return data.map((item) => ({
    label: item.display_name,
    lat: Number(item.lat),
    lng: Number(item.lon),
    number: item.address?.house_number || '',
  }));
}

export async function reverseGeocode(lat, lng) {
  const params = new URLSearchParams({ lat, lon: lng, format: 'jsonv2', 'accept-language': 'pt-BR' });
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`);
  if (!res.ok) return null;
  const item = await res.json();
  return { label: item.display_name, lat, lng, number: item.address?.house_number || '' };
}

// Localiza um endereço já separado em partes (comanda). precise=true quando achou o número da casa.
export async function geocodeParts({ street, number, district, city }, signal) {
  const base = { format: 'jsonv2', addressdetails: '1', countrycodes: 'br', limit: '1', 'accept-language': 'pt-BR' };
  const tryOne = async (extra, precise) => {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ ...base, ...extra })}`, { signal });
    if (!res.ok) return null;
    const [it] = await res.json();
    if (!it) return null;
    const hit = precise && !!it.address?.house_number;
    return { label: it.display_name, lat: Number(it.lat), lng: Number(it.lon), precise: hit };
  };
  const c = city || 'Blumenau';
  if (street && number) {
    const r = await tryOne({ street: `${number} ${street}`, city: c, state: 'Santa Catarina' }, true);
    if (r) return r;
  }
  if (street) {
    const r = await tryOne({ street, city: c, state: 'Santa Catarina' }, false);
    if (r) return r;
    const q = [street, district, c, 'SC'].filter(Boolean).join(', ');
    const r2 = await tryOne({ q, viewbox: '-49.35,-26.6,-48.75,-27.15' }, false);
    if (r2) return r2;
  }
  return null;
}

// Pontos ao longo da rua inteira (todos os trechos com esse nome na cidade), a cada ~40 m.
// Usado para o aviso "entrou na rua do cliente" quando o mapa não tem o número da casa.
export async function streetPoints({ street, city }, signal) {
  if (!street) return [];
  const params = new URLSearchParams({
    street, city: city || 'Blumenau', state: 'Santa Catarina', countrycodes: 'br', format: 'jsonv2', polygon_geojson: '1', limit: '15',
  });
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { signal });
    if (!res.ok) return [];
    const items = await res.json();
    const lines = [];
    items.filter((it) => it.category === 'highway' || it.class === 'highway').forEach((it) => {
      const g = it.geojson;
      if (g?.type === 'LineString') lines.push(g.coordinates);
      if (g?.type === 'MultiLineString') lines.push(...g.coordinates);
    });
    const pts = [];
    lines.forEach((line) => {
      for (let i = 0; i < line.length; i++) {
        const [lng, lat] = line[i];
        pts.push([lat, lng]);
        const nx = line[i + 1];
        if (!nx) continue;
        const d = distanceMeters({ lat, lng }, { lat: nx[1], lng: nx[0] });
        const steps = Math.floor(d / 40);
        for (let s = 1; s < steps; s++) pts.push([lat + ((nx[1] - lat) * s) / steps, lng + ((nx[0] - lng) * s) / steps]);
      }
    });
    const step = Math.ceil(pts.length / 400) || 1;
    return pts.filter((_, i) => i % step === 0).map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
  } catch { return []; }
}

// Tempo de moto entre todos os pontos (OSRM table). Retorna matriz [i][j] em segundos, ou null.
export async function travelTimes(points) {
  if (points.length < 2) return null;
  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  try {
    const res = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.durations || null;
  } catch { return null; }
}

// Rotas: OSRM público (OpenStreetMap), gratuito.
// points: [{lat,lng}, ...] → { distanceKm, durationMin, geometry (polyline), coords [[lng,lat]...] }
export async function route(points) {
  const valid = points.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (valid.length < 2) return null;
  const coords = valid.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const res = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=polyline`,
  );
  if (!res.ok) throw new Error('Não foi possível calcular a rota');
  const data = await res.json();
  const r = data.routes?.[0];
  if (!r) throw new Error('Rota não encontrada');
  return {
    distanceKm: Math.round((r.distance / 1000) * 10) / 10,
    durationMin: Math.max(1, Math.round(r.duration / 60)),
    geometry: r.geometry,
    coords: decodePolyline(r.geometry),
  };
}

export function suggestedPrice(distanceKm) {
  const d = Number(distanceKm || 0);
  const fuel = (d / PRICING.kmPerLiter) * PRICING.gasolinePrice;
  const total = fuel + d * PRICING.maintenancePerKm + d * PRICING.operationalPerKm;
  return Math.max(PRICING.minimumPrice, Math.round(total * 10) / 10);
}

export function distanceMeters(a, b) {
  if (!a || !b) return Infinity;
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Polyline (precisão 5) → [[lng, lat], ...]
export function decodePolyline(str) {
  if (!str) return [];
  let index = 0, lat = 0, lng = 0;
  const out = [];
  while (index < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0; result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}

export function pickupPoint(d) {
  return Number.isFinite(d?.pickupLat) ? { lat: d.pickupLat, lng: d.pickupLon } : null;
}
export function deliveryPoint(d) {
  return Number.isFinite(d?.deliveryLat) ? { lat: d.deliveryLat, lng: d.deliveryLon } : null;
}
