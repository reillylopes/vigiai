const API_BASE = 'https://script.google.com/macros/s/AKfycbzu9SJzGSrGuuQuAAuhlUvEww462t0l29TzeilAhuTHaAH-nIesl24eFB6Gs83KjCzaNA/exec';
const API_URL = API_BASE + '?action=getData';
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

let abaSecretaria = 'playlists';
let selPlaylistId = '';
let selMusicaId = '';
let selModeloId = '';
let selRecadoId = '';
let syncOnlineOk = false;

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

function toastSec(msg, isError) {
  const el = document.getElementById('sec-toast');
  if (!el) return;
  el.textContent = msg;
  el.style.background = isError ? '#dc2626' : '#16a34a';
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 3200);
}

async function enviarPost(action, payload) {
  try {
    const resp = await fetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, payload })
    });
    const res = await resp.json();
    if (!res || !res.ok) throw new Error(res?.message || 'Erro ao salvar no Sheets');
    toastSec('Salvo na planilha com sucesso!');
    await sincronizarDados();
    return res;
  } catch (err) {
    toastSec('Erro ao salvar: ' + err.message, true);
    return { ok: false, message: err.message };
  }
}

async function sincronizarDados() {
  const metaAnterior = lerMetaSync();
  atualizarStatusSync('● Sincronizando...', false);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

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
    syncOnlineOk = true;

    if (!estado.playlistId && db.playlists?.length) estado.playlistId = db.playlists[0].id;
    atualizarStatusSync(`● Atualizado (${agora})`, true);
    renderizar();
  } catch (err) {
    syncOnlineOk = false;
    console.warn('Falha ao sincronizar com Apps Script:', err);
    if (metaAnterior.lastSync && (db.musicas?.length || db.modelos?.length)) {
      atualizarStatusSync(`● Base local (${metaAnterior.lastSync})`, false);
    } else {
      atualizarStatusSync(`● Sem conexão (${err.name === 'AbortError' ? 'timeout' : 'erro API'})`, false);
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

function mudarAbaSecretaria(aba, btn) {
  abaSecretaria = aba;
  document.querySelectorAll('.sec-tab').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderizarSecretaria();
}

function escHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderizarSecretaria() {
  const box = document.getElementById('secretaria-conteudo');
  if (!box) return;

  if (abaSecretaria === 'playlists') {
    const pls = db.playlists || [];
    if (!selPlaylistId && pls.length) selPlaylistId = pls[0].id;
    const atual = pls.find(p => p.id === selPlaylistId) || { id: '', nome: '', modeloId: (db.modelos?.[0]?.id || 'MOD-SEMANA'), musicaIds: [] };
    const musicas = db.musicas || [];
    const modelos = db.modelos || [];

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Horários / Playlists (${pls.length})</strong>
            <button class="btn-blue" onclick="selPlaylistId='NEW';renderizarSecretaria()">+ Novo</button>
          </div>
          ${pls.map(p => `
            <div class="sec-list-item ${p.id === selPlaylistId ? 'active' : ''}" onclick="selPlaylistId='${escHtml(p.id)}';renderizarSecretaria()">
              <div>
                <div style="font-weight:700;font-size:13px;">${escHtml(p.nome)}</div>
                <div style="font-size:11px;color:#94a3b8;">Modelo: ${escHtml(p.modeloId)} • ${(p.musicaIds || []).length} músicas</div>
              </div>
            </div>
          `).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhuma playlist cadastrada.</p>'}
        </div>

        <div class="sec-card">
          <h3 style="color:#fde68a;margin-bottom:12px;">${atual.id ? 'Editar Horário / Playlist' : 'Nova Playlist'}</h3>
          <div class="form-group">
            <label>Nome do Horário (ex: Domingo — 09h00)</label>
            <input id="pl-nome" value="${escHtml(atual.nome)}" />
          </div>
          <div class="form-group">
            <label>Modelo de Missa</label>
            <select id="pl-modelo">
              ${modelos.map(m => `<option value="${escHtml(m.id)}" ${m.id === atual.modeloId ? 'selected' : ''}>${escHtml(m.nome)} (${escHtml(m.id)})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Músicas da Celebração</label>
            <div style="max-height:280px;overflow-y:auto;padding-right:4px;">
              ${musicas.map(m => `
                <label class="chk-row">
                  <input type="checkbox" class="pl-mus-chk" value="${escHtml(m.id)}" ${(atual.musicaIds || []).includes(m.id) ? 'checked' : ''} />
                  <span><strong>${escHtml(m.titulo)}</strong> <span style="color:#94a3b8;">(${escHtml(m.momento)})</span></span>
                </label>
              `).join('')}
            </div>
          </div>
          <div style="display:flex;gap:8px;justify-content:space-between;margin-top:14px;">
            <div>
              ${atual.id ? `<button class="btn-danger" onclick="excluirPlaylistSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
            </div>
            <button class="btn-green" onclick="salvarPlaylistSec('${escHtml(atual.id)}')">Salvar Playlist no Sheets</button>
          </div>
        </div>
      </div>`;
  } else if (abaSecretaria === 'musicas') {
    const musicas = db.musicas || [];
    if (!selMusicaId && musicas.length) selMusicaId = musicas[0].id;
    const atual = musicas.find(m => m.id === selMusicaId) || { id: '', titulo: '', interprete: '', momento: 'Entrada', tags: '', refrao: '', estrofes: [] };

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Acervo de Músicas (${musicas.length})</strong>
            <button class="btn-blue" onclick="selMusicaId='NEW';renderizarSecretaria()">+ Nova</button>
          </div>
          <div style="max-height:520px;overflow-y:auto;">
            ${musicas.map(m => `
              <div class="sec-list-item ${m.id === selMusicaId ? 'active' : ''}" onclick="selMusicaId='${escHtml(m.id)}';renderizarSecretaria()">
                <div>
                  <div style="font-weight:700;font-size:13px;">${escHtml(m.titulo)}</div>
                  <div style="font-size:11px;color:#94a3b8;">${escHtml(m.momento)} • ${escHtml(m.interprete)}</div>
                </div>
              </div>
            `).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhuma música cadastrada.</p>'}
          </div>
        </div>

        <div class="sec-card">
          <h3 style="color:#fde68a;margin-bottom:12px;">${atual.id ? 'Editar Música' : 'Cadastrar Nova Música'}</h3>
          <div class="form-group"><label>Título</label><input id="mus-titulo" value="${escHtml(atual.titulo)}" /></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div class="form-group"><label>Intérprete / Comunidade</label><input id="mus-interprete" value="${escHtml(atual.interprete)}" /></div>
            <div class="form-group">
              <label>Momento Litúrgico</label>
              <select id="mus-momento">
                ${['Entrada','Ato Penitencial','Glória','Aclamação ao Evangelho','Ofertório','Santo','Comunhão','Final / Mariano','Geral'].map(mo => `<option value="${mo}" ${mo === atual.momento ? 'selected' : ''}>${mo}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-group"><label>Refrão</label><textarea id="mus-refrao">${escHtml(atual.refrao)}</textarea></div>
          <div class="form-group">
            <label>Estrofes (separe cada estrofe por uma linha em branco)</label>
            <textarea id="mus-estrofes" style="min-height:140px;">${escHtml((atual.estrofes || []).join('\n\n'))}</textarea>
          </div>
          <div style="display:flex;gap:8px;justify-content:space-between;margin-top:14px;">
            <div>
              ${atual.id ? `<button class="btn-danger" onclick="excluirMusicaSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
            </div>
            <button class="btn-green" onclick="salvarMusicaSec('${escHtml(atual.id)}')">Salvar Música no Sheets</button>
          </div>
        </div>
      </div>`;
  } else if (abaSecretaria === 'modelos') {
    const modelos = db.modelos || [];
    if (!selModeloId && modelos.length) selModeloId = modelos[0].id;
    const atual = modelos.find(m => m.id === selModeloId) || { id: 'MOD-SEMANA', nome: 'Modelo da Semana', salmoRefrao: '', salmoEstrofes: [], leituras: [], oracaoEucaristicaId: 'OE-II' };
    const leituras = Array.isArray(atual.leituras) ? atual.leituras : [];
    const l1 = leituras.find(l => (l.titulo || '').includes('1ª')) || { titulo: '1ª Leitura', referencia: '', texto: '' };
    const l2 = leituras.find(l => (l.titulo || '').includes('2ª')) || { titulo: '2ª Leitura', referencia: '', texto: '' };
    const ev = leituras.find(l => (l.titulo || '').toLowerCase().includes('evangelho')) || { titulo: 'Evangelho', referencia: '', texto: '' };

    box.innerHTML = `
      <div class="sec-card">
        <div style="display:flex;gap:10px;align-items:center;margin-bottom:14px;">
          <strong style="color:#fde68a;">Modelo:</strong>
          <select style="max-width:320px;" onchange="selModeloId=this.value;renderizarSecretaria()">
            ${modelos.map(m => `<option value="${escHtml(m.id)}" ${m.id === atual.id ? 'selected' : ''}>${escHtml(m.nome)} (${escHtml(m.id)})</option>`).join('')}
          </select>
        </div>
        <div class="form-group"><label>Nome da Celebração</label><input id="mod-nome" value="${escHtml(atual.nome)}" /></div>
        <div class="form-group"><label>Salmo — Refrão</label><textarea id="mod-salmo-ref">${escHtml(atual.salmoRefrao)}</textarea></div>
        <div class="form-group"><label>Salmo — Estrofes (separe por linha em branco)</label><textarea id="mod-salmo-est">${escHtml((atual.salmoEstrofes || []).join('\n\n'))}</textarea></div>
        <div class="form-group"><label>1ª Leitura — Referência</label><input id="mod-l1-ref" value="${escHtml(l1.referencia)}" /></div>
        <div class="form-group"><label>1ª Leitura — Texto</label><textarea id="mod-l1-txt">${escHtml(l1.texto)}</textarea></div>
        <div class="form-group"><label>2ª Leitura — Referência</label><input id="mod-l2-ref" value="${escHtml(l2.referencia)}" /></div>
        <div class="form-group"><label>2ª Leitura — Texto</label><textarea id="mod-l2-txt">${escHtml(l2.texto)}</textarea></div>
        <div class="form-group"><label>Evangelho — Referência</label><input id="mod-ev-ref" value="${escHtml(ev.referencia)}" /></div>
        <div class="form-group"><label>Evangelho — Texto</label><textarea id="mod-ev-txt">${escHtml(ev.texto)}</textarea></div>
        <div style="text-align:right;">
          <button class="btn-green" onclick="salvarModeloSec('${escHtml(atual.id)}')">Salvar Modelo no Sheets</button>
        </div>
      </div>`;
  } else if (abaSecretaria === 'recados') {
    const recados = db.recados || [];
    if (!selRecadoId && recados.length) selRecadoId = recados[0].id;
    const atual = recados.find(r => r.id === selRecadoId) || { id: '', titulo: '', texto: '', ativo: true };

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Avisos Paroquiais (${recados.length})</strong>
            <button class="btn-blue" onclick="selRecadoId='NEW';renderizarSecretaria()">+ Novo</button>
          </div>
          ${recados.map(r => `
            <div class="sec-list-item ${r.id === selRecadoId ? 'active' : ''}" onclick="selRecadoId='${escHtml(r.id)}';renderizarSecretaria()">
              <div>
                <div style="font-weight:700;font-size:13px;color:${r.ativo ? '#4ade80' : '#94a3b8'};">${escHtml(r.titulo)}</div>
                <div style="font-size:11px;color:#94a3b8;">${r.ativo ? 'Ativo no telão' : 'Inativo'}</div>
              </div>
            </div>
          `).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhum aviso cadastrado.</p>'}
        </div>
        <div class="sec-card">
          <h3 style="color:#fde68a;margin-bottom:12px;">${atual.id ? 'Editar Aviso' : 'Novo Aviso Paroquial'}</h3>
          <div class="form-group"><label>Título do Aviso</label><input id="rec-titulo" value="${escHtml(atual.titulo)}" /></div>
          <div class="form-group"><label>Texto</label><textarea id="rec-texto" style="min-height:140px;">${escHtml(atual.texto)}</textarea></div>
          <label class="chk-row" style="max-width:220px;">
            <input type="checkbox" id="rec-ativo" ${atual.ativo !== false ? 'checked' : ''} />
            <span>Exibir no roteiro da missa</span>
          </label>
          <div style="display:flex;gap:8px;justify-content:space-between;margin-top:14px;">
            <div>
              ${atual.id ? `<button class="btn-danger" onclick="excluirRecadoSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
            </div>
            <button class="btn-green" onclick="salvarRecadoSec('${escHtml(atual.id)}')">Salvar Aviso no Sheets</button>
          </div>
        </div>
      </div>`;
  } else if (abaSecretaria === 'config') {
    const cfg = db.config || {};
    box.innerHTML = `
      <div class="sec-card" style="max-width:560px;">
        <h3 style="color:#fde68a;margin-bottom:14px;">Configurações Visuais do Telão</h3>
        <div class="form-group"><label>Cor do Refrão (Hex)</label><input id="cfg-cor-refrao" value="${escHtml(cfg.corRefrao || '#FDE68A')}" /></div>
        <div class="form-group"><label>Cor do Texto (Hex)</label><input id="cfg-cor-texto" value="${escHtml(cfg.corTexto || '#FFFFFF')}" /></div>
        <div class="form-group"><label>Tamanho da Fonte (px)</label><input id="cfg-fonte-px" type="number" value="${escHtml(cfg.tamanhoFontePx || 54)}" /></div>
        <div class="form-group"><label>Visibilidade do Fundo (%)</label><input id="cfg-vis-fundo" type="number" value="${escHtml(cfg.visibilidadeFundoPct || 40)}" /></div>
        <button class="btn-green" onclick="salvarConfigSec()">Salvar Configurações no Sheets</button>
      </div>`;
  }
}

async function salvarPlaylistSec(id) {
  const nome = document.getElementById('pl-nome').value.trim();
  const modeloId = document.getElementById('pl-modelo').value;
  const musicaIds = Array.from(document.querySelectorAll('.pl-mus-chk:checked')).map(c => c.value);
  if (!nome) return toastSec('Informe o nome do horário.', true);
  const res = await enviarPost('savePlaylist', { id: id === 'NEW' ? '' : id, nome, modeloId, musicaIds });
  if (res.ok && res.id) selPlaylistId = res.id;
}
async function excluirPlaylistSec(id) {
  if (!confirm('Excluir este horário?')) return;
  await enviarPost('deletePlaylist', { id });
  selPlaylistId = '';
}
async function salvarMusicaSec(id) {
  const titulo = document.getElementById('mus-titulo').value.trim();
  if (!titulo) return toastSec('Informe o título da música.', true);
  const estrofes = document.getElementById('mus-estrofes').value.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const res = await enviarPost('saveMusica', {
    id: id === 'NEW' ? '' : id,
    titulo,
    interprete: document.getElementById('mus-interprete').value.trim() || 'Diversos',
    momento: document.getElementById('mus-momento').value,
    refrao: document.getElementById('mus-refrao').value.trim(),
    estrofes
  });
  if (res.ok && res.id) selMusicaId = res.id;
}
async function excluirMusicaSec(id) {
  if (!confirm('Excluir esta música?')) return;
  await enviarPost('deleteMusica', { id });
  selMusicaId = '';
}
async function salvarModeloSec(id) {
  const modAtual = (db.modelos || []).find(m => m.id === id) || {};
  const salmoEstrofes = document.getElementById('mod-salmo-est').value.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const leituras = [
    { titulo: '1ª Leitura', referencia: document.getElementById('mod-l1-ref').value.trim(), texto: document.getElementById('mod-l1-txt').value.trim() },
    { titulo: '2ª Leitura', referencia: document.getElementById('mod-l2-ref').value.trim(), texto: document.getElementById('mod-l2-txt').value.trim() },
    { titulo: 'Evangelho', referencia: document.getElementById('mod-ev-ref').value.trim(), texto: document.getElementById('mod-ev-txt').value.trim() }
  ];
  await enviarPost('saveModelo', {
    ...modAtual,
    id,
    nome: document.getElementById('mod-nome').value.trim(),
    salmoRefrao: document.getElementById('mod-salmo-ref').value.trim(),
    salmoEstrofes,
    leituras
  });
}
async function salvarRecadoSec(id) {
  const titulo = document.getElementById('rec-titulo').value.trim();
  const texto = document.getElementById('rec-texto').value.trim();
  if (!titulo || !texto) return toastSec('Preencha título e texto do aviso.', true);
  const res = await enviarPost('saveRecado', {
    id: id === 'NEW' ? '' : id,
    titulo,
    texto,
    ativo: document.getElementById('rec-ativo').checked
  });
  if (res.ok && res.id) selRecadoId = res.id;
}
async function excluirRecadoSec(id) {
  if (!confirm('Excluir este aviso?')) return;
  await enviarPost('deleteRecado', { id });
  selRecadoId = '';
}
async function salvarConfigSec() {
  await enviarPost('saveConfig', {
    corRefrao: document.getElementById('cfg-cor-refrao').value.trim(),
    corTexto: document.getElementById('cfg-cor-texto').value.trim(),
    tamanhoFontePx: Number(document.getElementById('cfg-fonte-px').value) || 54,
    visibilidadeFundoPct: Number(document.getElementById('cfg-vis-fundo').value) || 40
  });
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
          <div style="font-weight:700;font-size:13px;">${escHtml(m.titulo)}</div>
          <div style="font-size:11px;color:#94a3b8;">${escHtml(m.interprete)} • ${escHtml(m.momento)}</div>
        </div>
        <button class="btn-green" onclick="projetarMusicaDireta('${escHtml(m.id)}')">Projetar</button>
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
  try {
    const resp = await fetch(`${API_BASE}?action=searchOnline&q=${encodeURIComponent(q)}&t=${Date.now()}`);
    const lista = await resp.json();

    if (!Array.isArray(lista) || !lista.length) {
      box.innerHTML = '<p style="color:#94a3b8;font-size:12px;">Nenhuma música encontrada na busca online.</p>';
      return;
    }

    box.innerHTML = `<div style="font-size:11px;color:#fde68a;font-weight:700;margin-bottom:6px;">INTERNET (SLIDE TEMPORÁRIO)</div>` +
      lista.map(it => `
        <div class="search-result-item">
          <div>
            <div style="font-weight:700;font-size:13px;">${escHtml(it.titulo)}</div>
            <div style="font-size:11px;color:#94a3b8;">${escHtml(it.interprete)}</div>
          </div>
          <button class="btn-green" onclick="baixarEProjetarTemporario('${escHtml(it.titulo).replace(/'/g, "\\'")}', '${escHtml(it.interprete).replace(/'/g, "\\'")}')">Projetar 1 Slide</button>
        </div>
      `).join('');
  } catch (err) {
    box.innerHTML = '<p style="color:#f87171;font-size:12px;">Erro ao consultar a internet pelo servidor.</p>';
  }
}

async function baixarEProjetarTemporario(titulo, interprete) {
  try {
    const resp = await fetch(`${API_BASE}?action=getLyrics&titulo=${encodeURIComponent(titulo)}&interprete=${encodeURIComponent(interprete)}&t=${Date.now()}`);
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

  // Corrige o bug: só mostra Base Local se a sincronização online NÃO estiver ok
  const meta = lerMetaSync();
  if (!syncOnlineOk && meta.lastSync && (db.musicas?.length || db.modelos?.length)) {
    atualizarStatusSync(`● Base local (${meta.lastSync})`, false);
  }

  renderizarSecretaria();

  const plAtual = getPlaylistAtual();
  const lblMass = document.getElementById('label-mass-ativa');
  const popMass = document.getElementById('mass-popover');
  if (lblMass) lblMass.textContent = plAtual ? plAtual.nome : 'Selecionar Missa';
  if (popMass) {
    popMass.innerHTML = (db.playlists || []).map(p => `
      <button class="mass-option ${plAtual && p.id === plAtual.id ? 'active' : ''}" onclick="escolherMissa('${escHtml(p.id)}')">
        <span>${escHtml(p.nome)}</span>
        ${plAtual && p.id === plAtual.id ? '<span>●</span>' : ''}
      </button>
    `).join('') || '<div style="padding:10px;color:#94a3b8;font-size:12px;">Sem horários cadastrados</div>';
  }

  const lista = document.getElementById('lista-roteiro');
  if (lista) {
    lista.innerHTML = roteiro.length
      ? roteiro.map(it => `
          <div class="playlist-item ${estado.itemId === it.id ? 'active' : ''}" onclick="selecionarItem('${escHtml(it.id)}')">
            <div class="t">${escHtml(it.titulo)}</div>
            <div class="s">${escHtml(it.sub)}</div>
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
        <div class="slide-label">${escHtml(s.rotulo || `Slide ${i + 1}`)}</div>
        <div>${escHtml(estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto)}</div>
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
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight') proximoSlide();
  if (e.key === 'ArrowLeft') slideAnterior();
  if (e.key.toLowerCase() === 'b') toggleBlackout();
});

renderizar();
if (document.getElementById('lista-roteiro') || document.getElementById('secretaria-conteudo')) sincronizarDados();
