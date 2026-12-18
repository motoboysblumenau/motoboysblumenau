export const brl = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const km = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`;

export const minutes = (v) => {
  const m = Math.round(Number(v || 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
};

export const time = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

export const dateTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '';

export const onlyDigits = (v) => String(v || '').replace(/\D/g, '');

export function whatsappLink(phone, text = '') {
  let d = onlyDigits(phone);
  if (d && !d.startsWith('55')) d = `55${d}`;
  return `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

export function fullAddress(address, number, complement) {
  const base = String(address || '').trim();
  const n = String(number || '').trim();
  const c = String(complement || '').trim();
  return [n ? `${base}, nº ${n}` : base, c].filter(Boolean).join(' · ');
}

// Endereço curto: "Rua X, Bairro, Cidade" a partir do texto completo do Nominatim
export function shortAddress(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  const cleaned = parts.filter((p) => !/^(brasil|região|\d{5}-?\d{3}$|santa catarina)/i.test(p));
  return cleaned.slice(0, 3).join(', ');
}

export function timeAgo(iso) {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}
