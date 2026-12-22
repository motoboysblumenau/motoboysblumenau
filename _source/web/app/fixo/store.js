// Dados da aba Fixo: ficam só neste celular (não usam o Firebase nem a cota gratuita).
import { useEffect, useState } from 'preact/hooks';

const KEY = 'mb-fixo-v1';
const empty = () => ({ restaurants: [], shift: null, history: [] });

function load() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return empty(); }
}

let state = load();
const subs = new Set();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Sem espaço: descarta fotos das comandas já entregues e tenta de novo
    state.shift?.orders.forEach((o) => { if (o.status !== 'bau') delete o.photo; });
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* segue só em memória */ }
  }
  subs.forEach((fn) => fn(state));
}

export function useFixo() {
  const [s, setS] = useState(state);
  useEffect(() => { const fn = (v) => setS({ ...v }); subs.add(fn); return () => subs.delete(fn); }, []);
  return s;
}

export const getFixo = () => state;

export function update(fn) {
  const next = JSON.parse(JSON.stringify(state));
  fn(next);
  state = next;
  save();
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function startShift(restaurant, returnComanda) {
  update((s) => {
    const name = restaurant.trim();
    s.restaurants = [name, ...s.restaurants.filter((r) => r.toLowerCase() !== name.toLowerCase())].slice(0, 8);
    s.shift = { id: uid(), restaurant: name, returnComanda, startedAt: new Date().toISOString(), home: null, orders: [], phase: 'montando', route: [], arrivedId: null };
  });
}

export function shiftTotals(orders) {
  const done = orders.filter((o) => o.status === 'entregue');
  const sum = (pay) => done.filter((o) => o.payment === pay).reduce((t, o) => t + (Number(o.amount) || 0), 0);
  return { count: done.length, cash: sum('dinheiro'), card: sum('maquininha'), paid: done.filter((o) => o.payment === 'pago').length };
}

export function endShift() {
  update((s) => {
    if (!s.shift) return;
    const t = shiftTotals(s.shift.orders);
    if (t.count) {
      s.history = [{ id: s.shift.id, restaurant: s.shift.restaurant, startedAt: s.shift.startedAt, endedAt: new Date().toISOString(), ...t }, ...s.history].slice(0, 60);
    }
    s.shift = null;
  });
}
