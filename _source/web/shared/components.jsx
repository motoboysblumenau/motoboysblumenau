import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { STAGES, CANCELED, NEXT_ACTION, stageOf, stageInfo, stageIndex, navTarget, MOVING_STAGES } from './stages.js';
import { brl, km, minutes, time, dateTime, fullAddress, whatsappLink, firstName } from './format.js';
import { searchAddress, reverseGeocode, route, suggestedPrice, decodePolyline, pickupPoint, deliveryPoint } from './geo.js';
import { acceptDelivery, setStage, savePhoto, watchPhoto, createDelivery, updateDelivery } from './deliveries.js';
import { compressPhoto, pickPhoto } from './photos.js';
import { trackingUrl, BRAND } from './config.js';
import { MapView } from './MapView.jsx';

/* ---------- Toast ---------- */
let toastSetter = null;
export function Toaster() {
  const [t, setT] = useState(null);
  toastSetter = setT;
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => setT(null), t.err ? 5000 : 3000);
    return () => clearTimeout(id);
  }, [t]);
  return t ? <div class={`toast ${t.err ? 'err' : ''}`}>{t.text}</div> : null;
}
export const toast = (text, err = false) => toastSetter?.({ text, err, at: Date.now() });

/* ---------- Pequenos componentes ---------- */
export function StageChip({ stage }) {
  return <span class={`chip chip-${stage}`}>{stageInfo(stage).short}</span>;
}

export function Steps({ d, customer = false }) {
  const stage = stageOf(d);
  const times = d.stageTimes || {};
  if (stage === 'cancelado') {
    return <ul class="steps"><li class="current">{CANCELED.label}<span class="t">{time(times.cancelado || d.canceledAt)}</span></li></ul>;
  }
  const idx = stageIndex(stage);
  const list = customer ? STAGES.slice(1) : STAGES;
  return (
    <ol class="steps">
      {list.map((s) => {
        const i = stageIndex(s.id);
        const cls = i < idx ? 'done' : i === idx ? 'current' : '';
        return (
          <li class={cls} key={s.id}>
            {customer ? s.customer : s.label}
            {times[s.id] && i <= idx ? <span class="t">{time(times[s.id])}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

export function PhotoPair({ d, token }) {
  const tk = token || d?.trackingToken;
  const [coleta, setColeta] = useState(null);
  const [entrega, setEntrega] = useState(null);
  const [zoom, setZoom] = useState(null);
  const hasC = !!d?.photos?.coleta;
  const hasE = !!d?.photos?.entrega;
  useEffect(() => (tk && hasC ? watchPhoto(tk, 'coleta', setColeta) : setColeta(null)), [tk, hasC]);
  useEffect(() => (tk && hasE ? watchPhoto(tk, 'entrega', setEntrega) : setEntrega(null)), [tk, hasE]);
  const cell = (p, label, waiting) => (
    <button class="photo" style="border:1px solid var(--line);padding:0" onClick={() => p && setZoom(p)} type="button">
      {p ? <img src={p.dataUrl} alt={label} /> : <span style="padding:12px">{waiting}</span>}
      {p ? <span class="cap">{label} · {time(p.at)}</span> : null}
    </button>
  );
  return (
    <>
      <div class="photos">
        {cell(coleta, 'Coleta', hasC ? 'Carregando…' : 'Foto da coleta aparece aqui')}
        {cell(entrega, 'Entrega', hasE ? 'Carregando…' : 'Foto da entrega aparece aqui')}
      </div>
      {zoom ? (
        <div onClick={() => setZoom(null)} style="position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.92);display:grid;place-items:center;padding:16px">
          <img src={zoom.dataUrl} style="max-height:90dvh;border-radius:12px" alt="Foto" />
        </div>
      ) : null}
    </>
  );
}

/* ---------- Campo de endereço com sugestões ---------- */
export function AddressField({ label, value, onPick, getMyPosition }) {
  const [text, setText] = useState(value?.label || '');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const ctrl = useRef(null);
  const timer = useRef(null);

  useEffect(() => { setText(value?.label || ''); }, [value?.label]);

  function onInput(e) {
    const v = e.currentTarget.value;
    setText(v);
    clearTimeout(timer.current);
    if (value) onPick(null);
    timer.current = setTimeout(async () => {
      ctrl.current?.abort();
      ctrl.current = new AbortController();
      setBusy(true);
      try { setItems(await searchAddress(v, ctrl.current.signal)); } catch { /* ignorado */ } finally { setBusy(false); }
    }, 450);
  }

  async function useMine() {
    try {
      setBusy(true);
      const p = await getMyPosition();
      const r = (await reverseGeocode(p.lat, p.lng)) || { label: `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`, lat: p.lat, lng: p.lng };
      onPick(r);
      setItems([]);
    } catch { toast('Não foi possível obter sua localização', true); } finally { setBusy(false); }
  }

  return (
    <div class="field suggest">
      <span>{label}</span>
      <div class="row" style="gap:8px">
        <input class="input" value={text} onInput={onInput} placeholder="Rua, número, bairro, cidade" autocomplete="off" style="flex:1" />
        {getMyPosition ? <button type="button" class="btn btn-sm" style="flex:0 0 auto" onClick={useMine} title="Usar minha localização">📍</button> : null}
      </div>
      {busy ? <div class="small muted">Buscando…</div> : null}
      {value ? <div class="picked">✓ Endereço confirmado no mapa</div> : null}
      {items.length && !value ? (
        <div class="suggest-list">
          {items.map((it) => (
            <button type="button" key={it.label} onClick={() => { onPick(it); setItems([]); }}>{it.label}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Formulário de entrega (nova / editar) ---------- */
export function DeliveryForm({ initial, source, onDone, onCancel, getMyPosition }) {
  const editing = !!initial;
  const [f, setF] = useState(() => ({
    customerName: initial?.customerName || '',
    phone: initial?.phone || '',
    pickup: initial && Number.isFinite(initial.pickupLat) ? { label: initial.pickupAddress, lat: initial.pickupLat, lng: initial.pickupLon } : null,
    pickupNumber: initial?.pickupNumber || '',
    pickupComplement: initial?.pickupComplement || '',
    delivery: initial && Number.isFinite(initial.deliveryLat) ? { label: initial.deliveryAddress, lat: initial.deliveryLat, lng: initial.deliveryLon } : null,
    deliveryNumber: initial?.deliveryNumber || '',
    deliveryComplement: initial?.deliveryComplement || '',
    notes: initial?.notes || '',
    price: initial?.estimatedPrice ? String(initial.estimatedPrice) : '',
  }));
  const [r, setR] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF((o) => ({ ...o, [k]: e.currentTarget.value }));

  useEffect(() => {
    let alive = true;
    if (!f.pickup || !f.delivery) { setR(null); return; }
    route([f.pickup, f.delivery]).then((res) => {
      if (!alive) return;
      setR(res);
      setF((o) => (o.price && editing ? o : { ...o, price: String(suggestedPrice(res.distanceKm)) }));
    }).catch(() => alive && setR(null));
    return () => { alive = false; };
  }, [f.pickup?.lat, f.pickup?.lng, f.delivery?.lat, f.delivery?.lng]);

  async function submit(e) {
    e.preventDefault();
    if (!f.customerName.trim() || !f.phone.trim()) return toast('Preencha nome e WhatsApp do cliente', true);
    if (!f.pickup || !f.delivery) return toast('Escolha os endereços na lista de sugestões', true);
    setSaving(true);
    try {
      if (editing) {
        await updateDelivery(initial, {
          customerName: f.customerName.trim(), phone: f.phone.trim(),
          pickupAddress: f.pickup.label, pickupLat: f.pickup.lat, pickupLon: f.pickup.lng,
          pickupNumber: f.pickupNumber, pickupComplement: f.pickupComplement,
          deliveryAddress: f.delivery.label, deliveryLat: f.delivery.lat, deliveryLon: f.delivery.lng,
          deliveryNumber: f.deliveryNumber, deliveryComplement: f.deliveryComplement,
          notes: f.notes, estimatedPrice: Number(f.price) || 0,
          distanceKm: r?.distanceKm ?? initial.distanceKm ?? null,
          estimatedTime: r?.durationMin ?? initial.estimatedTime ?? null,
        });
        toast('Entrega atualizada');
        onDone(initial.id);
      } else {
        const d = await createDelivery({ ...f, distanceKm: r?.distanceKm, estimatedTime: r?.durationMin, routeGeometry: r?.geometry }, source);
        toast('Entrega criada · rota gerada');
        onDone(d.id);
      }
    } catch (err) {
      toast(err?.message || 'Erro ao salvar', true);
    } finally { setSaving(false); }
  }

  return (
    <form onSubmit={submit} class="form">
      <div class="card" style="margin-bottom:12px">
        <div class="field"><span>Nome do cliente</span><input class="input" value={f.customerName} onInput={set('customerName')} placeholder="Ex.: Maria Souza" /></div>
        <div class="field" style="margin:0"><span>WhatsApp do cliente</span><input class="input" value={f.phone} onInput={set('phone')} inputMode="tel" placeholder="(47) 9 9999-9999" /></div>
      </div>
      <div class="card" style="margin-bottom:12px">
        <AddressField label="📦 Endereço de coleta" value={f.pickup} onPick={(v) => setF((o) => ({ ...o, pickup: v, pickupNumber: v?.number || o.pickupNumber }))} getMyPosition={getMyPosition} />
        <div class="grid2">
          <div class="field"><span>Número</span><input class="input" value={f.pickupNumber} onInput={set('pickupNumber')} /></div>
          <div class="field"><span>Complemento</span><input class="input" value={f.pickupComplement} onInput={set('pickupComplement')} /></div>
        </div>
        <AddressField label="🏁 Endereço de entrega" value={f.delivery} onPick={(v) => setF((o) => ({ ...o, delivery: v, deliveryNumber: v?.number || o.deliveryNumber }))} getMyPosition={getMyPosition} />
        <div class="grid2">
          <div class="field" style="margin:0"><span>Número</span><input class="input" value={f.deliveryNumber} onInput={set('deliveryNumber')} /></div>
          <div class="field" style="margin:0"><span>Complemento</span><input class="input" value={f.deliveryComplement} onInput={set('deliveryComplement')} /></div>
        </div>
      </div>
      {f.pickup && f.delivery ? (
        <div class="card" style="margin-bottom:12px;padding:0;overflow:hidden">
          <div style="height:200px">
            <MapView pickup={f.pickup} delivery={f.delivery} route={r?.coords} fitKey={`${f.pickup.lat}${f.delivery.lat}${r ? 1 : 0}`} />
          </div>
          <div style="padding:12px 16px" class="row">
            <div><div class="small muted">Distância</div><strong>{r ? km(r.distanceKm) : '…'}</strong></div>
            <div><div class="small muted">Tempo</div><strong>{r ? minutes(r.durationMin) : '…'}</strong></div>
            <div><div class="small muted">Sugerido</div><strong>{r ? brl(suggestedPrice(r.distanceKm)) : '…'}</strong></div>
          </div>
        </div>
      ) : null}
      <div class="card" style="margin-bottom:16px">
        <div class="field"><span>Valor combinado (R$)</span><input class="input" value={f.price} onInput={set('price')} inputMode="decimal" placeholder="0,00" /></div>
        <div class="field" style="margin:0"><span>Observações</span><textarea class="input" value={f.notes} onInput={set('notes')} placeholder="Ex.: retirar na recepção, levar troco…" /></div>
      </div>
      <div class="row">
        {onCancel ? <button type="button" class="btn" onClick={onCancel}>Cancelar</button> : null}
        <button class="btn btn-primary" disabled={saving}>{saving ? 'Salvando…' : editing ? 'Salvar alterações' : 'Criar entrega e gerar rota'}</button>
      </div>
    </form>
  );
}

/* ---------- Detalhe da entrega (app e admin) ---------- */
// platform: { getMyPosition(), position (live {lat,lng}|null), openGps(point,label), share({title,text,url}), onStage(d, stage) }
export function DeliveryDetail({ d, platform, onEdit }) {
  const stage = stageOf(d);
  const next = NEXT_ACTION[stage];
  const [busy, setBusy] = useState(false);
  const [leg, setLeg] = useState(null);
  const pickup = pickupPoint(d);
  const delivery = deliveryPoint(d);
  const routeCoords = useMemo(() => decodePolyline(d.routeGeometry), [d.routeGeometry]);
  const target = navTarget(stage) === 'pickup' ? pickup : delivery;
  const me = platform.position;
  const legKey = me && target ? `${me.lat.toFixed(3)},${me.lng.toFixed(3)}>${target.lat},${stage}` : '';

  // Trecho da posição atual até o próximo ponto
  useEffect(() => {
    if (!legKey || !MOVING_STAGES.concat('rota').includes(stage)) { setLeg(null); return; }
    let alive = true;
    route([me, target]).then((r) => alive && setLeg(r)).catch(() => {});
    return () => { alive = false; };
  }, [legKey]);

  async function advance() {
    if (!next) return;
    setBusy(true);
    try {
      let cur = d;
      if (stage === 'novo') {
        cur = await acceptDelivery(d);
        toast('Rota gerada · link de rastreio pronto');
        platform.onStage?.(cur, 'rota');
        return;
      }
      if (next.photo) {
        const file = await pickPhoto();
        if (!file) return;
        const dataUrl = await compressPhoto(file);
        let pos = null;
        try { pos = await platform.getMyPosition(); } catch { /* sem GPS */ }
        cur = await savePhoto(cur, next.photo, dataUrl, pos);
        toast('Foto enviada');
      }
      cur = await setStage(cur, next.to);
      platform.onStage?.(cur, next.to);
    } catch (err) {
      toast(err?.message || 'Não foi possível atualizar', true);
    } finally { setBusy(false); }
  }

  async function cancel() {
    if (!confirm('Cancelar esta entrega?')) return;
    try {
      const cur = await setStage(d, 'cancelado');
      platform.onStage?.(cur, 'cancelado');
      toast('Entrega cancelada');
    } catch (err) { toast(err?.message || 'Erro', true); }
  }

  async function retakePhoto(kind) {
    try {
      const file = await pickPhoto();
      if (!file) return;
      const dataUrl = await compressPhoto(file);
      await savePhoto(d, kind, dataUrl, null);
      toast('Foto atualizada');
    } catch (err) { toast(err?.message || 'Erro na foto', true); }
  }

  const shareText = `Olá ${firstName(d.customerName)}! Acompanhe sua entrega da ${BRAND.name} em tempo real (etapas, localização do motoboy e fotos):`;
  function share() {
    platform.share({ title: 'Rastreio da entrega', text: shareText, url: trackingUrl(d.trackingToken) });
  }
  const sendToCustomer = d.trackingToken ? whatsappLink(d.phone, `${shareText}\n${trackingUrl(d.trackingToken)}`) : '';

  const gpsLabel = navTarget(stage) === 'pickup' ? 'Abrir GPS · coleta' : 'Abrir GPS · entrega';

  return (
    <div class="detail">
      <div class="detail-map">
        <MapView pickup={pickup} delivery={delivery} courier={me} route={routeCoords} leg={leg?.coords} fitKey={`${d.id}-${stage}`} />
      </div>

      <div class="detail-body">
        <div class="card stage-card">
          <div class="row" style="align-items:center;justify-content:space-between">
            <div>
              <div class="small muted">#{d.protocol || d.id}{d.requestedBy === 'site_principal' ? ' · orçamento do site' : ''}</div>
              <div class="display" style="font-size:28px;line-height:1.1;margin-top:2px">{stageInfo(stage).label}</div>
            </div>
            <StageChip stage={stage} />
          </div>
          {leg && target ? (
            <div class="small muted" style="margin-top:6px">
              Até a {navTarget(stage) === 'pickup' ? 'coleta' : 'entrega'}: <strong style="color:var(--text)">{km(leg.distanceKm)} · {minutes(leg.durationMin)}</strong>
            </div>
          ) : null}
          {next ? (
            <button class={`btn btn-xl btn-block ${next.photo ? 'btn-orange' : 'btn-primary'}`} style="margin-top:14px" disabled={busy} onClick={advance}>
              {busy ? 'Aguarde…' : `${next.photo ? '📷 ' : ''}${next.label}`}
            </button>
          ) : null}
          {stage !== 'entregue' && stage !== 'cancelado' && target ? (
            <button class="btn btn-block btn-xl" style="margin-top:10px;border-color:var(--yellow)" onClick={() => platform.openGps(target, navTarget(stage) === 'pickup' ? 'Coleta' : 'Entrega')}>
              🧭 {gpsLabel}
            </button>
          ) : null}
          {d.trackingToken ? (
            <div class="row" style="margin-top:10px">
              <a class="btn btn-green" href={sendToCustomer} target="_blank" rel="noopener">🔗 Enviar rastreio ao cliente</a>
              <button class="btn" style="flex:0 0 auto" onClick={share} title="Compartilhar / copiar link">↗️</button>
            </div>
          ) : null}
        </div>

        <div class="card">
          <div class="small muted">Cliente</div>
          <div class="row" style="align-items:center;justify-content:space-between">
            <div>
              <div style="font-weight:800;font-size:17px">{d.customerName}</div>
              <div class="muted">{d.phone}</div>
            </div>
            <a class="btn btn-sm" style="flex:0 0 auto" href={whatsappLink(d.phone)} target="_blank" rel="noopener">💬 Conversar</a>
          </div>
          <hr class="sep" />
          <div class="addr"><span class="mb-dot y">C</span><div><div class="small muted">Coleta</div>{fullAddress(d.pickupAddress, d.pickupNumber, d.pickupComplement)}</div></div>
          <div class="addr"><span class="mb-dot r">E</span><div><div class="small muted">Entrega</div>{fullAddress(d.deliveryAddress, d.deliveryNumber, d.deliveryComplement)}</div></div>
          {d.notes ? <div class="notes">📝 {d.notes}</div> : null}
          <hr class="sep" />
          <div class="row">
            <div><div class="small muted">Valor</div><strong>{brl(d.estimatedPrice)}</strong></div>
            <div><div class="small muted">Distância</div><strong>{d.distanceKm ? km(d.distanceKm) : '—'}</strong></div>
            <div><div class="small muted">Criada</div><strong>{dateTime(d.createdAt)}</strong></div>
          </div>
        </div>

        {d.trackingToken ? (
          <div class="card">
            <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
              <strong>Fotos</strong>
              <div class="row" style="flex:0 0 auto;gap:6px">
                {d.photos?.coleta ? <button class="btn btn-sm" onClick={() => retakePhoto('coleta')}>Refazer coleta</button> : null}
                {d.photos?.entrega ? <button class="btn btn-sm" onClick={() => retakePhoto('entrega')}>Refazer entrega</button> : null}
              </div>
            </div>
            <PhotoPair d={d} />
          </div>
        ) : null}

        <div class="card">
          <strong style="display:block;margin-bottom:12px">Etapas</strong>
          <Steps d={d} />
        </div>

        {stage !== 'entregue' && stage !== 'cancelado' ? (
          <div class="row">
            <button class="btn" onClick={onEdit}>✏️ Editar</button>
            <button class="btn btn-ghost" style="color:var(--red)" onClick={cancel}>Cancelar entrega</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- Card da lista ---------- */
export function DeliveryCard({ d, onOpen }) {
  const stage = stageOf(d);
  return (
    <button class="card dcard" onClick={() => onOpen(d.id)}>
      <div class="row" style="justify-content:space-between;align-items:center">
        <strong style="font-size:16px">{d.customerName || 'Sem nome'}</strong>
        <StageChip stage={stage} />
      </div>
      <div class="dline"><span class="mb-dot y">C</span><span class="txt">{fullAddress(d.pickupAddress, d.pickupNumber)}</span></div>
      <div class="dline"><span class="mb-dot r">E</span><span class="txt">{fullAddress(d.deliveryAddress, d.deliveryNumber)}</span></div>
      <div class="row small muted" style="margin-top:6px">
        <span>#{d.protocol || d.id}</span>
        <span style="text-align:center">{d.distanceKm ? km(d.distanceKm) : ''}</span>
        <span style="text-align:right;color:var(--yellow);font-weight:800">{d.estimatedPrice ? brl(d.estimatedPrice) : ''}</span>
      </div>
    </button>
  );
}
