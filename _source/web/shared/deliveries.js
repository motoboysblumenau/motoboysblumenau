// Operações de entregas no Firestore.
//
// deliveries/{protocolo}  → dados completos (somente admin / app aprovado)
// tracking/{token}        → dados públicos do rastreio (quem tem o link vê)
// tracking/{token}/photos/{coleta|entrega} → fotos (base64 comprimido)
import {
  collection, doc, onSnapshot, orderBy, query, limit, writeBatch, setDoc, updateDoc, getDoc,
} from 'firebase/firestore';
import { db } from './firebase.js';
import { BRAND } from './config.js';
import { LEGACY_STATUS, stageOf } from './stages.js';
import { route, pickupPoint, deliveryPoint, suggestedPrice } from './geo.js';
import { firstName, shortAddress } from './format.js';

const nowIso = () => new Date().toISOString();

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeToken(size = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function makeProtocol() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `MB${ymd}${String(Math.floor(1000 + Math.random() * 9000))}`;
}

export function watchDeliveries(onData, onError) {
  const q = query(collection(db, 'deliveries'), orderBy('createdAt', 'desc'), limit(300));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError,
  );
}

export function watchDelivery(id, onData, onError) {
  return onSnapshot(doc(db, 'deliveries', id), (snap) => onData(snap.exists() ? { ...snap.data(), id: snap.id } : null), onError);
}

export function watchTracking(token, onData, onError) {
  return onSnapshot(doc(db, 'tracking', token), (snap) => onData(snap.exists() ? snap.data() : null), onError);
}

export function watchPhoto(token, kind, onData) {
  return onSnapshot(doc(db, 'tracking', token, 'photos', kind), (snap) => onData(snap.exists() ? snap.data() : null), () => onData(null));
}

// Dados públicos (sem telefone, sem preço)
function trackingData(d) {
  return {
    protocol: d.protocol || d.id,
    stage: stageOf(d),
    stageTimes: d.stageTimes || {},
    customerFirstName: firstName(d.customerName),
    courierName: d.assignedMotoboyName || BRAND.courierName,
    pickup: { label: shortAddress(d.pickupAddress), lat: d.pickupLat ?? null, lng: d.pickupLon ?? null },
    delivery: { label: shortAddress(d.deliveryAddress), lat: d.deliveryLat ?? null, lng: d.deliveryLon ?? null },
    routeGeometry: d.routeGeometry || '',
    distanceKm: d.distanceKm ?? null,
    estimatedTime: d.estimatedTime ?? null,
    photos: d.photos || {},
    updatedAt: nowIso(),
  };
}

async function ensureRoute(d) {
  if (d.routeGeometry) return {};
  const a = pickupPoint(d);
  const b = deliveryPoint(d);
  if (!a || !b) return {};
  try {
    const r = await route([a, b]);
    return {
      routeGeometry: r.geometry,
      distanceKm: d.distanceKm || r.distanceKm,
      estimatedTime: d.estimatedTime || r.durationMin,
    };
  } catch {
    return {};
  }
}

// Cria uma entrega manual (WhatsApp etc.) já com rota gerada.
export async function createDelivery(form, source) {
  const id = makeProtocol();
  const token = makeToken();
  const at = nowIso();
  const base = {
    id,
    protocol: id,
    customerName: form.customerName.trim(),
    phone: form.phone.trim(),
    pickupAddress: form.pickup.label,
    pickupNumber: form.pickupNumber || '',
    pickupComplement: form.pickupComplement || '',
    pickupLat: form.pickup.lat,
    pickupLon: form.pickup.lng,
    deliveryAddress: form.delivery.label,
    deliveryNumber: form.deliveryNumber || '',
    deliveryComplement: form.deliveryComplement || '',
    deliveryLat: form.delivery.lat,
    deliveryLon: form.delivery.lng,
    notes: form.notes || '',
    distanceKm: form.distanceKm ?? null,
    estimatedTime: form.estimatedTime ?? null,
    estimatedPrice: Number(form.price) || suggestedPrice(form.distanceKm),
    routeGeometry: form.routeGeometry || '',
    routeProvider: 'OSRM/OpenStreetMap',
    requestedBy: source,
    source,
    stage: 'rota',
    status: LEGACY_STATUS.rota,
    stageTimes: { novo: at, rota: at },
    trackingToken: token,
    assignedMotoboyName: BRAND.courierName,
    photos: {},
    createdAt: at,
    updatedAt: at,
  };
  const extra = await ensureRoute(base);
  const data = { ...base, ...extra };
  const batch = writeBatch(db);
  batch.set(doc(db, 'deliveries', id), data);
  batch.set(doc(db, 'tracking', token), { ...trackingData(data), active: true });
  await batch.commit();
  return data;
}

export async function updateDelivery(d, fields) {
  const merged = { ...d, ...fields, updatedAt: nowIso() };
  const extra = fields.pickupLat !== undefined || fields.deliveryLat !== undefined ? await ensureRoute({ ...merged, routeGeometry: '' }) : {};
  const final = { ...fields, ...extra, updatedAt: merged.updatedAt };
  const batch = writeBatch(db);
  batch.update(doc(db, 'deliveries', d.id), final);
  if (d.trackingToken) batch.set(doc(db, 'tracking', d.trackingToken), trackingData({ ...merged, ...extra }), { merge: true });
  await batch.commit();
}

// Aceita um orçamento do site: gera rota + link de rastreio.
export async function acceptDelivery(d) {
  const at = nowIso();
  const token = d.trackingToken || makeToken();
  const extra = await ensureRoute(d);
  const stageTimes = { ...(d.stageTimes || {}), novo: d.stageTimes?.novo || d.createdAt || at, rota: at };
  const fields = {
    ...extra,
    stage: 'rota',
    status: LEGACY_STATUS.rota,
    stageTimes,
    trackingToken: token,
    assignedMotoboyName: d.assignedMotoboyName || BRAND.courierName,
    updatedAt: at,
  };
  const merged = { ...d, ...fields };
  const batch = writeBatch(db);
  batch.update(doc(db, 'deliveries', d.id), fields);
  batch.set(doc(db, 'tracking', token), { ...trackingData(merged), active: true });
  await batch.commit();
  return merged;
}

export async function setStage(d, stage) {
  const at = nowIso();
  const stageTimes = { ...(d.stageTimes || {}), [stage]: at };
  const fields = { stage, status: LEGACY_STATUS[stage], stageTimes, updatedAt: at };
  if (stage === 'cancelado') fields.canceledAt = at;
  if (stage === 'entregue') fields.finishedAt = at;
  if (stage === 'em_rota') fields.pickedUpAt = at;
  const batch = writeBatch(db);
  batch.update(doc(db, 'deliveries', d.id), fields);
  if (d.trackingToken) {
    batch.set(
      doc(db, 'tracking', d.trackingToken),
      { stage, stageTimes, updatedAt: at, active: !['entregue', 'cancelado'].includes(stage) },
      { merge: true },
    );
  }
  await batch.commit();
  return { ...d, ...fields };
}

export async function savePhoto(d, kind, dataUrl, position) {
  if (!d.trackingToken) throw new Error('Gere a rota antes de enviar fotos.');
  const at = nowIso();
  await setDoc(doc(db, 'tracking', d.trackingToken, 'photos', kind), {
    dataUrl,
    at,
    lat: position?.lat ?? null,
    lng: position?.lng ?? null,
  });
  const photos = { ...(d.photos || {}), [kind]: at };
  const batch = writeBatch(db);
  batch.update(doc(db, 'deliveries', d.id), { photos, updatedAt: at });
  batch.set(doc(db, 'tracking', d.trackingToken), { photos, updatedAt: at }, { merge: true });
  await batch.commit();
  return { ...d, photos };
}

export async function getPhoto(token, kind) {
  const snap = await getDoc(doc(db, 'tracking', token, 'photos', kind));
  return snap.exists() ? snap.data() : null;
}

export async function updateCourierLocation(token, pos) {
  await updateDoc(doc(db, 'tracking', token), {
    courier: {
      lat: pos.lat,
      lng: pos.lng,
      heading: pos.heading ?? null,
      speed: pos.speed ?? null,
      accuracy: pos.accuracy ?? null,
      at: nowIso(),
    },
  });
}
