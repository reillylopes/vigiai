const API_URL = 'https://script.google.com/macros/s/AKfycbzu9SJzGSrGuuQuAAuhlUvEww462t0l29TzeilAhuTHaAH-nIesl24eFB6Gs83KjCzaNA/exec?action=getData';
const DB_KEY = 'VIGIAI_DB_LOCAL_V2';
const STATE_KEY = 'VIGIAI_STATE_V2';
const SYNC_META_KEY = 'VIGIAI_SYNC_META_V2';
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('VIGIAI_CHANNEL_V2') : null;

let db = {
  config: { corRefrao: '#FDE68A', corTexto: '#FFFFFF', visibilidadeFundoPct: 40, tamanhoFontePx: 54 },
  musicas: [],
  oracoesFixas: [],
  oracoesEucaristicas: [],
  modelos: [],
  playlists: [],
  recados: [],
  imagensDrive: []
};

let estado = {
  modo: 'capa',
  playlistId: '',
  itemId: '',
  titulo: 'Capa da Semana',
  isMusic: false,
  slides: [],
  indice: 0,
  blackout: false,
  mostrarRelogio: false
};

let abaSecretaria = 'resumo';

try {
  const dbSalvo = localStorage.getItem(DB_KEY);
  if (dbSalvo) db = Object.assign(db, JSON.parse(dbSalvo));
  const stSalvo = localStorage.getItem(STATE_KEY);
  if (stSalvo) estado = Object.assign(estado, JSON.parse(stSalvo));
} catch (e) {}

function lerMetaSync() {
  try { return JSON.parse(localStorage.getItem(SYNC_META_KEY) || '{}'); } catch (e) { return {}; }
}

function salvarMetaSync(meta) {
  localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
}

function atualizarStatusSync(texto, ok) {
  const el = document.getElementById('sync-status');
  if (!el) return;
  el.textContent = texto;
  el.className = 'sync-status ' + (ok ? 'ok' : 'wait');
}

async function sincronizarDados() {
  const metaAnterior = lerMetaSync();
  atualizarStatusSync('● Sincronizando...', false);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    const resp = await fetch(`${API_URL}&t=${Date.now()}`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (!data || typeof data !== 'object' || !Array.isArray(data.musicas)) {
      throw new Error('JSON inesperado do Apps Script');
    }

    db = Object.assign({}, db, data);
    localStorage.setItem(DB_KEY, JSON.stringify(db));

    const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    salvarMetaSync({ lastSync: agora, ok: true });

    if (!estado.playlistId && db.playlists?.length) {
      estado.playlistId = db.playlists[0].id;
    }

    atualizarStatusSync(`● Atualizado (${agora})`, true);
    renderizar();
  } catch (err) {
    console.warn('Falha ao sincronizar com Apps Script:', err);
    if (metaAnterior.lastSync && (db.musicas?.length || db.modelos?.length)) {
      atualizarStatusSync(`● Base local (${metaAnterior.lastSync})`, false);
    } else {
      atualizarStatusSync(`● Sem conexão (${err.name === 'AbortError' ? 'tempo esgotado' : 'erro API'})`, false);
    }
    renderizar();
  }
}

function baixarBackupLocal() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vigiai-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function getPlaylistAtual() {
  return (db.playlists || []).find(p => p.id === estado.playlistId) || (db.playlists || [])[0] || null;
}

function getModeloAtual() {
  const pl = getPlaylistAtual();
  const modId = (pl && pl.modeloId) || 'MOD-SEMANA';
  return (db.modelos || []).find(m => m.id === modId) || (db.modelos || [])[0] || null;
}

function getImagemCapa() {
  const pl = getPlaylistAtual();
  const mod = getModeloAtual();
  if (pl && pl.imagemEvangelhoUrl) return pl.imagemEvangelhoUrl;
  if (mod && mod.imagemEvangelhoUrl) return mod.imagemEvangelhoUrl;
  if (db.imagensDrive && db.imagensDrive.length) return db.imagensDrive[0].url;
  return '';
}

function toggleMassMenu(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById('mass-popover');
  if (pop) pop.classList.toggle('open');
}

document.addEventListener('click', () => {
  const pop = document.getElementById('mass-popover');
  if (pop) pop.classList.remove('open');
});

function escolherMissa(id) {
  estado.playlistId = id;
  estado.modo = 'capa';
  estado.itemId = '';
  estado.titulo = 'Capa da Semana';
  estado.slides = [];
  estado.indice = 0;
  const pop = document.getElementById('mass-popover');
  if (pop) pop.classList.remove('open');
  emitirEstado();
}

function mudarAbaSecretaria(aba, btn) {
  abaSecretaria = aba;
  document.querySelectorAll('.sec-tab').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderizarSecretaria();
}

function renderizarSecretaria() {
  const box = document.getElementById('secretaria-conteudo');
  if (!box) return;

  if (abaSecretaria === 'resumo') {
    const meta = lerMetaSync();
    box.innerHTML = `
      <h2 style="color:#fde68a;margin-bottom:6px;">Resumo do Banco de Dados</h2>
      <p style="color:#94a3b8;font-size:13px;margin-bottom:18px;">
        Base local no navegador ${meta.lastSync ? `(última sync: ${meta.lastSync})` : '(aguardando primeira sync)'}.
      </p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;">
        <div class="sec-card"><div style="font-size:12px;color:#94a3b8;font-weight:700;">Músicas no Acervo</div><div style="font-size:32px;color:#fde68a;font-weight:800;margin-top:4px;">${(db.musicas || []).length}</div></div>
        <div class="sec-card"><div style="font-size:12px;color:#94a3b8;font-weight:700;">Horários (Playlists)</div><div style="font-size:32px;color:#fde68a;font-weight:800;margin-top:4px;">${(db.playlists || []).length}</div></div>
        <div class="sec-card"><div style="font-size:12px;color:#94a3b8;font-weight:700;">Modelos de Missa</div><div style="font-size:32px;color:#fde68a;font-weight:800;margin-top:4px;">${(db.modelos || []).length}</div></div>
        <div class="sec-card"><div style="font-size:12px;color:#94a3b8;font-weight:700;">Avisos Ativos</div><div style="font-size:32px;color:#fde68a;font-weight:800;margin-top:4px;">${(db.recados || []).filter(r => r.ativo).length}</div></div>
      </div>`;
  } else if (abaSecretaria === 'musicas') {
    box.innerHTML = (db.musicas || []).map(m => `
      <div class="sec-card">
        <div style="font-weight:700;color:#fde68a;">${m.titulo}</div>
        <div style="font-size:12px;color:#94a3b8;margin-top:2px;">${m.momento} • ${m.interprete}</div>
        <div style="font-size:12px;color:#cbd5e1;margin-top:8px;white-space:pre-line;">${(m.refrao || '').slice(0, 180)}</div>
      </div>`).join('') || '<p style="color:#94a3b8;">Nenhuma música carregada.</p>';
  } else if (abaSecretaria === 'playlists') {
    box.innerHTML = (db.playlists || []).map(p => `
      <div class="sec-card">
        <div style="font-weight:700;color:#7dd3fc;">${p.nome}</div>
        <div style="font-size:12px;color:#94a3b8;margin-top:2px;">Modelo: ${p.modeloId} • Músicas vinculadas: ${(p.musicaIds || []).length}</div>
      </div>`).join('') || '<p style="color:#94a3b8;">Nenhum horário cadastrado.</p>';
  } else if (abaSecretaria === 'modelos') {
    box.innerHTML = (db.modelos || []).map(mod => `
      <div class="sec-card">
        <div style="font-weight:700;color:#fde68a;">${mod.nome} (${mod.id})</div>
        <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Salmo: ${mod.salmoRefrao || '—'}</div>
        <div style="font-size:12px;color:#94a3b8;margin-top:2px;">Leituras: ${(mod.leituras || []).map(l => l.titulo).join(', ') || '—'}</div>
      </div>`).join('') || '<p style="color:#94a3b8;">Nenhum modelo carregado.</p>';
  } else if (abaSecretaria === 'recados') {
    box.innerHTML = (db.recados || []).map(r => `
      <div class="sec-card">
        <div style="font-weight:700;color:${r.ativo ? '#4ade80' : '#94a3b8'};">${r.titulo} ${r.ativo ? '(Ativo)' : '(Inativo)'}</div>
        <div style="font-size:12.5px;color:#cbd5e1;margin-top:4px;white-space:pre-line;">${r.texto}</div>
      </div>`).join('') || '<p style="color:#94a3b8;">Nenhum aviso cadastrado.</p>';
  }
}

function montarRoteiroCompleto() {
  const pl = getPlaylistAtual();
  const mod = getModeloAtual();
  if (!mod) return [];

  const itens = [];
  const musicasFixas = (mod.musicasFixasIds || []).map(id => (db.musicas || []).find(m => m.id === id)).filter(Boolean);
  const musicasHorario = ((pl && pl.musicaIds) || []).map(id => (db.musicas || []).find(m => m.id === id)).filter(Boolean);
  const todasMusicas = [...musicasFixas, ...musicasHorario];

  const addMusicas = (momentos) => {
    todasMusicas.forEach(m => {
      if (momentos.includes(m.momento)) {
        itens.push({
          id: 'MUS-' + m.id,
          titulo: m.titulo,
          sub: `${m.momento} • ${m.interprete}`,
          isMusic: true,
          slides: m.slides && m.slides.length ? m.slides : [{ tipo: 'refrao', rotulo: 'Refrão', texto: m.refrao || m.titulo }]
        });
      }
    });
  };

  const addOracao = (oraId) => {
    if (mod.oracoesIds && mod.oracoesIds.length && !mod.oracoesIds.includes(oraId)) return;
    const o = (db.oracoesFixas || []).find(x => x.id === oraId);
    if (!o) return;
    itens.push({
      id: o.id,
      titulo: o.titulo,
      sub: o.categoria,
      isMusic: false,
      slides: (o.slides || []).map((s, i) => ({ tipo: 'oracao', rotulo: `Resposta ${i + 1}`, texto: s.resposta || '' }))
    });
  };

  addMusicas(['Entrada', 'Ritos Iniciais']);
  addOracao('ORA-SAUDACAO');
  addMusicas(['Ato Penitencial']);
  addOracao('ORA-ATO-PENITENCIAL');
  addMusicas(['Glória']);
  addOracao('ORA-GLORIA');
  addOracao('ORA-COLETA');

  const leituras = Array.isArray(mod.leituras) ? mod.leituras : [];
  const l1 = leituras.find(l => (l.titulo || '').includes('1ª'));
  const l2 = leituras.find(l => (l.titulo || '').includes('2ª'));
  const ev = leituras.find(l => (l.titulo || '').toLowerCase().includes('evangelho'));

  const pushLeitura = (id, l) => {
    const blocos = String(l.texto || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    itens.push({
      id,
      titulo: l.titulo,
      sub: l.referencia || 'Liturgia da Palavra',
      isMusic: false,
      slides: blocos.map((b, i) => ({ tipo: 'leitura', rotulo: `${l.titulo} (${i + 1}/${blocos.length})`, texto: b }))
    });
  };

  if (l1 && l1.texto) pushLeitura('LIT-1', l1);
  if (mod.salmoRefrao || (mod.salmoEstrofes && mod.salmoEstrofes.length)) {
    const sSlides = [];
    const ests = mod.salmoEstrofes || [];
    ests.forEach((e, i) => {
      if (mod.salmoRefrao) sSlides.push({ tipo: 'refrao', rotulo: 'Refrão', texto: mod.salmoRefrao });
      sSlides.push({ tipo: 'estrofe', rotulo: `Estrofe ${i + 1}`, texto: e });
    });
    if (mod.salmoRefrao) sSlides.push({ tipo: 'refrao', rotulo: 'Refrão', texto: mod.salmoRefrao });
    itens.push({ id: 'SALMO', titulo: 'Salmo Responsorial', sub: 'Liturgia da Palavra', isMusic: false, slides: sSlides });
  }
  if (l2 && l2.texto) pushLeitura('LIT-2', l2);
  addMusicas(['Aclamação ao Evangelho']);
  if (ev && ev.texto) pushLeitura('LIT-EV', ev);

  addOracao('ORA-CREIO');
  addOracao('ORA-PRECES');
  addMusicas(['Ofertório']);
  addOracao('ORA-SOBRE-OFERENDAS');
  addMusicas(['Santo']);
  addOracao('ORA-SANTO-REZADO');

  const oe = (db.oracoesEucaristicas || []).find(x => x.id === mod.oracaoEucaristicaId);
  if (oe) {
    itens.push({
      id: oe.id,
      titulo: oe.nome,
      sub: 'Liturgia Eucarística',
      isMusic: false,
      slides: (oe.respostas || []).map((r, i) => ({ tipo: 'oracao', rotulo: `Resposta ${i + 1}`, texto: r.resposta || '' }))
    });
  }

  addOracao('ORA-CORDEIRO-REZADO');
  addMusicas(['Comunhão']);
  addOracao('ORA-POS-COMUNHAO');

  const avisos = (db.recados || []).filter(r => r.ativo);
  if (avisos.length) {
    const rSlides = [];
    avisos.forEach(r => rSlides.push({ tipo: 'recado', rotulo: r.titulo, texto: `${r.titulo.toUpperCase()}\n\n${r.texto}` }));
    itens.push({ id: 'AVISOS', titulo: 'Avisos Paroquiais', sub: 'Comunidade', isMusic: false, slides: rSlides });
  }

  addOracao('ORA-BENCAO-ENVIO');
  addMusicas(['Final / Mariano', 'Geral']);
  return itens;
}

function abrirModalBusca() {
  const m = document.getElementById('modal-busca');
  if (m) m.classList.add('open');
  const inp = document.getElementById('input-busca-musica');
  if (inp) { inp.value = ''; inp.focus(); }
  const web = document.getElementById('resultados-busca-web');
  if (web) web.innerHTML = '';
  renderizarBuscaLocal();
}

function fecharModalBusca() {
  const m = document.getElementById('modal-busca');
  if (m) m.classList.remove('open');
}

function renderizarBuscaLocal() {
  const q = (document.getElementById('input-busca-musica')?.value || '').toLowerCase().trim();
  const box = document.getElementById('resultados-busca-local');
  if (!box) return;
  const achados = (db.musicas || []).filter(m =>
    `${m.titulo} ${m.interprete} ${m.momento} ${m.refrao || ''}`.toLowerCase().includes(q)
  ).slice(0, 12);

  box.innerHTML = `<div style="font-size:11px;color:#94a3b8;font-weight:700;margin-bottom:6px;">ACERVO DA PARÓQUIA (${achados.length})</div>` +
    (achados.map(m => `
      <div class="search-result-item">
        <div>
          <div style="font-weight:700;font-size:13px;">${m.titulo}</div>
          <div style="font-size:11px;color:#94a3b8;">${m.interprete} • ${m.momento}</div>
        </div>
        <button class="btn-green" onclick="projetarMusicaDireta('${m.id}')">Projetar</button>
      </div>
    `).join('') || '<p style="color:#94a3b8;font-size:12px;">Não encontrada no acervo local. Clique em <b>Buscar na Internet</b>.</p>');
}

function projetarMusicaDireta(mid) {
  const m = (db.musicas || []).find(x => x.id === mid);
  if (!m) return;
  fecharModalBusca();
  estado = {
    ...estado,
    modo: 'slide',
    itemId: 'MUS-' + m.id,
    titulo: m.titulo,
    isMusic: true,
    slides: m.slides && m.slides.length ? m.slides : [{ tipo: 'refrao', rotulo: 'Refrão', texto: m.refrao || m.titulo }],
    indice: 0,
    blackout: false
  };
  emitirEstado();
}

async function buscarMusicaNaInternet() {
  const q = (document.getElementById('input-busca-musica')?.value || '').trim();
  const box = document.getElementById('resultados-busca-web');
  if (!q || !box) return;

  box.innerHTML = '<p style="color:#fde68a;font-size:12px;">Buscando música na internet...</p>';
  const baseApi = API_URL.split('?')[0];

  try {
    const resp = await fetch(`${baseApi}?action=searchOnline&q=${encodeURIComponent(q)}&t=${Date.now()}`);
    const lista = await resp.json();

    if (!Array.isArray(lista) || !lista.length) {
      box.innerHTML = '<p style="color:#94a3b8;font-size:12px;">Nenhuma música encontrada na busca online.</p>';
      return;
    }

    box.innerHTML = `<div style="font-size:11px;color:#fde68a;font-weight:700;margin-bottom:6px;">INTERNET (SLIDE TEMPORÁRIO)</div>` +
      lista.map(it => `
        <div class="search-result-item">
          <div>
            <div style="font-weight:700;font-size:13px;">${it.titulo}</div>
            <div style="font-size:11px;color:#94a3b8;">${it.interprete}</div>
          </div>
          <button class="btn-green" onclick="baixarEProjetarTemporario('${it.titulo.replace(/'/g, "\\'")}', '${it.interprete.replace(/'/g, "\\'")}')">Projetar 1 Slide</button>
        </div>
      `).join('');
  } catch (err) {
    box.innerHTML = '<p style="color:#f87171;font-size:12px;">Erro ao consultar a internet pelo servidor.</p>';
  }
}

async function baixarEProjetarTemporario(titulo, interprete) {
  const baseApi = API_URL.split('?')[0];
  try {
    const resp = await fetch(`${baseApi}?action=getLyrics&titulo=${encodeURIComponent(titulo)}&interprete=${encodeURIComponent(interprete)}&t=${Date.now()}`);
    const res = await resp.json();
    if (!res || !res.ok || !res.letra) {
      alert('Não foi possível obter a letra completa automaticamente para "' + titulo + '".');
      return;
    }

    fecharModalBusca();
    estado = {
      ...estado,
      modo: 'slide',
      itemId: 'TEMP-' + Date.now(),
      titulo: titulo + ' (Temporário)',
      isMusic: true,
      slides: [{ tipo: 'estrofe', rotulo: 'Slide Temporário', texto: String(res.letra).trim() }],
      indice: 0,
      blackout: false
    };
    emitirEstado();
  } catch (err) {
    alert('Falha ao baixar a letra: ' + err.message);
  }
}

function emitirEstado() {
  localStorage.setItem(STATE_KEY, JSON.stringify(estado));
  if (bc) bc.postMessage(estado);
  renderizar();
}

if (bc) bc.onmessage = (ev) => { estado = Object.assign(estado, ev.data); renderizar(); };
window.addEventListener('storage', (e) => {
  if (e.key === STATE_KEY && e.newValue) { estado = Object.assign(estado, JSON.parse(e.newValue)); renderizar(); }
  if (e.key === DB_KEY && e.newValue) { db = Object.assign(db, JSON.parse(e.newValue)); renderizar(); }
});

setInterval(() => {
  const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = document.getElementById('painel-relogio');
  const m = document.getElementById('mirror-clock');
  const t = document.getElementById('telao-clock');
  if (p) p.textContent = hora;
  if (m) { m.textContent = hora; m.style.display = estado.mostrarRelogio ? 'block' : 'none'; }
  if (t) { t.textContent = hora; t.style.display = (estado.mostrarRelogio && !estado.blackout) ? 'block' : 'none'; }
}, 1000);

function abrirTelao() {
  emitirEstado();
  window.open('telao.html', 'VigiaiTelao', 'popup=yes,width=1280,height=720,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=no');
}

function alternarTelaCheia() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  else document.exitFullscreen().catch(() => {});
}

function selecionarItem(id) {
  const item = montarRoteiroCompleto().find(x => x.id === id);
  if (!item) return;
  estado = { ...estado, modo: 'slide', itemId: item.id, titulo: item.titulo, isMusic: item.isMusic, slides: item.slides, indice: 0, blackout: false };
  emitirEstado();
}

function selecionarSlide(idx) { estado.indice = idx; estado.blackout = false; emitirEstado(); }
function proximoSlide() { if (estado.modo === 'slide' && estado.slides.length) { estado.indice = (estado.indice + 1) % estado.slides.length; emitirEstado(); } }
function slideAnterior() { if (estado.modo === 'slide' && estado.slides.length) { estado.indice = (estado.indice - 1 + estado.slides.length) % estado.slides.length; emitirEstado(); } }
function voltarParaInicio() { estado = { ...estado, modo: 'capa', itemId: '', titulo: 'Capa da Semana', slides: [], indice: 0, blackout: false }; emitirEstado(); }
function toggleBlackout() { estado.blackout = !estado.blackout; emitirEstado(); }
function toggleRelogio() { estado.mostrarRelogio = !estado.mostrarRelogio; emitirEstado(); }

function renderizar() {
  const roteiro = montarRoteiroCompleto();
  const capa = getImagemCapa();
  const corRef = (db.config && db.config.corRefrao) || '#FDE68A';
  const corTxt = (db.config && db.config.corTexto) || '#FFFFFF';

  const meta = lerMetaSync();
  if (meta.lastSync && (db.musicas?.length || db.modelos?.length)) {
    atualizarStatusSync(`● Base local (${meta.lastSync})`, false);
  }

  renderizarSecretaria();

  const plAtual = getPlaylistAtual();
  const lblMass = document.getElementById('label-mass-ativa');
  const popMass = document.getElementById('mass-popover');
  if (lblMass) lblMass.textContent = plAtual ? plAtual.nome : 'Selecionar Missa';
  if (popMass) {
    popMass.innerHTML = (db.playlists || []).map(p => `
      <button class="mass-option ${plAtual && p.id === plAtual.id ? 'active' : ''}" onclick="escolherMissa('${p.id}')">
        <span>${p.nome}</span>
        ${plAtual && p.id === plAtual.id ? '<span>●</span>' : ''}
      </button>
    `).join('') || '<div style="padding:10px;color:#94a3b8;font-size:12px;">Sem horários cadastrados</div>';
  }

  const lista = document.getElementById('lista-roteiro');
  if (lista) {
    lista.innerHTML = roteiro.length
      ? roteiro.map(it => `
          <div class="playlist-item ${estado.itemId === it.id ? 'active' : ''}" onclick="selecionarItem('${it.id}')">
            <div class="t">${it.titulo}</div>
            <div class="s">${it.sub}</div>
          </div>
        `).join('')
      : '<p style="color:#94a3b8;font-size:13px;">Aguardando sincronização do banco de dados...</p>';
  }

  const grade = document.getElementById('grade-slides');
  if (grade) {
    document.getElementById('titulo-item-ativo').textContent = estado.titulo;
    document.getElementById('contador-slides').textContent = estado.modo === 'slide' ? `${estado.indice + 1}/${estado.slides.length}` : 'Capa';
    grade.innerHTML = estado.slides.map((s, i) => `
      <div class="slide-card ${s.tipo === 'refrao' ? 'refrao' : 'estrofe'} ${i === estado.indice ? 'active' : ''}" onclick="selecionarSlide(${i})">
        <div class="slide-label">${s.rotulo || `Slide ${i + 1}`}</div>
        <div>${estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto}</div>
      </div>
    `).join('');
  }

  const btnClock = document.getElementById('btn-toggle-clock');
  if (btnClock) btnClock.textContent = estado.mostrarRelogio ? 'Ocultar do Telão' : 'Mostrar no Telão';

  const mb = document.getElementById('mirror-box');
  const mt = document.getElementById('mirror-text');
  const mo = document.getElementById('mirror-overlay');
  if (mb && mt && mo) {
    mb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    if (estado.blackout) { mo.style.opacity = '1'; mt.textContent = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      mo.style.opacity = '0.55';
      mt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      mt.textContent = estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto;
    } else {
      mo.style.opacity = '0';
      mt.style.color = corRef;
      mt.textContent = capa ? '' : 'CAPA DA SEMANA';
    }
  }

  const tb = document.getElementById('telao-body');
  const tt = document.getElementById('telao-text');
  const to = document.getElementById('telao-overlay');
  if (tb && tt && to) {
    tb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    if (estado.blackout) { to.style.opacity = '1'; tt.textContent = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      to.style.opacity = '0.55';
      tt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      tt.textContent = estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto;
    } else {
      to.style.opacity = '0';
      tt.style.color = corRef;
      tt.textContent = capa ? '' : 'VIGIAÍ';
    }
  }
}

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight') proximoSlide();
  if (e.key === 'ArrowLeft') slideAnterior();
  if (e.key.toLowerCase() === 'b') toggleBlackout();
});

renderizar();
if (document.getElementById('lista-roteiro') || document.getElementById('secretaria-conteudo')) sincronizarDados();
