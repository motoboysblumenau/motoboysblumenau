import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { doc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import '@shared/theme.css';
import './app.css';
import { auth, db } from '@shared/firebase.js';
import { firebaseConfig, BRAND } from '@shared/config.js';
import { watchDeliveries } from '@shared/deliveries.js';
import { stageOf, ACTIVE_STAGES, MOVING_STAGES } from '@shared/stages.js';
import { Toaster, toast, DeliveryCard, DeliveryDetail, DeliveryForm } from '@shared/components.jsx';
import { brl } from '@shared/format.js';
import logo from '@shared/logo.png';
import {
  openGps, share, getMyPosition, startPositionWatch, onPosition, syncLiveTracking,
  deviceModel, appVersion, requestPermissions, navApp, setNavApp, isNative,
} from './native.js';
import { FixoTab } from './fixo/Fixo.jsx';

/* ---------- Sessão: login automático do aparelho ---------- */
function useDeviceSession() {
  const [state, setState] = useState({ status: 'loading' });
  useEffect(() => {
    let unsubDevice = null;
    let pinged = false; // grava "visto por último" só uma vez por abertura (evita laço de gravações)
    const unsub = onAuthStateChanged(auth, (user) => {
      unsubDevice?.();
      if (!user) {
        signInAnonymously(auth).catch((e) => setState({ status: 'error', message: e.message }));
        return;
      }
      const ref = doc(db, 'appDevices', user.uid);
      unsubDevice = onSnapshot(ref, async (snap) => {
        if (!snap.exists()) {
          try {
            await setDoc(ref, {
              approved: false,
              name: `Celular do ${BRAND.courierName}`,
              model: deviceModel(),
              appVersion: appVersion(),
              code: user.uid.slice(0, 6).toUpperCase(),
              createdAt: new Date().toISOString(),
            });
          } catch (e) { setState({ status: 'error', message: e.message }); }
          return;
        }
        const data = snap.data();
        setState({ status: data.approved ? 'ready' : 'pending', user, device: data });
        if (data.approved && !pinged) {
          pinged = true;
          updateDoc(ref, { lastSeenAt: new Date().toISOString(), appVersion: appVersion() }).catch(() => {});
        }
      }, (e) => setState({ status: 'error', message: e.message }));
    });
    return () => { unsub(); unsubDevice?.(); };
  }, []);
  return state;
}

/* ---------- Navegação simples com botão voltar do Android ---------- */
function useRouter() {
  const [stack, setStack] = useState([{ screen: 'home' }]);
  const top = stack[stack.length - 1];
  const push = (s) => setStack((st) => [...st, s]);
  const replace = (s) => setStack((st) => [...st.slice(0, -1), s]);
  const back = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  useEffect(() => {
    window.__mbBack = () => {
      if (window.__mbFixoBack?.()) return true;
      if (stack.length > 1) { back(); return true; }
      return false;
    };
  }, [stack]);
  return { top, push, replace, back, depth: stack.length };
}

function Header({ title, onBack, right }) {
  return (
    <header class="topbar">
      {onBack ? <button class="icon-btn" onClick={onBack} aria-label="Voltar">←</button> : <img src={logo} class="logo" alt="" />}
      <div class="topbar-title">{title}</div>
      {right || <span style="width:40px" />}
    </header>
  );
}

function App() {
  const session = useDeviceSession();
  if (session.status === 'loading') return <div class="center"><img src={logo} class="splash-logo" alt="" /><div class="spin" /></div>;
  if (session.status === 'error') return <div class="center"><img src={logo} class="splash-logo" alt="" /><p>Sem conexão com o servidor.</p><p class="small muted">{session.message}</p><button class="btn btn-primary" onClick={() => location.reload()}>Tentar de novo</button></div>;
  if (session.status === 'pending') return <Pending device={session.device} />;
  return <Workspace user={session.user} />;
}

function Pending({ device }) {
  return (
    <div class="center" style="min-height:100dvh">
      <img src={logo} class="splash-logo" alt="" />
      <div class="display" style="font-size:30px">Liberar este celular</div>
      <p class="muted" style="max-width:320px">Primeiro acesso deste aparelho. Aprove uma única vez no painel admin do site em <strong>Aparelhos</strong>. Depois disso o app entra direto.</p>
      <div class="card" style="font-size:28px;font-weight:800;letter-spacing:.2em">{device?.code}</div>
      <div class="row small muted" style="gap:8px;align-items:center"><div class="spin" /> aguardando liberação…</div>
    </div>
  );
}

const TABS = [
  { id: 'ativas', label: 'Em rota', icon: '🏍️' },
  { id: 'novos', label: 'Novos', icon: '📥' },
  { id: 'fixo', label: 'Fixo', icon: '🍔' },
  { id: 'historico', label: 'Histórico', icon: '🗂️' },
  { id: 'ajustes', label: 'Ajustes', icon: '⚙️' },
];

function Workspace({ user }) {
  const router = useRouter();
  const [tab, setTab] = useState('ativas');
  const [list, setList] = useState(null);
  const [position, setPosition] = useState(null);

  useEffect(() => {
    requestPermissions();
    startPositionWatch();
    const off = onPosition(setPosition);
    const unsub = watchDeliveries(setList, (e) => toast(`Erro ao carregar: ${e.message}`, true));
    return () => { off(); unsub(); };
  }, []);

  // Compartilha a localização ao vivo enquanto houver entrega em andamento
  const liveTokens = useMemo(
    () => (list || []).filter((d) => MOVING_STAGES.includes(stageOf(d)) && d.trackingToken).map((d) => d.trackingToken),
    [list],
  );
  useEffect(() => { syncLiveTracking(liveTokens, user, firebaseConfig); }, [liveTokens.join(',')]);

  const groups = useMemo(() => {
    const g = { ativas: [], novos: [], historico: [] };
    (list || []).forEach((d) => {
      const s = stageOf(d);
      if (ACTIVE_STAGES.includes(s)) g.ativas.push(d);
      else if (s === 'novo') g.novos.push(d);
      else g.historico.push(d);
    });
    g.ativas.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    return g;
  }, [list]);

  const platform = {
    position,
    getMyPosition,
    openGps,
    share,
    onStage: (d, stage) => {
      if (stage === 'indo_coleta') toast('Localização ao vivo ligada para o cliente');
      if (stage === 'entregue') toast('Entrega finalizada! 🎉');
    },
  };

  const { top } = router;

  if (top.screen === 'detail') {
    const d = (list || []).find((x) => x.id === top.id);
    return (
      <div class="screen">
        <Header title={d ? d.customerName : 'Entrega'} onBack={router.back} />
        {d ? <DeliveryDetail d={d} platform={platform} onEdit={() => router.push({ screen: 'edit', id: d.id })} /> : <div class="center"><div class="spin" /></div>}
        <Toaster />
      </div>
    );
  }
  if (top.screen === 'new' || top.screen === 'edit') {
    const initial = top.screen === 'edit' ? (list || []).find((x) => x.id === top.id) : null;
    return (
      <div class="screen">
        <Header title={initial ? 'Editar entrega' : 'Nova entrega'} onBack={router.back} />
        <div class="pad">
          <DeliveryForm
            initial={initial}
            source="manual_app"
            getMyPosition={getMyPosition}
            onCancel={router.back}
            onDone={(id) => router.replace({ screen: 'detail', id })}
          />
        </div>
        <Toaster />
      </div>
    );
  }

  const todayDone = groups.historico.filter((d) => stageOf(d) === 'entregue' && String(d.finishedAt || d.updatedAt || '').slice(0, 10) === new Date().toISOString().slice(0, 10));
  const todayTotal = todayDone.reduce((s, d) => s + Number(d.estimatedPrice || 0), 0);

  return (
    <div class="screen with-nav">
      <Header
        title={TABS.find((t) => t.id === tab).label}
        right={<span class={`live ${liveTokens.length ? 'on' : ''}`}>{liveTokens.length ? 'AO VIVO' : 'online'}</span>}
      />
      {tab === 'ativas' ? (
        <div class="hello">
          <div>
            <div class="small muted">Olá,</div>
            <div class="display" style="font-size:30px;line-height:1">{BRAND.courierName}</div>
          </div>
          <div class="today">
            <div class="small muted">Hoje</div>
            <strong>{todayDone.length} entregas · {brl(todayTotal)}</strong>
          </div>
        </div>
      ) : null}

      <main class="pad list">
        {tab === 'fixo' ? <FixoTab position={position} /> : null}
        {list === null && tab !== 'fixo' ? <div class="center"><div class="spin" /></div> : null}
        {tab === 'ajustes' ? <Settings user={user} /> : null}
        {list && groups[tab] && !groups[tab].length ? <Empty tab={tab} /> : null}
        {list && groups[tab] ? groups[tab].map((d) => <DeliveryCard key={d.id} d={d} onOpen={(id) => router.push({ screen: 'detail', id })} />) : null}
      </main>

      {tab !== 'ajustes' && tab !== 'fixo' ? <button class="fab" onClick={() => router.push({ screen: 'new' })}>＋ Nova entrega</button> : null}

      <nav class="bottomnav">
        {TABS.map((t) => (
          <button key={t.id} class={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            <span class="ico">{t.icon}</span>
            <span>{t.label}</span>
            {t.id === 'novos' && groups.novos.length ? <span class="badge">{groups.novos.length}</span> : null}
          </button>
        ))}
      </nav>
      <Toaster />
    </div>
  );
}

function Empty({ tab }) {
  const text = {
    ativas: ['Nenhuma entrega em rota', 'Crie uma entrega manual ou aceite um orçamento em “Novos”.'],
    novos: ['Sem orçamentos novos', 'Os pedidos feitos pelo site aparecem aqui na hora.'],
    historico: ['Histórico vazio', 'Entregas finalizadas e canceladas ficam aqui.'],
  }[tab];
  return <div class="empty"><div class="display">{text[0]}</div><p>{text[1]}</p></div>;
}

function Settings({ user }) {
  const [nav, setNav] = useState(navApp());
  return (
    <div style="display:grid;gap:12px">
      <div class="card">
        <strong>App de navegação (botão Abrir GPS)</strong>
        <div class="row" style="margin-top:10px">
          {[['google', 'Google Maps'], ['waze', 'Waze']].map(([id, label]) => (
            <button key={id} class={`btn ${nav === id ? 'btn-primary' : ''}`} onClick={() => { setNavApp(id); setNav(id); }}>{label}</button>
          ))}
        </div>
      </div>
      <div class="card">
        <strong>Localização</strong>
        <p class="small muted">Durante uma entrega o app envia sua posição a cada ~10 segundos para o link de rastreio do cliente, mesmo com a tela desligada. Para isso, permita a localização “o tempo todo” / “durante o uso”.</p>
        <button class="btn btn-block" onClick={() => { requestPermissions(); getMyPosition().then(() => toast('GPS funcionando ✓')).catch(() => toast('GPS sem permissão', true)); }}>Testar GPS</button>
      </div>
      <div class="card small muted">
        <div>Conectado como <strong style="color:var(--text)">{BRAND.courierName} (admin)</strong></div>
        <div>Aparelho: {user.uid.slice(0, 6).toUpperCase()} · versão {appVersion()} {isNative ? '' : '(navegador)'}</div>
        <div>Site: motoboysblumenau.com.br</div>
      </div>
    </div>
  );
}

render(<App />, document.getElementById('root'));
