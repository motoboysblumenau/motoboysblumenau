import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import '@shared/theme.css';
import './rastreio.css';
import logo from '@shared/logo.png';
import { watchTracking } from '@shared/deliveries.js';
import { stageInfo, navTarget, MOVING_STAGES } from '@shared/stages.js';
import { decodePolyline, route } from '@shared/geo.js';
import { km, minutes, timeAgo, time } from '@shared/format.js';
import { BRAND } from '@shared/config.js';
import { MapView } from '@shared/MapView.jsx';
import { Steps, PhotoPair } from '@shared/components.jsx';

const params = new URLSearchParams(location.search);
const initialCode = (params.get('c') || '').trim().toUpperCase();

function App() {
  const [code, setCode] = useState(initialCode);
  if (!code) return <Lookup onCode={(c) => { history.replaceState(null, '', `?c=${c}`); setCode(c); }} />;
  return <Tracking code={code} />;
}

function Shell({ children }) {
  return (
    <div class="page">
      <header class="hdr">
        <a href="/" class="brand"><img src={logo} alt="" /><span class="display">Motoboys <b>Blumenau</b></span></a>
        <a class="btn btn-sm btn-green" href={`https://wa.me/${BRAND.whatsapp}`} target="_blank" rel="noopener">WhatsApp</a>
      </header>
      {children}
      <footer class="ftr small muted">Rastreio em tempo real · Motoboys Blumenau · Blumenau/SC</footer>
    </div>
  );
}

function Lookup({ onCode }) {
  const [v, setV] = useState('');
  return (
    <Shell>
      <main class="wrap">
        <div class="card lookup">
          <div class="display" style="font-size:34px">Rastrear entrega</div>
          <p class="muted">Abra o link que você recebeu pelo WhatsApp ou digite o código de rastreio.</p>
          <form onSubmit={(e) => { e.preventDefault(); const c = v.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c) onCode(c); }}>
            <input class="input" value={v} onInput={(e) => setV(e.currentTarget.value)} placeholder="Código (ex.: K7QX2M9PRA)" autocapitalize="characters" />
            <button class="btn btn-primary btn-block" style="margin-top:10px">Acompanhar</button>
          </form>
        </div>
      </main>
    </Shell>
  );
}

function Tracking({ code }) {
  const [t, setT] = useState(undefined);
  const [eta, setEta] = useState(null);
  const [, tick] = useState(0);

  useEffect(() => watchTracking(code, setT, () => setT(null)), [code]);
  useEffect(() => { const id = setInterval(() => tick((x) => x + 1), 20000); return () => clearInterval(id); }, []);

  const stage = t?.stage;
  const courier = t?.courier && MOVING_STAGES.includes(stage) ? t.courier : null;
  const pickup = t?.pickup?.lat != null ? { lat: t.pickup.lat, lng: t.pickup.lng } : null;
  const delivery = t?.delivery?.lat != null ? { lat: t.delivery.lat, lng: t.delivery.lng } : null;
  const target = stage && navTarget(stage) === 'pickup' ? pickup : delivery;
  const routeCoords = useMemo(() => decodePolyline(t?.routeGeometry), [t?.routeGeometry]);
  const etaKey = courier && target ? `${courier.lat.toFixed(3)},${courier.lng.toFixed(3)}>${stage}` : '';

  // Tempo estimado até o próximo ponto
  useEffect(() => {
    if (!etaKey) { setEta(null); return; }
    let alive = true;
    route([courier, target]).then((r) => alive && setEta(r)).catch(() => {});
    return () => { alive = false; };
  }, [etaKey]);

  if (t === undefined) return <Shell><div class="center"><div class="spin" /><p class="muted">Carregando entrega…</p></div></Shell>;
  if (t === null) {
    return (
      <Shell>
        <main class="wrap"><div class="card lookup">
          <div class="display" style="font-size:30px">Entrega não encontrada</div>
          <p class="muted">Confira o link recebido ou fale com a gente pelo WhatsApp.</p>
          <a class="btn btn-primary btn-block" href="/rastreio/">Digitar outro código</a>
        </div></main>
      </Shell>
    );
  }

  const info = stageInfo(stage);
  const live = courier && Date.now() - new Date(courier.at).getTime() < 5 * 60 * 1000;
  const done = stage === 'entregue';

  return (
    <Shell>
      <main class="wrap grid">
        <section class="mapbox">
          <MapView pickup={pickup} delivery={delivery} courier={courier} route={routeCoords} leg={eta?.coords} fitKey={`${stage}-${!!courier}`} />
          {courier ? (
            <div class={`livepill ${live ? 'on' : ''}`}>{live ? '● AO VIVO' : 'Última posição'} · {timeAgo(courier.at)}</div>
          ) : null}
        </section>

        <section class="side">
          <div class={`card status ${done ? 'ok' : stage === 'cancelado' ? 'bad' : ''}`}>
            <div class="small muted">Olá{t.customerFirstName ? `, ${t.customerFirstName}` : ''}! Pedido #{t.protocol}</div>
            <div class="display status-title">{info.customer}</div>
            {eta && !done ? (
              <div class="eta">
                {navTarget(stage) === 'pickup' ? 'Chegada na coleta' : 'Chegada no destino'} em ~<strong>{minutes(eta.durationMin)}</strong> · {km(eta.distanceKm)}
              </div>
            ) : null}
            {done ? <div class="eta">Entregue às <strong>{time(t.stageTimes?.entregue)}</strong>. Obrigado pela confiança! 🧡</div> : null}
            <div class="small muted" style="margin-top:8px">Motoboy: <strong style="color:var(--text)">{t.courierName || BRAND.courierName}</strong></div>
          </div>

          <div class="card">
            <div class="addr"><span class="mb-dot y">C</span><div><div class="small muted">Coleta</div>{t.pickup?.label}</div></div>
            <div class="addr"><span class="mb-dot r">E</span><div><div class="small muted">Entrega</div>{t.delivery?.label}</div></div>
          </div>

          <div class="card">
            <strong style="display:block;margin-bottom:12px">Etapas</strong>
            <Steps d={t} customer />
          </div>

          <div class="card">
            <strong style="display:block;margin-bottom:4px">Fotos</strong>
            <p class="small muted" style="margin-top:0">Foto do pedido em mãos na coleta e foto da entrega.</p>
            <PhotoPair d={t} token={code} />
          </div>
        </section>
      </main>
    </Shell>
  );
}

render(<App />, document.getElementById('root'));
