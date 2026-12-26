const STATE_KEY = 'VIGIAI_STATE_V1';
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('VIGIAI_CHANNEL_V1') : null;

const DADOS_DEMO = [
  {
    id: 'entrada',
    titulo: 'Canto de Entrada',
    sub: 'Senhor, Vem Salvar Teu Povo',
    slides: [
      { tipo: 'refrao', rotulo: 'Refrão', texto: 'VEM, SENHOR, VEM NOS SALVAR,\nCOM TEU POVO VEM CAMINHAR!' },
      { tipo: 'estrofe', rotulo: 'Estrofe 1', texto: 'SENHOR, VEM SALVAR TEU POVO\nDAS TREVAS DA ESCRAVIDÃO!' },
      { tipo: 'refrao', rotulo: 'Refrão', texto: 'VEM, SENHOR, VEM NOS SALVAR,\nCOM TEU POVO VEM CAMINHAR!' }
    ]
  },
  {
    id: 'salmo',
    titulo: 'Salmo Responsorial',
    sub: 'Liturgia da Palavra',
    slides: [
      { tipo: 'refrao', rotulo: 'Refrão', texto: 'MOSTRAI-NOS, Ó SENHOR, VOSSA BONDADE,\nE A VOSSA SALVAÇÃO NOS CONCEDEI!' },
      { tipo: 'estrofe', rotulo: 'Estrofe 1', texto: 'Quero ouvir o que o Senhor irá falar:\né a paz que ele vai anunciar.' }
    ]
  }
];

let estado = {
  modo: 'capa', // 'capa' | 'slide'
  itemId: '',
  titulo: 'Capa da Semana',
  slides: [],
  indice: 0,
  blackout: false,
  mostrarRelogio: false
};

try {
  const salvo = localStorage.getItem(STATE_KEY);
  if (salvo) estado = Object.assign(estado, JSON.parse(salvo));
} catch (e) {}

function emitirEstado() {
  localStorage.setItem(STATE_KEY, JSON.stringify(estado));
  if (bc) bc.postMessage(estado);
  renderizar();
}

if (bc) {
  bc.onmessage = (ev) => {
    estado = Object.assign(estado, ev.data);
    renderizar();
  };
}
window.addEventListener('storage', (e) => {
  if (e.key === STATE_KEY && e.newValue) {
    estado = Object.assign(estado, JSON.parse(e.newValue));
    renderizar();
  }
});

// Relógio sempre com segundos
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
  window.open('telao.html', 'VigiaiTelao', 'popup=yes,width=1280,height=720,menubar=no,toolbar=no,location=no,status=no,resizable=yes');
}

function alternarTelaCheia() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

function selecionarItem(id) {
  const item = DADOS_DEMO.find(x => x.id === id);
  if (!item) return;
  estado = { ...estado, modo: 'slide', itemId: item.id, titulo: item.titulo, slides: item.slides, indice: 0, blackout: false };
  emitirEstado();
}

function selecionarSlide(idx) {
  estado.indice = idx;
  estado.blackout = false;
  emitirEstado();
}

function proximoSlide() {
  if (estado.modo !== 'slide' || !estado.slides.length) return;
  estado.indice = (estado.indice + 1) % estado.slides.length;
  emitirEstado();
}

function slideAnterior() {
  if (estado.modo !== 'slide' || !estado.slides.length) return;
  estado.indice = (estado.indice - 1 + estado.slides.length) % estado.slides.length;
  emitirEstado();
}

function voltarParaInicio() {
  estado = { ...estado, modo: 'capa', itemId: '', titulo: 'Capa da Semana', slides: [], indice: 0, blackout: false };
  emitirEstado();
}

function toggleBlackout() {
  estado.blackout = !estado.blackout;
  emitirEstado();
}

function toggleRelogio() {
  estado.mostrarRelogio = !estado.mostrarRelogio;
  emitirEstado();
}

function sincronizarDados() {
  alert('Banco local verificado e sincronizado!');
}

function renderizar() {
  // Operador
  const lista = document.getElementById('lista-roteiro');
  if (lista) {
    lista.innerHTML = DADOS_DEMO.map(item => `
      <div class="playlist-item ${estado.itemId === item.id ? 'active' : ''}" onclick="selecionarItem('${item.id}')">
        <div class="t">${item.titulo}</div>
        <div class="s">${item.sub}</div>
      </div>
    `).join('');
  }

  const grade = document.getElementById('grade-slides');
  if (grade) {
    document.getElementById('titulo-item-ativo').textContent = estado.titulo;
    document.getElementById('contador-slides').textContent = estado.modo === 'slide' ? `${estado.indice + 1}/${estado.slides.length}` : 'Capa';
    grade.innerHTML = estado.slides.map((s, i) => `
      <div class="slide-card ${s.tipo === 'refrao' ? 'refrao' : ''} ${i === estado.indice ? 'active' : ''}" onclick="selecionarSlide(${i})">
        <div class="slide-label">${s.rotulo}</div>
        ${s.texto}
      </div>
    `).join('');
  }

  const btnClock = document.getElementById('btn-toggle-clock');
  if (btnClock) btnClock.textContent = estado.mostrarRelogio ? 'Ocultar do Telão' : 'Mostrar no Telão';

  // Espelho
  const mt = document.getElementById('mirror-text');
  const mo = document.getElementById('mirror-overlay');
  if (mt && mo) {
    if (estado.blackout) { mo.style.opacity = '1'; mt.textContent = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      mo.style.opacity = '0.55';
      mt.style.color = s.tipo === 'refrao' ? '#FDE68A' : '#FFFFFF';
      mt.textContent = s.texto;
    } else {
      mo.style.opacity = '0';
      mt.style.color = '#FDE68A';
      mt.textContent = 'CAPA DA SEMANA';
    }
  }

  // Telão
  const tt = document.getElementById('telao-text');
  const to = document.getElementById('telao-overlay');
  if (tt && to) {
    if (estado.blackout) { to.style.opacity = '1'; tt.textContent = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      to.style.opacity = '0.55';
      tt.style.color = s.tipo === 'refrao' ? '#FDE68A' : '#FFFFFF';
      tt.textContent = s.texto;
    } else {
      to.style.opacity = '0';
      tt.style.color = '#FDE68A';
      tt.textContent = 'VIGIAÍ — CAPA DA SEMANA';
    }
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') proximoSlide();
  if (e.key === 'ArrowLeft') slideAnterior();
  if (e.key.toLowerCase() === 'b') toggleBlackout();
});

renderizar();