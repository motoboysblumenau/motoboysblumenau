// Ponte com o Android (objeto window.MBNative injetado pelo APK).
// No navegador comum tudo tem um substituto, para testar no PC.
import { updateCourierLocation } from '@shared/deliveries.js';

const N = typeof window !== 'undefined' ? window.MBNative : null;
export const isNative = !!N;

export function navApp() {
  return localStorage.getItem('mb-nav-app') || 'google';
}
export function setNavApp(v) {
  localStorage.setItem('mb-nav-app', v);
}

export function openGps(point, label) {
  const app = navApp();
  if (N) {
    N.openNavigation(point.lat, point.lng, label || '', app);
    return;
  }
  const url = app === 'waze'
    ? `https://waze.com/ul?ll=${point.lat},${point.lng}&navigate=yes`
    : `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${point.lat},${point.lng}`;
  window.open(url, '_blank');
}

// GPS pelo endereço escrito (o Google/Waze acham o número da casa melhor).
export function openGpsQuery(query, point) {
  const app = navApp();
  if (N?.openNavigationQuery) { N.openNavigationQuery(query, app); return; }
  if (!query && point) { openGps(point); return; }
  const q = encodeURIComponent(query);
  window.open(app === 'waze' ? `https://waze.com/ul?q=${q}&navigate=yes` : `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${q}`, '_blank');
}

export function vibrate(pattern = [400, 200, 400]) {
  try {
    if (N?.vibrate) N.vibrate(pattern.join(','));
    else navigator.vibrate?.(pattern);
  } catch { /* sem vibração */ }
}

// Lê o texto de uma foto. No APK usa o ML Kit (dentro do celular). No navegador não há leitor.
export const canReadText = !!N?.recognizeText;
const ocrWaiting = new Map();
if (typeof window !== 'undefined') {
  window.__mbOcrDone = (id, text, error) => {
    const p = ocrWaiting.get(id);
    ocrWaiting.delete(id);
    if (!p) return;
    if (error) p.reject(new Error(error)); else p.resolve(text || '');
  };
}
export function readText(dataUrl) {
  if (!canReadText) return Promise.reject(new Error('Leitura automática só funciona no app do celular'));
  return new Promise((resolve, reject) => {
    const id = `ocr${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    ocrWaiting.set(id, { resolve, reject });
    setTimeout(() => { if (ocrWaiting.delete(id)) reject(new Error('A leitura demorou demais')); }, 20000);
    N.recognizeText(dataUrl, id);
  });
}

// Aviso de chegada no cliente (aba Fixo). No APK vira notificação que aparece por cima do Maps/Waze.
// arrival: { id, points: [[lat,lng]...], radius, title, text } ou null para desligar.
// Com o app aberto, a própria aba Fixo detecta a chegada pela posição.
export function setArrivalAlert(arrival) {
  try { N?.setArrivalAlert?.(arrival ? JSON.stringify(arrival) : ''); } catch { /* sem nativo */ }
}

export async function share({ title, text, url }) {
  const full = `${text}\n${url}`;
  if (N) { N.share(full); return; }
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch { /* cancelado */ } }
  await navigator.clipboard?.writeText(full);
  alert('Link copiado:\n' + url);
}

export function deviceModel() {
  try { return N?.deviceModel() || navigator.userAgent.slice(0, 80); } catch { return 'Android'; }
}
export function appVersion() {
  try { return N?.appVersion() || 'web'; } catch { return 'web'; }
}

export function requestPermissions() {
  try { N?.requestPermissions(); } catch { /* sem nativo */ }
}

/* ---------- Posição atual ---------- */
let last = null;
const listeners = new Set();
let watchId = null;

function emit(p) {
  last = p;
  listeners.forEach((fn) => fn(p));
}

export function startPositionWatch() {
  if (watchId !== null || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition(
    (pos) => emit({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      heading: pos.coords.heading,
      speed: pos.coords.speed,
      t: Date.now(),
    }),
    () => {},
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
}

export function onPosition(fn) {
  listeners.add(fn);
  if (last) fn(last);
  return () => listeners.delete(fn);
}

export function getMyPosition() {
  if (last && Date.now() - (last.t || 0) < 60000) return Promise.resolve(last);
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => { const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, t: Date.now() }; emit(p); resolve(p); },
      reject,
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

/* ---------- Compartilhamento de localização com o cliente ---------- */
// O Android roda um serviço em primeiro plano que continua enviando a posição
// com a tela desligada. No navegador, enviamos pela própria página.
let currentKey = '';
let webTimer = null;

export function syncLiveTracking(tokens, user, firebaseConfig) {
  const key = [...tokens].sort().join(',');
  if (key === currentKey) return;
  currentKey = key;
  if (N) {
    if (!tokens.length) { N.stopTracking(); return; }
    N.startTracking(JSON.stringify({
      tokens,
      refreshToken: user.refreshToken,
      apiKey: firebaseConfig.apiKey,
      projectId: firebaseConfig.projectId,
    }));
    return;
  }
  clearInterval(webTimer);
  if (!tokens.length) return;
  const send = () => {
    if (!last) return;
    tokens.forEach((t) => updateCourierLocation(t, last).catch(() => {}));
  };
  send();
  webTimer = setInterval(send, 10000);
}

export function isTrackingActive() {
  try { return N ? N.isTracking() : !!currentKey; } catch { return false; }
}
