const API_URL = 'https://script.google.com/macros/s/AKfycbzu9SJzGSrGuuQuAAuhlUvEww462t0l29TzeilAhuTHaAH-nIesl24eFB6Gs83KjCzaNA/exec?action=getData';
const DB_KEY = 'VIGIAI_DB_LOCAL_V2';
const STATE_KEY = 'VIGIAI_STATE_V2';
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

try {
  const dbSalvo = localStorage.getItem(DB_KEY);
  if (dbSalvo) db = Object.assign(db, JSON.parse(dbSalvo));
  const stSalvo = localStorage.getItem(STATE_KEY);
  if (stSalvo) estado = Object.assign(estado, JSON.parse(stSalvo));
} catch (e) {}

async function sincronizarDados() {
  const lista = document.getElementById('lista-roteiro');
  if (lista && !db.modelos.length) {
    lista.innerHTML = '<p style="color:#fde68a;font-size:13px;">Conectando ao banco de dados...</p>';
  }
  try {
    const resp = await fetch(API_URL + '&t=' + Date.now(), {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store'
    });
    if (!resp.ok) throw new Error('Status HTTP ' + resp.status);
    const data = await resp.json();
    if (!data || typeof data !== 'object') throw new Error('Resposta inválida');

    db = Object.assign(db, data);
    localStorage.setItem(DB_KEY, JSON.stringify(db));

    if (!estado.playlistId && db.playlists && db.playlists.length) {
      estado.playlistId = db.playlists[0].id;
    }
    renderizar();
  } catch (err) {
    console.error('Erro na sincronização:', err);
    if (lista) {
      lista.innerHTML = `<p style="color:#f87171;font-size:13px;"><b>Erro ao buscar dados:</b><br>${err.message}</p>`;
    }
  }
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

// Busca de Música (Local + Internet via Apps Script)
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
    `).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhuma música encontrada no acervo.</p>');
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

  box.innerHTML = '<p style="color:#fde68a;font-size:12px;">Buscando músicas na internet...</p>';
  const baseApi = API_URL.split('?')[0];

  try {
    const resp = await fetch(`${baseApi}?action=searchOnline&q=${encodeURIComponent(q)}&t=${Date.now()}`);
    const lista = await resp.json();

    if (!Array.isArray(lista) || !lista.length) {
      box.innerHTML = '<p style="color:#94a3b8;font-size:12px;">Nenhuma música encontrada na busca online.</p>';
      return;
    }

    box.innerHTML = `<div style="font-size:11px;color:#fde68a;font-weight:700;margin-bottom:6px;">RESULTADOS DA INTERNET (${lista.length})</div>` +
      lista.map(it => `
        <div class="search-result-item">
          <div>
            <div style="font-weight:700;font-size:13px;">${it.titulo}</div>
            <div style="font-size:11px;color:#94a3b8;">${it.interprete}</div>
          </div>
          <button class="btn-green" onclick="baixarEProjetarWeb('${it.titulo.replace(/'/g, "\\'")}', '${it.interprete.replace(/'/g, "\\'")}')">Baixar e Projetar</button>
        </div>
      `).join('');
  } catch (err) {
    box.innerHTML = '<p style="color:#f87171;font-size:12px;">Erro ao consultar a internet pelo servidor.</p>';
  }
}

async function baixarEProjetarWeb(titulo, interprete) {
  const baseApi = API_URL.split('?')[0];
  try {
    const resp = await fetch(`${baseApi}?action=getLyrics&titulo=${encodeURIComponent(titulo)}&interprete=${encodeURIComponent(interprete)}&t=${Date.now()}`);
    const res = await resp.json();
    if (!res || !res.ok || !res.letra) {
      alert('Não foi possível obter a letra completa automaticamente para "' + titulo + '".');
      return;
    }
    const blocos = String(res.letra).split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
    const slides = blocos.map((b, i) => ({
      tipo: i === 1 ? 'refrao' : 'estrofe',
      rotulo: i === 1 ? 'Refrão' : `Estrofe ${i + 1}`,
      texto: b
    }));
    fecharModalBusca();
    estado = { ...estado, modo: 'slide', itemId: 'WEB-' + Date.now(), titulo, isMusic: true, slides, indice: 0, blackout: false };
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

  // Secretaria resumo
  const secResumo = document.getElementById('secretaria-resumo');
  if (secResumo) {
    secResumo.innerHTML = [
      { label: 'Músicas no Acervo', val: (db.musicas || []).length },
      { label: 'Horários (Playlists)', val: (db.playlists || []).length },
      { label: 'Modelos de Missa', val: (db.modelos || []).length },
      { label: 'Avisos Ativos', val: (db.recados || []).filter(r => r.ativo).length }
    ].map(c => `
      <div style="background:#161f33;border:1px solid #263248;border-radius:12px;padding:18px;">
        <div style="font-size:12px;color:#94a3b8;font-weight:700;">${c.label}</div>
        <div style="font-size:32px;color:#fde68a;font-weight:800;margin-top:6px;">${c.val}</div>
      </div>
    `).join('');
  }

  // Seletor clicável de missas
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
      : '<p style="color:#94a3b8;font-size:13px;">Clique em <b>Atualizar Dados</b> para carregar o roteiro da missa.</p>';
  }

  const grade = document.getElementById('grade-slides');
  if (grade) {
    document.getElementById('titulo-item-ativo').textContent = estado.titulo;
    document.getElementById('contador-slides').textContent = estado.modo === 'slide' ? `${estado.indice + 1}/${estado.slides.length}` : 'Capa';
    grade.innerHTML = estado.slides.map((s, i) => `
      <div class="slide-card ${s.tipo === 'refrao' ? 'refrao' : ''} ${i === estado.indice ? 'active' : ''}" onclick="selecionarSlide(${i})">
        <div class="slide-label">${s.rotulo || `Slide ${i + 1}`}</div>
        ${estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto}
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
if (document.getElementById('lista-roteiro') || document.getElementById('secretaria-resumo')) sincronizarDados();
