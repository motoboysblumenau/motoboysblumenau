// Aba "Fixo": extras em restaurante. Foto da comanda → endereço + pagamento → baú → rota em ordem → volta ao restaurante.
import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '@shared/components.jsx';
import { brl, dateTime, time } from '@shared/format.js';
import { geocodeParts, streetPoints, travelTimes, distanceMeters } from '@shared/geo.js';
import { pickPhoto } from '@shared/photos.js';
import { useFixo, getFixo, update, uid, startShift, endShift, shiftTotals } from './store.js';
import { parseComanda, addressQuery, moneyToNumber } from './parse.js';
import { openGps, openGpsQuery, getMyPosition, readText, canReadText, vibrate, setArrivalAlert } from '../native.js';
import './fixo.css';

const PAY = {
  maquininha: { icon: '💳', label: 'Maquininha' },
  dinheiro: { icon: '💵', label: 'Dinheiro' },
  pago: { icon: '✅', label: 'Já pago' },
};

async function scaleImage(file, maxSide, quality) {
  const bmp = await createImageBitmap(file);
  try {
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally { bmp.close?.(); }
}

const money = (n) => (Number.isFinite(n) && n > 0 ? brl(n) : '—');
const short = (o) => [o.street && o.number ? `${o.street}, ${o.number}` : o.street, o.district].filter(Boolean).join(' · ') || 'Endereço não lido';
// Onde avisar a chegada: na casa (número achado no mapa) ou ao entrar na rua do cliente.
function arrivalZone(o) {
  if (!o.point) return null;
  if (o.point.precise) return { points: [[o.point.lat, o.point.lng]], radius: 120, street: false };
  if (o.streetPts?.length) return { points: o.streetPts, radius: 45, street: true };
  return { points: [[o.point.lat, o.point.lng]], radius: 250, street: true };
}
function inZone(pos, zone) {
  if (!pos || !zone) return false;
  return zone.points.some(([lat, lng]) => distanceMeters(pos, { lat, lng }) <= zone.radius);
}

export function FixoTab({ position }) {
  const s = useFixo();
  const [screen, setScreen] = useState(null); // null | {name:'order', id?} | {name:'arrived'}
  const shift = s.shift;

  // Botão voltar do Android fecha as telas internas primeiro
  useEffect(() => {
    window.__mbFixoBack = () => { if (screen) { setScreen(null); return true; } return false; };
    return () => { window.__mbFixoBack = null; };
  }, [screen]);

  const current = shift?.phase === 'rota' ? shift.orders.find((o) => o.id === shift.route[0]) : null;

  // Aviso de chegada (notificação do Android funciona com o Maps aberto por cima)
  useEffect(() => {
    const zone = current && arrivalZone(current);
    if (!zone) { setArrivalAlert(null); return; }
    const pay = current.payment === 'dinheiro' ? `Receber ${money(current.amount)} em DINHEIRO`
      : current.payment === 'maquininha' ? `Passar ${money(current.amount)} na MAQUININHA` : 'Pedido já pago';
    setArrivalAlert({
      id: current.id,
      points: zone.points,
      radius: zone.radius,
      title: shift.returnComanda ? '⚠️ CHEGANDO — PEGUE A COMANDA DE VOLTA!' : '📍 Chegando no cliente',
      text: `${zone.street ? 'Você entrou na rua do cliente.\n' : ''}${short(current)}\n${pay}${shift.returnComanda ? '\nA comanda volta para o restaurante.' : ''}`,
    });
  }, [current?.id, current?.point?.lat, current?.streetPts?.length]);
  useEffect(() => { if (!shift) setArrivalAlert(null); }, [!!shift]);

  // Com o app aberto: chegou perto → abre o aviso grande sozinho
  useEffect(() => {
    if (!current || shift.arrivedId === current.id || screen) return;
    if (inZone(position, arrivalZone(current))) {
      update((x) => { x.shift.arrivedId = current.id; });
      setScreen({ name: 'arrived' });
    }
  }, [position?.lat, position?.lng, current?.id]);

  if (!shift) return <StartShift restaurants={s.restaurants} history={s.history} />;
  if (screen?.name === 'order') return <OrderForm id={screen.id} photo={screen.photo} onClose={() => setScreen(null)} />;
  if (screen?.name === 'arrived' && current) return <Arrived shift={shift} o={current} onClose={() => setScreen(null)} />;
  if (shift.phase === 'rota' && current) return <OnRoute shift={shift} o={current} onArrive={() => { vibrate([300, 150, 300]); setScreen({ name: 'arrived' }); }} />;
  if (shift.phase === 'voltando') return <GoingBack shift={shift} />;
  return <Loading shift={shift} onAdd={(photo) => setScreen({ name: 'order', photo })} onEdit={(id) => setScreen({ name: 'order', id })} />;
}

/* ---------- Entrar no fixo ---------- */
function StartShift({ restaurants, history }) {
  const [name, setName] = useState(restaurants[0] || '');
  const [ret, setRet] = useState(null);
  const start = () => {
    if (!name.trim()) return toast('Digite o nome do restaurante', true);
    if (ret === null) return toast('Responda se a comanda volta pro restaurante', true);
    startShift(name, ret);
    getMyPosition().then((p) => update((x) => { if (x.shift && !x.shift.home) x.shift.home = { lat: p.lat, lng: p.lng }; })).catch(() => {});
  };
  return (
    <div class="fx">
      <div class="card fx-hero">
        <div class="display" style="font-size:30px;line-height:1">Entrar no fixo</div>
        <p class="small muted" style="margin:6px 0 0">Extra em restaurante: foto da comanda, rota em ordem e volta automática.</p>
      </div>
      <div class="card">
        <div class="field">
          <span>Restaurante</span>
          <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Ex.: Pizzaria do Zé" />
        </div>
        {restaurants.length ? (
          <div class="fx-chips">
            {restaurants.map((r) => <button key={r} class={`chipbtn ${r === name ? 'on' : ''}`} onClick={() => setName(r)}>{r}</button>)}
          </div>
        ) : null}
        <div class="field" style="margin:14px 0 0">
          <span>Precisa devolver a comanda pro restaurante?</span>
          <div class="fx-yesno">
            <button class={ret === true ? 'on yes' : ''} onClick={() => setRet(true)}>Sim, devolvo</button>
            <button class={ret === false ? 'on' : ''} onClick={() => setRet(false)}>Não</button>
          </div>
          {ret ? <div class="small" style="color:var(--yellow);margin-top:6px">Vou te avisar bem grande quando chegar em cada cliente.</div> : null}
        </div>
      </div>
      <button class="btn btn-primary btn-block fx-big" onClick={start}>Começar turno</button>
      {history.length ? (
        <div class="card">
          <strong>Últimos turnos</strong>
          {history.slice(0, 6).map((h) => (
            <div key={h.id} class="fx-hist">
              <div><div>{h.restaurant}</div><div class="small muted">{dateTime(h.startedAt)}</div></div>
              <div style="text-align:right"><div>{h.count} entregas</div><div class="small muted">💵 {brl(h.cash)} · 💳 {brl(h.card)}</div></div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- No restaurante: montando o baú ---------- */
function Loading({ shift, onAdd, onEdit }) {
  const bag = shift.orders.filter((o) => o.status === 'bau');
  const t = shiftTotals(shift.orders);
  const [busy, setBusy] = useState(false);

  async function photo() {
    const file = await pickPhoto();
    if (!file) return;
    setBusy(true);
    try {
      const [ocr, thumb] = await Promise.all([scaleImage(file, 1800, 0.85), scaleImage(file, 900, 0.6)]);
      onAdd({ ocr, thumb });
    } catch { toast('Não consegui abrir a foto', true); } finally { setBusy(false); }
  }

  async function leave() {
    setBusy(true);
    try {
      const start = await getMyPosition().catch(() => shift.home);
      const order = await bestOrder(start || shift.home, bag);
      update((x) => { x.shift.route = order; x.shift.phase = 'rota'; x.shift.arrivedId = null; });
      const first = bag.find((o) => o.id === order[0]);
      toast(`Ordem: ${order.length} entrega(s), da mais perto para a mais longe`);
      setTimeout(() => openGpsQuery(first.query, first.point), 600);
    } finally { setBusy(false); }
  }

  return (
    <div class="fx">
      <ShiftBar shift={shift} />
      <button class="fx-camera" onClick={photo} disabled={busy}>
        <span class="ico">📷</span>
        <span><strong>{busy ? 'Abrindo…' : 'Foto da comanda'}</strong><span class="small">{canReadText ? 'Leio o endereço e o valor sozinho' : 'No navegador: digite o endereço depois da foto'}</span></span>
      </button>
      <button class="btn btn-block" onClick={() => onAdd(null)}>✍️ Digitar endereço sem foto</button>

      <div class="fx-section">No baú <span class="pill">{bag.length}</span></div>
      {!bag.length ? <div class="empty" style="padding:18px"><p>Tire foto das comandas que você vai levar. Depois toque em “Sair para entregar”.</p></div> : null}
      {bag.map((o, i) => (
        <button key={o.id} class="card fx-order" onClick={() => onEdit(o.id)}>
          <span class="num">{i + 1}</span>
          <span class="txt">
            <strong>{short(o)}</strong>
            <span class="small muted">{o.customer || 'Cliente'} {o.point ? (o.point.precise ? '· 📍 localizado' : '· 📍 aproximado') : '· ⚠️ sem mapa'}</span>
          </span>
          <PayTag o={o} />
        </button>
      ))}
      {bag.length ? (
        <button class="btn btn-primary btn-block fx-big" onClick={leave} disabled={busy}>🏍️ Sair para entregar ({bag.length})</button>
      ) : null}

      {t.count ? (
        <div class="card small">
          <strong>Hoje neste turno:</strong> {t.count} entrega(s) · 💵 {brl(t.cash)} em dinheiro · 💳 {brl(t.card)} na maquininha
        </div>
      ) : null}
      <button class="btn btn-block" style="margin-top:8px" onClick={() => { if (confirm('Encerrar o turno no fixo?')) endShift(); }}>Encerrar turno</button>
    </div>
  );
}

function ShiftBar({ shift }) {
  return (
    <div class="fx-shift">
      <div>
        <div class="small" style="opacity:.7">Fixo em</div>
        <div class="display" style="font-size:24px;line-height:1">{shift.restaurant}</div>
      </div>
      {shift.returnComanda ? <span class="fx-flag">COMANDA VOLTA</span> : <span class="fx-flag off">comanda fica</span>}
    </div>
  );
}

function PayTag({ o, big }) {
  const p = PAY[o.payment];
  if (!p) return <span class="paytag warn">pagamento?</span>;
  return <span class={`paytag ${o.payment} ${big ? 'big' : ''}`}>{p.icon} {o.payment === 'pago' ? 'Pago' : money(o.amount)}</span>;
}

/* ---------- Ordem: do mais perto ao mais longe (vizinho mais próximo, tempo real de moto) ---------- */
async function bestOrder(start, orders) {
  const withPt = orders.filter((o) => o.point);
  const noPt = orders.filter((o) => !o.point).map((o) => o.id);
  if (!withPt.length) return noPt;
  if (!start) return [...withPt.map((o) => o.id), ...noPt];
  const pts = [start, ...withPt.map((o) => o.point)];
  const m = await travelTimes(pts);
  const cost = (i, j) => (m?.[i]?.[j] ?? distanceMeters(pts[i], pts[j]) / 8);
  const idx = withPt.map((_, i) => i + 1);
  let best = null;
  if (idx.length <= 8) {
    // Testa todas as ordens: menor tempo total (entregas + volta ao restaurante); no empate, começa pela mais perto.
    const perm = (arr, pre = []) => {
      if (!arr.length) {
        let t = cost(0, pre[0]);
        for (let k = 1; k < pre.length; k++) t += cost(pre[k - 1], pre[k]);
        t += cost(pre[pre.length - 1], 0);
        const first = cost(0, pre[0]);
        if (!best || t < best.t - 30 || (Math.abs(t - best.t) <= 30 && first < best.first)) best = { t, first, order: pre };
        return;
      }
      arr.forEach((v, i) => perm([...arr.slice(0, i), ...arr.slice(i + 1)], [...pre, v]));
    };
    perm(idx);
  } else {
    const left = [...idx];
    const order = [];
    let at = 0;
    while (left.length) { left.sort((a, b) => cost(at, a) - cost(at, b)); at = left.shift(); order.push(at); }
    best = { order };
  }
  return [...best.order.map((i) => withPt[i - 1].id), ...noPt];
}

/* ---------- Nova comanda / editar ---------- */
function OrderForm({ id, photo, onClose }) {
  const existing = id ? getFixo().shift.orders.find((o) => o.id === id) : null;
  const [o, setO] = useState(() => existing || {
    id: uid(), status: 'bau', street: '', number: '', district: '', complement: '', reference: '', city: '', customer: '', phone: '',
    payment: '', amount: '', changeFor: '', photo: photo?.thumb || null, point: null, createdAt: new Date().toISOString(),
  });
  const [reading, setReading] = useState(!!photo?.ocr && canReadText);
  const [locating, setLocating] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [raw, setRaw] = useState('');
  const set = (k) => (e) => setO((v) => ({ ...v, [k]: e.currentTarget.value, ...(['street', 'number', 'district', 'city'].includes(k) ? { point: null } : {}) }));

  // Ponto de volta: onde você estava quando tirou a foto (o restaurante)
  useEffect(() => {
    if (!photo) return;
    getMyPosition().then((p) => update((x) => { if (x.shift) x.shift.home = { lat: p.lat, lng: p.lng }; })).catch(() => {});
  }, []);

  // Lê a comanda
  useEffect(() => {
    if (!photo?.ocr || !canReadText) return;
    readText(photo.ocr).then((text) => {
      setRaw(text);
      const p = parseComanda(text);
      setO((v) => ({
        ...v,
        street: p.street, number: p.number, district: p.district, complement: p.complement, reference: p.reference, city: p.city,
        customer: p.customer, phone: p.phone,
        payment: p.payment === 'pix' ? '' : p.payment,
        amount: p.total ? String(p.total.toFixed(2)).replace('.', ',') : '',
        changeFor: p.changeFor ? String(p.changeFor.toFixed(2)).replace('.', ',') : '',
      }));
      if (!p.street) toast('Não achei o endereço na foto. Digite abaixo.', true);
    }).catch((e) => toast(e.message, true)).finally(() => setReading(false));
  }, []);

  // Localiza no mapa (para ordenar e avisar a chegada)
  useEffect(() => {
    if (reading || !o.street || o.point) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLocating(true);
      try {
        const r = await geocodeParts(o, ctrl.signal);
        if (!r) return;
        const pts = r.precise ? [] : await streetPoints(o, ctrl.signal);
        setO((v) => ({ ...v, point: { lat: r.lat, lng: r.lng, precise: r.precise }, streetPts: pts }));
      } catch { /* sem internet: segue sem mapa */ } finally { setLocating(false); }
    }, 700);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [reading, o.street, o.number, o.district, o.city, !!o.point]);

  function save() {
    if (!o.street.trim()) return toast('Falta o endereço (rua)', true);
    if (!o.payment) return toast('Escolha: maquininha, dinheiro ou já pago', true);
    if (o.payment !== 'pago' && !(moneyToNumber(o.amount) > 0)) return toast('Digite o valor a cobrar', true);
    const item = {
      ...o,
      amount: o.payment === 'pago' ? 0 : moneyToNumber(o.amount),
      changeFor: o.payment === 'dinheiro' ? moneyToNumber(o.changeFor) : null,
      query: addressQuery(o),
    };
    update((x) => {
      const list = x.shift.orders;
      const i = list.findIndex((v) => v.id === item.id);
      if (i >= 0) list[i] = item; else list.push(item);
    });
    toast(existing ? 'Comanda atualizada' : 'No baú ✓');
    onClose();
  }

  function remove() {
    if (!confirm('Tirar esta comanda do baú?')) return;
    update((x) => { x.shift.orders = x.shift.orders.filter((v) => v.id !== o.id); });
    onClose();
  }

  const amount = moneyToNumber(o.amount);
  const change = moneyToNumber(o.changeFor);
  const troco = o.payment === 'dinheiro' && amount && change && change > amount ? change - amount : null;

  return (
    <div class="fx">
      <div class="row" style="align-items:center;gap:10px">
        <button class="icon-btn" onClick={onClose} aria-label="Voltar">←</button>
        <div class="display" style="font-size:24px;flex:1">{existing ? 'Editar comanda' : 'Nova comanda'}</div>
      </div>

      {o.photo ? (
        <button class="fx-thumb" onClick={() => setZoom(true)} type="button">
          <img src={o.photo} alt="Comanda" />
          {reading ? <span class="fx-reading"><span class="spin" /> Lendo comanda…</span> : <span class="fx-reading ok">Toque para ampliar</span>}
        </button>
      ) : null}

      <div class="card">
        <div class="fx-label">📍 Endereço de entrega</div>
        <div class="field"><span>Rua / Avenida</span><input class="input" value={o.street} onInput={set('street')} placeholder="Ex.: Rua Amazonas" /></div>
        <div class="grid2">
          <div class="field"><span>Número</span><input class="input" value={o.number} onInput={set('number')} inputMode="numeric" /></div>
          <div class="field"><span>Bairro</span><input class="input" value={o.district} onInput={set('district')} /></div>
        </div>
        <div class="grid2">
          <div class="field"><span>Complemento</span><input class="input" value={o.complement} onInput={set('complement')} placeholder="Apto, bloco…" /></div>
          <div class="field"><span>Cidade</span><input class="input" value={o.city} onInput={set('city')} placeholder="Blumenau" /></div>
        </div>
        <div class="field"><span>Referência</span><input class="input" value={o.reference} onInput={set('reference')} /></div>
        <div class="grid2">
          <div class="field" style="margin:0"><span>Cliente</span><input class="input" value={o.customer} onInput={set('customer')} /></div>
          <div class="field" style="margin:0"><span>Telefone</span><input class="input" value={o.phone} onInput={set('phone')} inputMode="tel" /></div>
        </div>
        <div class="small" style="margin-top:10px">
          {locating ? <span class="muted">Procurando no mapa…</span>
            : o.point ? <span style="color:var(--green)">{o.point.precise ? '✓ Endereço achado no mapa' : '✓ Rua achada no mapa (o GPS acha o número)'}</span>
              : o.street ? <span style="color:var(--orange)">Não achei no mapa: entra no fim da rota, mas o GPS abre pelo endereço escrito.</span> : null}
        </div>
      </div>

      <div class="card">
        <div class="fx-label">Pagamento</div>
        <div class="fx-pay">
          {Object.entries(PAY).map(([k, p]) => (
            <button key={k} type="button" class={o.payment === k ? `on ${k}` : ''} onClick={() => setO((v) => ({ ...v, payment: k }))}>
              <span class="ico">{p.icon}</span>{p.label}
            </button>
          ))}
        </div>
        {o.payment === 'maquininha' ? (
          <div class="field" style="margin:12px 0 0"><span>Valor para passar na maquininha</span><input class="input fx-money" value={o.amount} onInput={set('amount')} inputMode="decimal" placeholder="0,00" /></div>
        ) : null}
        {o.payment === 'dinheiro' ? (
          <>
            <div class="field" style="margin:12px 0 0"><span>Quanto o cliente vai pagar</span><input class="input fx-money" value={o.amount} onInput={set('amount')} inputMode="decimal" placeholder="0,00" /></div>
            <div class="field" style="margin:10px 0 0"><span>Troco para (opcional)</span><input class="input" value={o.changeFor} onInput={set('changeFor')} inputMode="decimal" placeholder="Ex.: 100,00" /></div>
            {troco ? <div class="fx-troco">Levar troco: <strong>{brl(troco)}</strong></div> : null}
          </>
        ) : null}
      </div>

      {raw ? <details class="small muted"><summary>Texto lido da comanda</summary><pre class="fx-raw">{raw}</pre></details> : null}

      <button class="btn btn-primary btn-block fx-big" onClick={save} disabled={reading}>{existing ? 'Salvar' : 'Colocar no baú'}</button>
      {existing ? <button class="btn btn-block" onClick={remove}>Tirar do baú</button> : null}

      {zoom ? <div class="fx-zoom" onClick={() => setZoom(false)}><img src={o.photo} alt="Comanda" /></div> : null}
    </div>
  );
}

/* ---------- Em rota ---------- */
function OnRoute({ shift, o, onArrive }) {
  const route = shift.route.map((id) => shift.orders.find((v) => v.id === id)).filter(Boolean);
  const total = route.length + shift.orders.filter((v) => v.status === 'entregue' && v.round === (shift.round || 0)).length;
  const doneCount = total - route.length;
  const [zoom, setZoom] = useState(false);

  const move = (i, d) => update((x) => {
    const r = x.shift.route;
    const j = i + d;
    if (j < 0 || j >= r.length) return;
    [r[i], r[j]] = [r[j], r[i]];
    x.shift.arrivedId = null;
  });

  return (
    <div class="fx">
      <ShiftBar shift={shift} />
      <div class="card fx-current">
        <div class="small muted">ENTREGA {doneCount + 1} DE {total}</div>
        <div class="fx-addr">{o.street}{o.number ? `, ${o.number}` : ''}</div>
        <div class="muted">{[o.district, o.city].filter(Boolean).join(' · ')}</div>
        {o.complement ? <div class="fx-extra">🏢 {o.complement}</div> : null}
        {o.reference ? <div class="fx-extra">👀 {o.reference}</div> : null}
        {o.customer || o.phone ? <div class="small muted" style="margin-top:6px">{o.customer} {o.phone}</div> : null}
        <PayBox o={o} />
        {shift.returnComanda ? <div class="fx-warn-strip">⚠️ COMANDA VOLTA PRO RESTAURANTE</div> : null}
      </div>
      <button class="btn btn-primary btn-block fx-big" onClick={() => openGpsQuery(o.query, o.point)}>🧭 Abrir GPS</button>
      <button class="btn btn-block fx-big" onClick={onArrive}>📍 Cheguei no cliente</button>
      {o.photo ? <button class="btn btn-block" onClick={() => setZoom(true)}>🧾 Ver foto da comanda</button> : null}

      {route.length > 1 ? (
        <div class="card">
          <strong>Ordem das entregas</strong>
          <div class="small muted" style="margin-bottom:6px">Da mais perto para a mais longe. Dá para trocar com as setas.</div>
          {route.map((v, i) => (
            <div key={v.id} class={`fx-routeitem ${i === 0 ? 'now' : ''}`}>
              <span class="num">{doneCount + i + 1}</span>
              <span class="txt">{short(v)}</span>
              <PayTag o={v} />
              <span class="arrows">
                <button onClick={() => move(i, -1)} disabled={i === 0}>▲</button>
                <button onClick={() => move(i, 1)} disabled={i === route.length - 1}>▼</button>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <button class="btn btn-block small" onClick={() => {
        if (!confirm('Voltar ao restaurante sem terminar? As comandas que faltam voltam pro baú.')) return;
        update((x) => { x.shift.phase = 'montando'; x.shift.route = []; });
      }}>Parar rota</button>
      {zoom ? <div class="fx-zoom" onClick={() => setZoom(false)}><img src={o.photo} alt="Comanda" /></div> : null}
    </div>
  );
}

function PayBox({ o, huge }) {
  if (o.payment === 'pago') return <div class={`fx-paybox pago ${huge ? 'huge' : ''}`}>✅ JÁ PAGO<span>só entregar</span></div>;
  if (o.payment === 'maquininha') return <div class={`fx-paybox maquininha ${huge ? 'huge' : ''}`}>💳 MAQUININHA<strong>{money(o.amount)}</strong></div>;
  if (o.payment === 'dinheiro') {
    const troco = o.changeFor && o.changeFor > o.amount ? o.changeFor - o.amount : null;
    return (
      <div class={`fx-paybox dinheiro ${huge ? 'huge' : ''}`}>
        💵 DINHEIRO<strong>{money(o.amount)}</strong>
        {troco ? <span>troco para {brl(o.changeFor)} → levar <b>{brl(troco)}</b></span> : null}
      </div>
    );
  }
  return null;
}

/* ---------- Chegou no cliente: aviso bem grande ---------- */
function Arrived({ shift, o, onClose }) {
  useEffect(() => { vibrate([500, 200, 500, 200, 700]); }, []);
  const last = shift.route.length === 1;

  function delivered() {
    update((x) => {
      const it = x.shift.orders.find((v) => v.id === o.id);
      it.status = 'entregue';
      it.deliveredAt = new Date().toISOString();
      it.round = x.shift.round || 0;
      delete it.photo;
      x.shift.route = x.shift.route.slice(1);
      x.shift.arrivedId = null;
      if (!x.shift.route.length) x.shift.phase = 'voltando';
    });
    onClose();
    const s = getFixo().shift;
    if (s.phase === 'voltando') {
      toast('Última entrega feita! Rota de volta ao restaurante 🏠');
      if (s.home) setTimeout(() => openGps(s.home, s.restaurant), 700);
    } else {
      const next = s.orders.find((v) => v.id === s.route[0]);
      toast('Entregue ✓ Indo para a próxima');
      setTimeout(() => openGpsQuery(next.query, next.point), 700);
    }
  }

  function skip() {
    update((x) => { x.shift.route = [...x.shift.route.slice(1), o.id]; x.shift.arrivedId = null; });
    onClose();
  }

  return (
    <div class={`fx-arrived ${shift.returnComanda ? 'red' : ''}`}>
      {shift.returnComanda ? (
        <div class="fx-alert">
          <div class="big">⚠️ PEGUE A COMANDA DE VOLTA!</div>
          <div>Não deixe a comanda com o cliente. Ela volta para o <b>{shift.restaurant}</b>.</div>
        </div>
      ) : <div class="fx-alert calm"><div class="big">📍 Você chegou</div></div>}
      <div class="fx-arr-addr">{o.street}{o.number ? `, ${o.number}` : ''}{o.complement ? ` · ${o.complement}` : ''}</div>
      {o.customer ? <div class="muted">{o.customer}</div> : null}
      <PayBox o={o} huge />
      <button class="btn btn-primary btn-block fx-big" onClick={delivered}>{shift.returnComanda ? '✅ Entregue e peguei a comanda' : '✅ Entregue'}</button>
      <div class="row" style="gap:8px">
        <button class="btn" style="flex:1" onClick={onClose}>Voltar</button>
        {!last ? <button class="btn" style="flex:1" onClick={skip}>Pular (deixar pro fim)</button> : null}
      </div>
    </div>
  );
}

/* ---------- Voltando ao restaurante ---------- */
function GoingBack({ shift }) {
  const round = shift.round || 0;
  const done = shift.orders.filter((o) => o.status === 'entregue' && o.round === round);
  const cash = done.filter((o) => o.payment === 'dinheiro').reduce((t, o) => t + (o.amount || 0), 0);
  const card = done.filter((o) => o.payment === 'maquininha').reduce((t, o) => t + (o.amount || 0), 0);
  const back = () => update((x) => { x.shift.phase = 'montando'; x.shift.round = round + 1; x.shift.route = []; });
  return (
    <div class="fx">
      <ShiftBar shift={shift} />
      <div class="card fx-current" style="text-align:center">
        <div style="font-size:44px">🏠</div>
        <div class="display" style="font-size:28px">Voltando ao restaurante</div>
        <p class="muted small">{done.length} entrega(s) feitas nesta saída.</p>
        <div class="fx-sum">
          <div><span>💵 Dinheiro recebido</span><strong>{brl(cash)}</strong></div>
          <div><span>💳 Maquininha</span><strong>{brl(card)}</strong></div>
          {shift.returnComanda ? <div class="warn"><span>🧾 Comandas para devolver</span><strong>{done.length}</strong></div> : null}
        </div>
      </div>
      {shift.home ? <button class="btn btn-primary btn-block fx-big" onClick={() => openGps(shift.home, shift.restaurant)}>🧭 GPS até o restaurante</button>
        : <div class="card small muted">Não peguei a localização do restaurante (GPS desligado na hora da foto).</div>}
      <button class="btn btn-block fx-big" onClick={back}>Cheguei no restaurante</button>
    </div>
  );
}
