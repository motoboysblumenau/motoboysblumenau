import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { collection, deleteDoc, doc, onSnapshot, orderBy, query, updateDoc } from 'firebase/firestore';
import '@shared/theme.css';
import './admin.css';
import logo from '@shared/logo.png';
import { auth, db } from '@shared/firebase.js';
import { watchDeliveries } from '@shared/deliveries.js';
import { stageOf, ACTIVE_STAGES } from '@shared/stages.js';
import { brl, dateTime, whatsappLink, onlyDigits } from '@shared/format.js';
import { Toaster, toast, DeliveryCard, DeliveryDetail, DeliveryForm } from '@shared/components.jsx';

const ADMIN_EMAIL = 'motoboysblumenau@gmail.com';

function App() {
  const [user, setUser] = useState(undefined);
  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u && !u.isAnonymous ? u : null)), []);
  if (user === undefined) return <div class="center" style="min-height:100dvh"><div class="spin" /></div>;
  if (!user) return <Login />;
  return <Panel user={user} />;
}

function Login() {
  const [email, setEmail] = useState(ADMIN_EMAIL);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await signInWithEmailAndPassword(auth, email.trim(), pass); }
    catch { setErr('E-mail ou senha incorretos.'); }
    finally { setBusy(false); }
  }
  async function reset() {
    try { await sendPasswordResetEmail(auth, email.trim()); toast('Enviamos um link de nova senha para o e-mail.'); }
    catch { toast('Não foi possível enviar o e-mail.', true); }
  }
  return (
    <div class="login">
      <form class="card login-card" onSubmit={submit}>
        <img src={logo} alt="" class="login-logo" />
        <div class="display" style="font-size:32px;text-align:center">Painel Admin</div>
        <p class="muted small" style="text-align:center;margin-top:0">Motoboys Blumenau</p>
        <label class="field"><span>E-mail</span><input class="input" type="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} autocomplete="username" /></label>
        <label class="field"><span>Senha</span><input class="input" type="password" value={pass} onInput={(e) => setPass(e.currentTarget.value)} autocomplete="current-password" /></label>
        {err ? <p style="color:var(--red);margin:0 0 10px">{err}</p> : null}
        <button class="btn btn-primary btn-block" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <button type="button" class="btn btn-ghost btn-block small" style="margin-top:6px" onClick={reset}>Esqueci a senha</button>
      </form>
      <Toaster />
    </div>
  );
}

const SECTIONS = [
  { id: 'entregas', label: 'Entregas', icon: '📦' },
  { id: 'nova', label: 'Nova entrega', icon: '➕' },
  { id: 'aparelhos', label: 'Aparelhos', icon: '📱' },
  { id: 'motoboys', label: 'Cadastros de motoboys', icon: '🏍️' },
];

const FILTERS = [
  { id: 'novos', label: 'Novos', test: (s) => s === 'novo' },
  { id: 'andamento', label: 'Em andamento', test: (s) => ACTIVE_STAGES.includes(s) },
  { id: 'entregues', label: 'Entregues', test: (s) => s === 'entregue' },
  { id: 'canceladas', label: 'Canceladas', test: (s) => s === 'cancelado' },
  { id: 'todas', label: 'Todas', test: () => true },
];

const webPlatform = {
  position: null,
  getMyPosition: () => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), reject, { timeout: 10000 },
  )),
  openGps: (p) => window.open(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`, '_blank'),
  share: async ({ text, url }) => {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Link de rastreio copiado');
  },
};

function Panel({ user }) {
  const [section, setSection] = useState('entregas');
  const [list, setList] = useState(null);
  const [denied, setDenied] = useState(false);
  const [filter, setFilter] = useState('novos');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [devicesPending, setDevicesPending] = useState(0);

  useEffect(() => watchDeliveries(setList, (e) => { if (e.code === 'permission-denied') setDenied(true); else toast(e.message, true); }), []);
  useEffect(() => onSnapshot(collection(db, 'appDevices'), (s) => setDevicesPending(s.docs.filter((d) => !d.data().approved).length), () => {}), []);

  const counts = useMemo(() => {
    const c = {};
    FILTERS.forEach((f) => { c[f.id] = (list || []).filter((d) => f.test(stageOf(d))).length; });
    return c;
  }, [list]);

  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter);
    const q = search.trim().toLowerCase();
    return (list || []).filter((d) => f.test(stageOf(d))).filter((d) => !q || [d.customerName, d.phone, d.protocol, d.pickupAddress, d.deliveryAddress].join(' ').toLowerCase().includes(q));
  }, [list, filter, search]);

  if (denied) {
    return (
      <div class="center" style="min-height:100dvh">
        <div class="display" style="font-size:28px">Sem acesso de administrador</div>
        <p class="muted">A conta {user.email} não tem permissão neste painel.</p>
        <button class="btn" onClick={() => signOut(auth)}>Sair</button>
      </div>
    );
  }

  const open = (list || []).find((d) => d.id === openId);
  const editing = (list || []).find((d) => d.id === editId);
  const revenue = (list || []).filter((d) => stageOf(d) === 'entregue').reduce((s, d) => s + Number(d.estimatedPrice || 0), 0);

  return (
    <div class="admin">
      <aside class="side">
        <div class="side-brand"><img src={logo} alt="" /><div><div class="display" style="font-size:20px">Motoboys <span style="color:var(--yellow)">Blumenau</span></div><div class="small muted">Painel admin</div></div></div>
        <nav>
          {SECTIONS.map((s) => (
            <button key={s.id} class={section === s.id ? 'on' : ''} onClick={() => { setSection(s.id); setOpenId(null); setEditId(null); }}>
              <span>{s.icon}</span>{s.label}
              {s.id === 'entregas' && counts.novos ? <b class="pill">{counts.novos}</b> : null}
              {s.id === 'aparelhos' && devicesPending ? <b class="pill">{devicesPending}</b> : null}
            </button>
          ))}
        </nav>
        <div class="side-foot small muted">
          <div>{user.email}</div>
          <button class="btn btn-sm btn-ghost" onClick={() => signOut(auth)}>Sair</button>
        </div>
      </aside>

      <main class="content">
        {section === 'entregas' ? (
          <div class={`split ${open || editing ? 'has-detail' : ''}`}>
            <div class="col-list">
              <div class="kpis">
                <div class="card kpi"><span class="small muted">Novos</span><strong>{counts.novos}</strong></div>
                <div class="card kpi"><span class="small muted">Em andamento</span><strong>{counts.andamento}</strong></div>
                <div class="card kpi"><span class="small muted">Entregues</span><strong>{counts.entregues}</strong></div>
                <div class="card kpi"><span class="small muted">Faturado</span><strong>{brl(revenue)}</strong></div>
              </div>
              <div class="filters">
                {FILTERS.map((f) => <button key={f.id} class={`chipbtn ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>{f.label} <span>{counts[f.id]}</span></button>)}
              </div>
              <input class="input" placeholder="Buscar por nome, telefone, protocolo ou endereço" value={search} onInput={(e) => setSearch(e.currentTarget.value)} style="margin-bottom:10px" />
              {list === null ? <div class="center"><div class="spin" /></div> : null}
              <div class="cards">
                {shown.map((d) => <DeliveryCard key={d.id} d={d} onOpen={(id) => { setEditId(null); setOpenId(id); }} />)}
                {list && !shown.length ? <div class="empty">Nada por aqui.</div> : null}
              </div>
            </div>
            {editing ? (
              <div class="col-detail">
                <div class="detail-head"><strong>Editar #{editing.protocol || editing.id}</strong><button class="btn btn-sm" onClick={() => setEditId(null)}>Fechar</button></div>
                <div class="pad"><DeliveryForm initial={editing} source="manual_admin" onCancel={() => setEditId(null)} onDone={(id) => { setEditId(null); setOpenId(id); }} /></div>
              </div>
            ) : open ? (
              <div class="col-detail">
                <div class="detail-head"><strong>#{open.protocol || open.id}</strong><button class="btn btn-sm" onClick={() => setOpenId(null)}>Fechar</button></div>
                <DeliveryDetail d={open} platform={webPlatform} onEdit={() => setEditId(open.id)} />
              </div>
            ) : null}
          </div>
        ) : null}

        {section === 'nova' ? (
          <div class="narrow">
            <h1 class="display h1">Nova entrega manual</h1>
            <p class="muted">Para pedidos que chegam pelo WhatsApp. A entrega já aparece no app com a rota gerada.</p>
            <DeliveryForm source="manual_admin" getMyPosition={webPlatform.getMyPosition} onDone={(id) => { setSection('entregas'); setFilter('andamento'); setOpenId(id); }} />
          </div>
        ) : null}

        {section === 'aparelhos' ? <Devices /> : null}
        {section === 'motoboys' ? <Motoboys /> : null}
      </main>
      <Toaster />
    </div>
  );
}

function Devices() {
  const [items, setItems] = useState(null);
  useEffect(() => onSnapshot(query(collection(db, 'appDevices'), orderBy('createdAt', 'desc')), (s) => setItems(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => toast(e.message, true)), []);
  const act = (id, data) => updateDoc(doc(db, 'appDevices', id), data).then(() => toast('Atualizado')).catch((e) => toast(e.message, true));
  return (
    <div class="narrow">
      <h1 class="display h1">Aparelhos do app</h1>
      <p class="muted">Cada celular com o APK aparece aqui na primeira vez que abre. Aprove uma vez e ele entra direto como administrador, sem senha.</p>
      {items === null ? <div class="spin" /> : null}
      {items && !items.length ? <div class="empty">Nenhum aparelho ainda. Abra o app no celular.</div> : null}
      <div style="display:grid;gap:10px">
        {(items || []).map((d) => (
          <div class="card row" style="align-items:center" key={d.id}>
            <div style="flex:1">
              <strong>{d.name}</strong> <span class={`chip ${d.approved ? 'chip-entregue' : 'chip-novo'}`}>{d.approved ? 'Liberado' : 'Aguardando'}</span>
              <div class="small muted">Código {d.code} · {d.model} · app {d.appVersion}</div>
              <div class="small muted">Criado {dateTime(d.createdAt)}{d.lastSeenAt ? ` · visto ${dateTime(d.lastSeenAt)}` : ''}</div>
            </div>
            <div class="row" style="flex:0 0 auto;gap:6px">
              {d.approved
                ? <button class="btn btn-sm" onClick={() => act(d.id, { approved: false })}>Bloquear</button>
                : <button class="btn btn-sm btn-primary" onClick={() => act(d.id, { approved: true, approvedAt: new Date().toISOString() })}>Aprovar</button>}
              <button class="btn btn-sm btn-ghost" style="color:var(--red)" onClick={() => confirm('Remover este aparelho?') && deleteDoc(doc(db, 'appDevices', d.id))}>Remover</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Motoboys() {
  const [items, setItems] = useState(null);
  const [filter, setFilter] = useState('pendente');
  useEffect(() => onSnapshot(collection(db, 'motoboys'), (s) => setItems(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))), (e) => toast(e.message, true)), []);
  const shown = (items || []).filter((m) => filter === 'todos' || (m.status || 'pendente') === filter);
  const setStatus = (m, status) => updateDoc(doc(db, 'motoboys', m.id), { status, updatedAt: new Date().toISOString() }).then(() => toast('Cadastro atualizado')).catch((e) => toast(e.message, true));
  return (
    <div class="narrow">
      <h1 class="display h1">Cadastros de motoboys</h1>
      <p class="muted">Pessoas que se cadastraram pelo site em “Cadastro de motoboy”.</p>
      <div class="filters">
        {['pendente', 'aprovado', 'reprovado', 'todos'].map((f) => <button key={f} class={`chipbtn ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}
      </div>
      {items === null ? <div class="spin" /> : null}
      {items && !shown.length ? <div class="empty">Nenhum cadastro.</div> : null}
      <div style="display:grid;gap:10px">
        {shown.map((m) => (
          <div class="card" key={m.id}>
            <div class="row" style="align-items:center">
              <div style="flex:1">
                <strong>{m.name}</strong> <span class="small muted">· {m.city}</span>
                <div class="small muted">{m.phone} · cadastrado {dateTime(m.createdAt)} · status {m.status || 'pendente'}</div>
                <div class="small muted">{[m.hasBox ? 'tem baú' : '', m.hasMei ? 'tem MEI' : '', m.vehicle || ''].filter(Boolean).join(' · ')}</div>
              </div>
              <div class="row" style="flex:0 0 auto;gap:6px">
                {onlyDigits(m.phone) ? <a class="btn btn-sm btn-green" href={whatsappLink(m.phone)} target="_blank" rel="noopener">WhatsApp</a> : null}
                {m.status !== 'aprovado' ? <button class="btn btn-sm btn-primary" onClick={() => setStatus(m, 'aprovado')}>Aprovar</button> : null}
                {m.status !== 'reprovado' ? <button class="btn btn-sm" onClick={() => setStatus(m, 'reprovado')}>Reprovar</button> : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

render(<App />, document.getElementById('root'));
