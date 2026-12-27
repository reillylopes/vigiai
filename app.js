const API_BASE = 'https://script.google.com/macros/s/AKfycbzu9SJzGSrGuuQuAAuhlUvEww462t0l29TzeilAhuTHaAH-nIesl24eFB6Gs83KjCzaNA/exec';
const API_URL = API_BASE + '?action=getData';
const DB_KEY = 'VIGIAI_DB_LOCAL_V3';
const STATE_KEY = 'VIGIAI_STATE_V3';
const SYNC_META_KEY = 'VIGIAI_SYNC_META_V3';
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('VIGIAI_CHANNEL_V3') : null;

let db = {
  config: { fonteFamilia: "'Segoe UI', Inter, Arial, sans-serif", corRefrao: '#FDE68A', corTexto: '#FFFFFF', visibilidadeFundoPct: 40, tamanhoFontePx: 54 },
  estruturaMissa: [],
  oracoesBanco: [],
  oracoesSemana: [],
  musicas: [],
  playlists: [],
  recados: [],
  imagensDrive: []
};

let estado = { modo: 'capa', playlistId: '', itemId: '', titulo: 'Capa da Semana', isMusic: false, slides: [], indice: 0, blackout: false, mostrarRelogio: false };
let abaSecretaria = 'missas';
let selPlaylistId = '';
let selMusicaId = '';
let selOracaoId = '';
let selOracaoSemanaEstId = '';
let selRecadoId = '';
let syncOnlineOk = false;
let pickerMode = { tipo: 'musica', targetId: '' };
let dragEstIndex = null;

try {
  const dbSalvo = localStorage.getItem(DB_KEY);
  if (dbSalvo) db = Object.assign(db, JSON.parse(dbSalvo));
  const stSalvo = localStorage.getItem(STATE_KEY);
  if (stSalvo) estado = Object.assign(estado, JSON.parse(stSalvo));
} catch (e) {}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function lerMetaSync() { try { return JSON.parse(localStorage.getItem(SYNC_META_KEY) || '{}'); } catch (e) { return {}; } }
function salvarMetaSync(m) { try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(m)); } catch (e) {} }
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
  setTimeout(() => { el.style.display = 'none'; }, 3000);
}

function salvarCacheLocalSeguro(dados) {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(dados));
  } catch (quotaErr) {
    console.warn('Cache local cheio (imagens grandes), salvando versão leve offline:', quotaErr);
    try {
      const dbLeve = {
        ...dados,
        config: { ...(dados.config || {}), logoParoquiaUrl: '' },
        imagensDrive: []
      };
      localStorage.setItem(DB_KEY, JSON.stringify(dbLeve));
    } catch (e2) {}
  }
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
    toastSec('Salvo com sucesso!');
    await sincronizarDados(true);
    return res;
  } catch (err) {
    toastSec('Erro: ' + err.message, true);
    return { ok: false, message: err.message };
  }
}

async function sincronizarDados(silencioso = false) {
  const metaAnterior = lerMetaSync();
  if (!silencioso) atualizarStatusSync('● Sincronizando...', false);

  try {
    const resp = await fetch(`${API_URL}&t=${Date.now()}`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const data = await resp.json();
    if (!data || typeof data !== 'object') throw new Error('JSON inválido');

    // Carrega tudo em memória imediatamente (incluindo logo e imagens)
    db = Object.assign({}, db, data);

    // Salva no cache local sem deixar o limite de 5MB travar a tela
    salvarCacheLocalSeguro(db);

    const pls = db.playlists || [];
    if (!pls.some(p => p.id === estado.playlistId)) estado.playlistId = pls[0]?.id || '';
    if (!selPlaylistId && pls.length) selPlaylistId = pls[0].id;

    const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    salvarMetaSync({ lastSync: agora, ok: true });
    syncOnlineOk = true;
    atualizarStatusSync(`● Atualizado (${agora})`, true);
    renderizar();
  } catch (err) {
    syncOnlineOk = false;
    console.error('Erro na sincronização:', err);
    if (metaAnterior.lastSync && (db.musicas?.length || db.estruturaMissa?.length)) {
      atualizarStatusSync(`● Base local (${metaAnterior.lastSync})`, false);
    } else {
      atualizarStatusSync('● Sem conexão com o BD', false);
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

// ======================================================
// ADMINISTRADOR
// ======================================================
function renderizarAdmin() {
  const box = document.getElementById('admin-conteudo');
  if (!box) return;
  const cfg = db.config || {};
  box.innerHTML = `
    <div class="sec-card" style="max-width:600px;">
      <h2 style="color:#fde68a;margin-bottom:6px;">Configurações Globais do Telão</h2>
      <p style="color:#94a3b8;font-size:13px;margin-bottom:16px;">Essas definições valem para o projetor e não aparecem no painel do Operador.</p>
      <div class="form-group"><label>Família da Fonte</label><input id="adm-fonte" value="${escHtml(cfg.fonteFamilia || "'Segoe UI', Inter, Arial, sans-serif")}" /></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div class="form-group"><label>Tamanho da Fonte (px)</label><input id="adm-tamanho" type="number" value="${escHtml(cfg.tamanhoFontePx || 54)}" /></div>
        <div class="form-group"><label>Visibilidade do Fundo (%)</label><input id="adm-fundo" type="number" value="${escHtml(cfg.visibilidadeFundoPct || 40)}" /></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div class="form-group"><label>Cor do Refrão (Dourado)</label><input id="adm-cor-ref" value="${escHtml(cfg.corRefrao || '#FDE68A')}" /></div>
        <div class="form-group"><label>Cor do Texto / Estrofes</label><input id="adm-cor-txt" value="${escHtml(cfg.corTexto || '#FFFFFF')}" /></div>
      </div>
      <div style="margin-top:14px;">
        <button class="btn-green" onclick="salvarConfigAdmin()">Salvar Configurações</button>
      </div>
    </div>`;
}
async function salvarConfigAdmin() {
  await enviarPost('saveConfig', {
    fonteFamilia: document.getElementById('adm-fonte').value.trim(),
    tamanhoFontePx: Number(document.getElementById('adm-tamanho').value) || 54,
    visibilidadeFundoPct: Number(document.getElementById('adm-fundo').value) || 40,
    corRefrao: document.getElementById('adm-cor-ref').value.trim(),
    corTexto: document.getElementById('adm-cor-txt').value.trim()
  });
}

// ======================================================
// SECRETARIA (6 ABAS — OPÇÕES À ESQUERDA, SLIDES À DIREITA)
// ======================================================
function mudarAbaSecretaria(aba, btn) {
  abaSecretaria = aba;
  document.querySelectorAll('.sec-tab').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderizarSecretaria();
}

function splitBlocos(texto) {
  return String(texto || '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
}

function toggleOracaoSemanaAtiva(estId, checked) {
  if (!db.oracoesSemana) db.oracoesSemana = [];
  const idx = db.oracoesSemana.findIndex(x => x.itemEstruturaId === estId);
  if (idx >= 0) {
    db.oracoesSemana[idx].ativo = checked;
  } else {
    db.oracoesSemana.push({ itemEstruturaId: estId, oracaoId: '', slides: [], ativo: checked });
  }
  selOracaoSemanaEstId = estId;
  renderizarSecretaria();
}

function renderizarSecretaria() {
  const box = document.getElementById('secretaria-conteudo');
  if (!box) return;

  if (abaSecretaria === 'missas') {
    const pls = db.playlists || [];
    if (!selPlaylistId && pls.length) selPlaylistId = pls[0].id;
    const pl = pls.find(p => p.id === selPlaylistId);
    const est = db.estruturaMissa || [];
    const cfg = (pl && pl.estruturaConfig) || {};
    const outras = pls.filter(p => p.id !== selPlaylistId);

    const grupos = {};
    est.forEach(item => {
      if (!grupos[item.grupo]) grupos[item.grupo] = [];
      grupos[item.grupo].push(item);
    });

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <strong style="color:#fde68a;display:block;margin-bottom:10px;">Horários de Missa</strong>
          ${pls.map(p => `
            <div class="sec-list-item ${p.id === selPlaylistId ? 'active' : ''}" onclick="selPlaylistId='${escHtml(p.id)}';renderizarSecretaria()">
              <div>
                <div style="font-weight:700;font-size:13px;">${escHtml(p.nome)}</div>
                <div style="font-size:11px;color:#94a3b8;">Clique para editar a playlist</div>
              </div>
            </div>
          `).join('') || '<p style="color:#94a3b8;font-size:12px;">Cadastre horários na aba Configurações.</p>'}
        </div>

        <div class="sec-card">
          ${pl ? `
            <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;margin-bottom:14px;">
              <h3 style="color:#fde68a;">${escHtml(pl.nome)}</h3>
              <div style="display:flex;gap:8px;align-items:center;">
                ${outras.length ? `
                  <select id="sel-copiar-origem" style="width:auto;padding:7px 10px;font-size:12px;background:#161f33;border:1px solid #263248;color:#f8fafc;border-radius:8px;">
                    <option value="">Copiar músicas de...</option>
                    ${outras.map(o => `<option value="${escHtml(o.id)}">${escHtml(o.nome)}</option>`).join('')}
                  </select>
                  <button onclick="copiarMusicasDeOutroHorario()">Aplicar</button>
                ` : ''}
                <button class="btn-green" onclick="salvarPlaylistAtualSec()">Salvar Playlist</button>
              </div>
            </div>

            ${Object.keys(grupos).map(g => `
              <div style="margin-bottom:14px;">
                <div style="font-size:11px;font-weight:800;color:#7dd3fc;text-transform:uppercase;margin-bottom:6px;letter-spacing:.05em;">${escHtml(g)}</div>
                ${grupos[g].map(it => {
                  const c = cfg[it.id] || { ativo: it.ativoPadrao !== false, musicaId: '' };
                  const mus = (db.musicas || []).find(m => m.id === c.musicaId);
                  const oraSem = (db.oracoesSemana || []).find(o => o.itemEstruturaId === it.id);
                  const oraAtiva = oraSem ? (oraSem.ativo !== false && Boolean(oraSem.oracaoId)) : false;
                  const oraB = oraSem ? (db.oracoesBanco || []).find(x => x.id === oraSem.oracaoId) : null;
                  return `
                    <div class="sec-list-item" style="cursor:default;">
                      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;flex:1;">
                        <input type="checkbox" class="pl-est-chk" data-id="${escHtml(it.id)}" ${c.ativo ? 'checked' : ''} style="width:16px;height:16px;accent-color:#16a34a;" />
                        <div>
                          <div style="font-weight:700;font-size:13px;">${escHtml(it.nome)}</div>
                          ${it.tipo === 'musica'
                            ? `<div style="font-size:11px;color:${mus ? '#fde68a' : '#94a3b8'};">${mus ? `${escHtml(mus.titulo)}${mus.interprete ? ' • ' + escHtml(mus.interprete) : ''}` : 'Nenhuma música escolhida'}</div>`
                            : (oraAtiva && oraB ? `<div style="font-size:11px;color:#4ade80;">Automático da semana: ${escHtml(oraB.titulo)}</div>` : `<div style="font-size:11px;color:#94a3b8;">${it.tipo === 'preto' ? 'Tela preta / Silêncio' : (it.tipo === 'aviso' ? 'Avisos ativos' : 'Oração não marcada na semana')}</div>`)
                          }
                        </div>
                      </label>
                      ${it.tipo === 'musica' ? `<button class="btn-outline" style="padding:6px 10px;font-size:11.5px;" onclick="abrirPicker('musica','${escHtml(it.id)}')">Escolher Música</button>` : ''}
                    </div>`;
                }).join('')}
              </div>
            `).join('')}
          ` : '<p style="color:#94a3b8;">Selecione um horário à esquerda.</p>'}
        </div>
      </div>`;
  } else if (abaSecretaria === 'oracoes_semana') {
    const estOracoes = (db.estruturaMissa || []).filter(i => i.tipo === 'oracao');
    if (!selOracaoSemanaEstId && estOracoes.length) selOracaoSemanaEstId = estOracoes[0].id;
    const estSel = estOracoes.find(x => x.id === selOracaoSemanaEstId);
    const osSel = estSel ? (db.oracoesSemana || []).find(x => x.itemEstruturaId === estSel.id) : null;
    const obSel = osSel ? (db.oracoesBanco || []).find(x => x.id === osSel.oracaoId) : null;
    const slidesPreview = (osSel?.slides?.length ? osSel.slides : (obSel?.slides || []));

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Orações da Semana</strong>
            <button class="btn-green" style="padding:6px 12px;font-size:12px;" onclick="salvarOracoesSemanaSec()">Salvar</button>
          </div>
          <p style="font-size:11.5px;color:#94a3b8;margin-bottom:10px;">Marque apenas as orações que serão usadas esta semana.</p>
          <div style="max-height:520px;overflow-y:auto;">
            ${estOracoes.map(it => {
              const os = (db.oracoesSemana || []).find(x => x.itemEstruturaId === it.id);
              const ativo = os ? os.ativo !== false : false;
              const ob = os ? (db.oracoesBanco || []).find(x => x.id === os.oracaoId) : null;
              return `
                <div class="sec-list-item ${it.id === selOracaoSemanaEstId ? 'active' : ''}" onclick="selOracaoSemanaEstId='${escHtml(it.id)}';renderizarSecretaria()">
                  <label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer;" onclick="event.stopPropagation()">
                    <input type="checkbox" ${ativo ? 'checked' : ''} onchange="toggleOracaoSemanaAtiva('${escHtml(it.id)}', this.checked)" style="width:16px;height:16px;accent-color:#16a34a;" />
                    <div>
                      <div style="font-weight:700;font-size:12.5px;">${escHtml(it.nome)}</div>
                      <div style="font-size:11px;color:${ob && ativo ? '#4ade80' : '#94a3b8'};">${ob ? escHtml(ob.titulo) : 'Não selecionada'}</div>
                    </div>
                  </label>
                </div>`;
            }).join('')}
          </div>
        </div>

        <div class="sec-card">
          ${estSel ? `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <div>
                <h3 style="color:#fde68a;">${escHtml(estSel.nome)}</h3>
                <p style="font-size:12px;color:#94a3b8;">${obSel ? `Oração vinculada: ${escHtml(obSel.titulo)} (${slidesPreview.length} slides)` : 'Nenhuma oração escolhida para este momento.'}</p>
              </div>
              <button class="btn-blue" onclick="abrirPicker('oracao','${escHtml(estSel.id)}')">Escolher Oração</button>
            </div>
            <div class="slides-grid">
              ${slidesPreview.map((s, i) => `
                <div class="slide-card estrofe">
                  <div class="slide-label">${escHtml(s.rotulo || `Slide ${i + 1}`)}</div>
                  <div>${escHtml(s.texto)}</div>
                </div>`).join('') || '<p style="color:#94a3b8;font-size:13px;">Clique em <b>Escolher Oração</b> para visualizar os slides aqui.</p>'}
            </div>
          ` : '<p style="color:#94a3b8;">Selecione um momento à esquerda.</p>'}
        </div>
      </div>`;
  } else if (abaSecretaria === 'musicas') {
    const musicas = db.musicas || [];
    if (!selMusicaId && musicas.length) selMusicaId = musicas[0].id;
    const atual = musicas.find(m => m.id === selMusicaId) || { id: '', titulo: '', interprete: '', momento: 'Entrada', slides: [] };
    const textoInicial = (atual.slides || []).map(s => s.texto).join('\n\n');

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Músicas (${musicas.length})</strong>
            <button class="btn-blue" onclick="selMusicaId='NEW';renderizarSecretaria()">+ Nova</button>
          </div>
          <div style="max-height:520px;overflow-y:auto;">
            ${musicas.map(m => `
              <div class="sec-list-item ${m.id === selMusicaId ? 'active' : ''}" onclick="selMusicaId='${escHtml(m.id)}';renderizarSecretaria()">
                <div>
                  <div style="font-weight:700;font-size:13px;">${escHtml(m.titulo)}</div>
                  <div style="font-size:11px;color:#94a3b8;">${escHtml(m.interprete || 'Sem intérprete')}</div>
                </div>
              </div>`).join('')}
          </div>
        </div>

        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="color:#fde68a;">${atual.id ? 'Editar Música' : 'Nova Música'}</h3>
            <div style="display:flex;gap:8px;">
              ${atual.id ? `<button class="btn-danger" onclick="excluirMusicaSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
              <button class="btn-green" onclick="salvarMusicaSec('${escHtml(atual.id)}')">Salvar Música</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:10px;">
            <div class="form-group"><label>Nome da Música</label><input id="mus-titulo" value="${escHtml(atual.titulo)}" /></div>
            <div class="form-group"><label>Intérprete (opcional)</label><input id="mus-interprete" value="${escHtml(atual.interprete)}" /></div>
          </div>
          <div class="form-group">
            <label>Letra (deixe 1 linha em branco entre os blocos para criar novos slides)</label>
            <textarea id="mus-raw" style="min-height:120px;" oninput="atualizarPreviewSlidesMusica()">${escHtml(textoInicial)}</textarea>
          </div>
          <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;margin-bottom:8px;">Preview dos Slides (marque "É Refrão?" para ficar dourado):</div>
          <div id="mus-slides-preview" class="slides-grid"></div>
        </div>
      </div>`;
    atualizarPreviewSlidesMusica(atual.slides || []);
  } else if (abaSecretaria === 'oracoes_banco') {
    const lista = db.oracoesBanco || [];
    if (!selOracaoId && lista.length) selOracaoId = lista[0].id;
    const atual = lista.find(o => o.id === selOracaoId) || { id: '', titulo: '', slides: [] };
    const textoRaw = (atual.slides || []).map(s => s.texto).join('\n\n');

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Banco de Orações (${lista.length})</strong>
            <button class="btn-blue" onclick="selOracaoId='NEW';renderizarSecretaria()">+ Nova</button>
          </div>
          <div style="max-height:520px;overflow-y:auto;">
            ${lista.map(o => `
              <div class="sec-list-item ${o.id === selOracaoId ? 'active' : ''}" onclick="selOracaoId='${escHtml(o.id)}';renderizarSecretaria()">
                <div style="font-weight:700;font-size:13px;">${escHtml(o.titulo)}</div>
                <span style="font-size:11px;color:#94a3b8;">${(o.slides || []).length} slides</span>
              </div>`).join('')}
          </div>
        </div>
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="color:#fde68a;">${atual.id ? 'Editar Oração' : 'Nova Oração'}</h3>
            <div style="display:flex;gap:8px;">
              ${atual.id ? `<button class="btn-danger" onclick="excluirOracaoBancoSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
              <button class="btn-green" onclick="salvarOracaoBancoSec('${escHtml(atual.id)}')">Salvar Oração</button>
            </div>
          </div>
          <div class="form-group"><label>Nome da Oração</label><input id="ora-titulo" value="${escHtml(atual.titulo)}" /></div>
          <div class="form-group"><label>Texto (separe cada slide com uma linha em branco)</label><textarea id="ora-raw" oninput="atualizarPreviewSimples('ora-raw','ora-slides-preview')">${escHtml(textoRaw)}</textarea></div>
          <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;margin-bottom:8px;">Preview dos Slides:</div>
          <div id="ora-slides-preview" class="slides-grid"></div>
        </div>
      </div>`;
    atualizarPreviewSimples('ora-raw', 'ora-slides-preview');
  } else if (abaSecretaria === 'recados') {
    const lista = db.recados || [];
    if (!selRecadoId && lista.length) selRecadoId = lista[0].id;
    const atual = lista.find(r => r.id === selRecadoId) || { id: '', titulo: '', texto: '', ativo: true };

    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Recados da Semana (${lista.length})</strong>
            <button class="btn-blue" onclick="selRecadoId='NEW';renderizarSecretaria()">+ Novo</button>
          </div>
          <div style="max-height:520px;overflow-y:auto;">
            ${lista.map(r => `
              <div class="sec-list-item ${r.id === selRecadoId ? 'active' : ''}" onclick="selRecadoId='${escHtml(r.id)}';renderizarSecretaria()">
                <div>
                  <div style="font-weight:700;font-size:13px;color:${r.ativo ? '#4ade80' : '#94a3b8'};">${escHtml(r.titulo)}</div>
                  <div style="font-size:11px;color:#94a3b8;">${r.ativo ? 'Ativo' : 'Inativo'}</div>
                </div>
                <button class="btn-outline" style="padding:4px 8px;font-size:11px;" onclick="event.stopPropagation();selRecadoId='${escHtml(r.id)}';renderizarSecretaria()">Editar</button>
              </div>`).join('')}
          </div>
        </div>
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="color:#fde68a;">${atual.id ? 'Editar Recado' : 'Novo Recado'}</h3>
            <div style="display:flex;gap:8px;">
              ${atual.id ? `<button class="btn-danger" onclick="excluirRecadoSec('${escHtml(atual.id)}')">Excluir</button>` : ''}
              <button class="btn-green" onclick="salvarRecadoSec('${escHtml(atual.id)}')">Salvar Recado</button>
            </div>
          </div>
          <div class="form-group"><label>Nome do Recado</label><input id="rec-titulo" value="${escHtml(atual.titulo)}" /></div>
          <div class="form-group"><label>Texto (separe cada slide com uma linha em branco)</label><textarea id="rec-raw" oninput="atualizarPreviewSimples('rec-raw','rec-slides-preview')">${escHtml(atual.texto)}</textarea></div>
          <label class="chk-row" style="max-width:220px;margin-bottom:12px;"><input type="checkbox" id="rec-ativo" ${atual.ativo !== false ? 'checked' : ''} /> Exibir nas missas</label>
          <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;margin-bottom:8px;">Preview dos Slides:</div>
          <div id="rec-slides-preview" class="slides-grid"></div>
        </div>
      </div>`;
    atualizarPreviewSimples('rec-raw', 'rec-slides-preview');
  } else if (abaSecretaria === 'config') {
    const est = db.estruturaMissa || [];
    const pls = db.playlists || [];
    box.innerHTML = `
      <div class="sec-grid-2">
        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Estrutura Global da Missa</strong>
            <button class="btn-blue" onclick="novoMomentoEstrutura()">+ Momento</button>
          </div>
          <p style="font-size:11.5px;color:#94a3b8;margin-bottom:10px;">Arraste (≡) ou use ↑ ↓ para inverter a ordem.</p>
          <div style="max-height:500px;overflow-y:auto;">
            ${est.map((it, idx) => `
              <div class="sec-list-item" draggable="true" ondragstart="dragEstIndex=${idx}" ondragover="event.preventDefault()" ondrop="soltarEstrutura(${idx})" style="cursor:grab;">
                <div style="display:flex;align-items:center;gap:8px;flex:1;">
                  <span style="color:#94a3b8;">≡</span>
                  <div>
                    <div style="font-weight:700;font-size:12.5px;">${escHtml(it.nome)}</div>
                    <div style="font-size:10.5px;color:#94a3b8;">${escHtml(it.grupo)} • ${escHtml(it.tipo)}</div>
                  </div>
                </div>
                <div style="display:flex;gap:4px;">
                  <button style="padding:4px 7px;font-size:11px;" onclick="moverEstrutura(${idx},-1)">↑</button>
                  <button style="padding:4px 7px;font-size:11px;" onclick="moverEstrutura(${idx},1)">↓</button>
                  <button class="btn-outline" style="padding:4px 7px;font-size:11px;" onclick="editarMomentoEstrutura(${idx})">✎</button>
                  <button class="btn-danger" style="padding:4px 7px;font-size:11px;" onclick="excluirMomentoEstrutura(${idx})">✕</button>
                </div>
              </div>`).join('')}
          </div>
          <div style="text-align:right;margin-top:12px;">
            <button class="btn-green" onclick="salvarEstruturaGlobalSec()">Salvar Estrutura</button>
          </div>
        </div>

        <div class="sec-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fde68a;">Horários de Missas</strong>
            <button class="btn-blue" onclick="criarNovoHorarioSec()">+ Novo Horário</button>
          </div>
          <p style="font-size:11.5px;color:#94a3b8;margin-bottom:12px;">Todo horário novo já nasce com a estrutura completa ao lado.</p>
          ${pls.map(p => `
            <div class="sec-list-item">
              <div style="font-weight:700;font-size:13px;">${escHtml(p.nome)}</div>
              <button class="btn-danger" style="padding:5px 9px;font-size:11px;" onclick="excluirPlaylistSec('${escHtml(p.id)}')">Excluir</button>
            </div>`).join('')}
        </div>
      </div>`;
  }
}

function atualizarPreviewSimples(inputId, targetId) {
  const raw = document.getElementById(inputId)?.value || '';
  const box = document.getElementById(targetId);
  if (!box) return;
  const blocos = splitBlocos(raw);
  box.innerHTML = blocos.map((b, i) => `
    <div class="slide-card estrofe">
      <div class="slide-label">Slide ${i + 1}</div>
      <div>${escHtml(b)}</div>
    </div>`).join('') || '<p style="color:#94a3b8;font-size:12px;">Cole o texto acima para visualizar os slides.</p>';
}

// Reordenar estrutura
function moverEstrutura(idx, dir) {
  const arr = db.estruturaMissa || [];
  const novo = idx + dir;
  if (novo < 0 || novo >= arr.length) return;
  const tmp = arr[idx]; arr[idx] = arr[novo]; arr[novo] = tmp;
  renderizarSecretaria();
}
function soltarEstrutura(destIdx) {
  if (dragEstIndex === null || dragEstIndex === destIdx) return;
  const arr = db.estruturaMissa || [];
  const [moved] = arr.splice(dragEstIndex, 1);
  arr.splice(destIdx, 0, moved);
  dragEstIndex = null;
  renderizarSecretaria();
}
function novoMomentoEstrutura() {
  const nome = prompt('Nome do novo momento:');
  if (!nome) return;
  const grupo = prompt('Grupo (ex: 1. Ritos Iniciais, 2. Liturgia da Palavra, 3. Liturgia Eucarística, 4. Ritos Finais):', '1. Ritos Iniciais') || '1. Ritos Iniciais';
  const tipo = prompt('Tipo (musica, oracao, aviso ou preto):', 'oracao') || 'oracao';
  db.estruturaMissa.push({ id: 'EST-' + Date.now(), grupo, nome, tipo, ordem: db.estruturaMissa.length + 1, ativoPadrao: true });
  renderizarSecretaria();
}
function editarMomentoEstrutura(idx) {
  const it = db.estruturaMissa[idx];
  const nome = prompt('Nome:', it.nome);
  if (nome) it.nome = nome;
  const tipo = prompt('Tipo (musica, oracao, aviso ou preto):', it.tipo);
  if (tipo) it.tipo = tipo;
  renderizarSecretaria();
}
function excluirMomentoEstrutura(idx) {
  if (!confirm('Excluir este momento da estrutura global?')) return;
  db.estruturaMissa.splice(idx, 1);
  renderizarSecretaria();
}
async function salvarEstruturaGlobalSec() { await enviarPost('saveEstruturaMissa', { itens: db.estruturaMissa }); }
async function criarNovoHorarioSec() {
  const nome = prompt('Nome do novo horário (ex: Domingo — 19h00):');
  if (!nome) return;
  const estCfg = {};
  (db.estruturaMissa || []).forEach(it => { estCfg[it.id] = { ativo: it.ativoPadrao !== false, musicaId: '' }; });
  await enviarPost('savePlaylist', { nome, modeloId: 'MOD-SEMANA', musicaIds: [], estruturaConfig: estCfg });
}
async function excluirPlaylistSec(id) {
  if (!confirm('Excluir este horário de missa?')) return;
  await enviarPost('deletePlaylist', { id });
  if (selPlaylistId === id) selPlaylistId = '';
}

function copiarMusicasDeOutroHorario() {
  const origemId = document.getElementById('sel-copiar-origem')?.value;
  if (!origemId) return;
  const origem = (db.playlists || []).find(p => p.id === origemId);
  const destino = (db.playlists || []).find(p => p.id === selPlaylistId);
  if (!origem || !destino) return;
  if (!destino.estruturaConfig) destino.estruturaConfig = {};
  const srcCfg = origem.estruturaConfig || {};
  (db.estruturaMissa || []).forEach(it => {
    if (it.tipo === 'musica' && srcCfg[it.id]?.musicaId) {
      if (!destino.estruturaConfig[it.id]) destino.estruturaConfig[it.id] = { ativo: true, musicaId: '' };
      destino.estruturaConfig[it.id].musicaId = srcCfg[it.id].musicaId;
    }
  });
  toastSec(`Músicas copiadas de "${origem.nome}"! Clique em Salvar Playlist.`);
  renderizarSecretaria();
}

async function salvarPlaylistAtualSec() {
  const pl = (db.playlists || []).find(p => p.id === selPlaylistId);
  if (!pl) return;
  if (!pl.estruturaConfig) pl.estruturaConfig = {};
  document.querySelectorAll('.pl-est-chk').forEach(chk => {
    const id = chk.dataset.id;
    if (!pl.estruturaConfig[id]) pl.estruturaConfig[id] = { ativo: true, musicaId: '' };
    pl.estruturaConfig[id].ativo = chk.checked;
  });
  await enviarPost('savePlaylist', pl);
}

function atualizarPreviewSlidesMusica(slidesExistentes) {
  const raw = document.getElementById('mus-raw')?.value || '';
  const box = document.getElementById('mus-slides-preview');
  if (!box) return;
  const blocos = splitBlocos(raw);
  const prevChecks = Array.from(document.querySelectorAll('.mus-ref-chk')).map(c => c.checked);
  box.innerHTML = blocos.map((b, i) => {
    const isRef = Array.isArray(slidesExistentes) && slidesExistentes[i]
      ? slidesExistentes[i].tipo === 'refrao'
      : Boolean(prevChecks[i]);
    return `
      <div class="slide-card ${isRef ? 'refrao' : 'estrofe'}">
        <label style="display:flex;align-items:center;gap:6px;margin-bottom:5px;font-size:10px;font-weight:800;cursor:pointer;">
          <input type="checkbox" class="mus-ref-chk" data-idx="${i}" ${isRef ? 'checked' : ''} onchange="this.closest('.slide-card').className='slide-card ' + (this.checked ? 'refrao' : 'estrofe')" style="width:14px;height:14px;accent-color:#c99a2e;" />
          <span>${isRef ? 'REFRÃO (Dourado)' : 'É Refrão?'}</span>
        </label>
        <div>${escHtml(b)}</div>
      </div>`;
  }).join('') || '<p style="color:#94a3b8;font-size:12px;">Cole a letra acima para visualizar os slides.</p>';
}

async function salvarMusicaSec(id) {
  const titulo = document.getElementById('mus-titulo').value.trim();
  if (!titulo) return toastSec('Informe o nome da música.', true);
  const blocos = splitBlocos(document.getElementById('mus-raw').value);
  const chks = Array.from(document.querySelectorAll('.mus-ref-chk'));
  const slides = blocos.map((b, i) => ({
    tipo: chks[i]?.checked ? 'refrao' : 'estrofe',
    rotulo: chks[i]?.checked ? 'Refrão' : `Estrofe ${i + 1}`,
    texto: b
  }));
  const res = await enviarPost('saveMusica', { id: id === 'NEW' ? '' : id, titulo, interprete: document.getElementById('mus-interprete').value.trim(), slides });
  if (res.ok && res.id) selMusicaId = res.id;
}
async function excluirMusicaSec(id) { if (confirm('Excluir esta música?')) { await enviarPost('deleteMusica', { id }); selMusicaId = ''; } }
async function salvarOracaoBancoSec(id) {
  const titulo = document.getElementById('ora-titulo').value.trim();
  if (!titulo) return toastSec('Informe o nome da oração.', true);
  const slides = splitBlocos(document.getElementById('ora-raw').value).map((b, i) => ({ tipo: 'oracao', rotulo: `Slide ${i + 1}`, texto: b }));
  const res = await enviarPost('saveOracaoBanco', { id: id === 'NEW' ? '' : id, titulo, slides });
  if (res.ok && res.id) selOracaoId = res.id;
}
async function excluirOracaoBancoSec(id) { if (confirm('Excluir esta oração?')) { await enviarPost('deleteOracaoBanco', { id }); selOracaoId = ''; } }
async function salvarOracoesSemanaSec() { await enviarPost('saveOracoesSemana', { itens: (db.oracoesSemana || []).filter(o => o.ativo !== false && o.oracaoId) }); }
async function salvarRecadoSec(id) {
  const titulo = document.getElementById('rec-titulo').value.trim();
  const texto = document.getElementById('rec-raw').value.trim();
  if (!titulo || !texto) return toastSec('Preencha nome e texto do recado.', true);
  const slides = splitBlocos(texto).map((b, i) => ({ tipo: 'recado', rotulo: `${titulo} (${i + 1})`, texto: b }));
  const res = await enviarPost('saveRecado', { id: id === 'NEW' ? '' : id, titulo, texto, ativo: document.getElementById('rec-ativo').checked, slides });
  if (res.ok && res.id) selRecadoId = res.id;
}
async function excluirRecadoSec(id) { if (confirm('Excluir este recado?')) { await enviarPost('deleteRecado', { id }); selRecadoId = ''; } }

// Picker Modal
function abrirPicker(tipo, targetId) {
  pickerMode = { tipo, targetId };
  document.getElementById('picker-titulo').textContent = tipo === 'musica' ? 'Escolher Música do Acervo' : 'Escolher Oração do Banco';
  document.getElementById('picker-busca').value = '';
  document.getElementById('modal-picker').classList.add('open');
  renderizarPickerLista();
}
function fecharPicker() { document.getElementById('modal-picker')?.classList.remove('open'); }
function renderizarPickerLista() {
  const q = (document.getElementById('picker-busca')?.value || '').toLowerCase();
  const box = document.getElementById('picker-lista');
  if (!box) return;
  if (pickerMode.tipo === 'musica') {
    const items = (db.musicas || []).filter(m => `${m.titulo} ${m.interprete}`.toLowerCase().includes(q));
    box.innerHTML = items.map(m => `<div class="search-result-item"><div><strong>${escHtml(m.titulo)}</strong><div style="font-size:11px;color:#94a3b8;">${escHtml(m.interprete || 'Sem intérprete')}</div></div><button class="btn-green" onclick="selecionarNoPicker('${escHtml(m.id)}')">Selecionar</button></div>`).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhuma música encontrada.</p>';
  } else {
    const items = (db.oracoesBanco || []).filter(o => o.titulo.toLowerCase().includes(q));
    box.innerHTML = items.map(o => `<div class="search-result-item"><div><strong>${escHtml(o.titulo)}</strong><div style="font-size:11px;color:#94a3b8;">${(o.slides || []).length} slides</div></div><button class="btn-green" onclick="selecionarNoPicker('${escHtml(o.id)}')">Selecionar</button></div>`).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhuma oração cadastrada.</p>';
  }
}
function selecionarNoPicker(chosenId) {
  if (pickerMode.tipo === 'musica') {
    const pl = (db.playlists || []).find(p => p.id === selPlaylistId);
    if (pl) {
      if (!pl.estruturaConfig) pl.estruturaConfig = {};
      if (!pl.estruturaConfig[pickerMode.targetId]) pl.estruturaConfig[pickerMode.targetId] = { ativo: true, musicaId: '' };
      pl.estruturaConfig[pickerMode.targetId].musicaId = chosenId;
    }
  } else {
    const ora = (db.oracoesBanco || []).find(o => o.id === chosenId);
    if (!db.oracoesSemana) db.oracoesSemana = [];
    const idx = db.oracoesSemana.findIndex(x => x.itemEstruturaId === pickerMode.targetId);
    const obj = { itemEstruturaId: pickerMode.targetId, oracaoId: chosenId, slides: ora ? ora.slides : [], ativo: true };
    if (idx >= 0) db.oracoesSemana[idx] = obj;
    else db.oracoesSemana.push(obj);
    selOracaoSemanaEstId = pickerMode.targetId;
  }
  fecharPicker();
  renderizarSecretaria();
}

// ======================================================
// OPERADOR & TELÃO
// ======================================================
function getPlaylistAtual() { return (db.playlists || []).find(p => p.id === estado.playlistId) || (db.playlists || [])[0] || null; }
function getImagemCapa() { return getPlaylistAtual()?.imagemEvangelhoUrl || db.imagensDrive?.[0]?.url || ''; }

function montarRoteiroCompleto() {
  const pl = getPlaylistAtual();
  if (!pl) return [];
  const cfg = pl.estruturaConfig || {};
  const itens = [];

  (db.estruturaMissa || []).forEach(it => {
    const c = cfg[it.id] || { ativo: it.ativoPadrao !== false, musicaId: '' };
    if (!c.ativo) return;

    if (it.tipo === 'musica' && c.musicaId) {
      const m = (db.musicas || []).find(x => x.id === c.musicaId);
      if (m) itens.push({ id: it.id, titulo: m.titulo, sub: `${it.nome}${m.interprete ? ' • ' + m.interprete : ''}`, isMusic: true, slides: m.slides || [] });
    } else if (it.tipo === 'oracao') {
      const os = (db.oracoesSemana || []).find(x => x.itemEstruturaId === it.id);
      if (os && os.ativo !== false && os.slides?.length) {
        itens.push({ id: it.id, titulo: it.nome, sub: it.grupo, isMusic: false, slides: os.slides });
      }
    } else if (it.tipo === 'aviso') {
      const ativos = (db.recados || []).filter(r => r.ativo);
      if (ativos.length) {
        const slides = [];
        ativos.forEach(r => (r.slides?.length ? r.slides : [{ tipo: 'recado', rotulo: r.titulo, texto: r.texto }]).forEach(s => slides.push(s)));
        itens.push({ id: it.id, titulo: it.nome, sub: 'Avisos Paroquiais', isMusic: false, slides });
      }
    } else if (it.tipo === 'preto') {
      itens.push({ id: it.id, titulo: it.nome, sub: 'Tela Preta / Silêncio', isMusic: false, slides: [{ tipo: 'preto', rotulo: 'Tela Preta', texto: '' }] });
    }
  });
  return itens;
}

function toggleMassMenu(e) { if (e) e.stopPropagation(); document.getElementById('mass-popover')?.classList.toggle('open'); }
document.addEventListener('click', () => document.getElementById('mass-popover')?.classList.remove('open'));
function escolherMissa(id) {
  estado = { ...estado, playlistId: id, modo: 'capa', itemId: '', titulo: 'Capa da Semana', slides: [], indice: 0 };
  document.getElementById('mass-popover')?.classList.remove('open');
  emitirEstado();
}
function emitirEstado() { try { localStorage.setItem(STATE_KEY, JSON.stringify(estado)); } catch (e) {} if (bc) bc.postMessage(estado); renderizar(); }
if (bc) bc.onmessage = ev => { estado = Object.assign(estado, ev.data); renderizar(); };

setInterval(() => {
  const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = document.getElementById('painel-relogio');
  const m = document.getElementById('mirror-clock');
  const t = document.getElementById('telao-clock');
  if (p) p.textContent = hora;
  if (m) { m.textContent = hora; m.style.display = estado.mostrarRelogio ? 'block' : 'none'; }
  if (t) { t.textContent = hora; t.style.display = (estado.mostrarRelogio && !estado.blackout) ? 'block' : 'none'; }
}, 1000);

function abrirTelao() { emitirEstado(); window.open('telao.html', 'VigiaiTelao', 'popup=yes,width=1280,height=720,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=no'); }
function alternarTelaCheia() { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); else document.exitFullscreen().catch(() => {}); }
function selecionarItem(id) {
  const item = montarRoteiroCompleto().find(x => x.id === id);
  if (!item) return;
  estado = { ...estado, modo: 'slide', itemId: item.id, titulo: item.titulo, isMusic: item.isMusic, slides: item.slides, indice: 0, blackout: item.slides[0]?.tipo === 'preto' };
  emitirEstado();
}
function selecionarSlide(idx) { estado.indice = idx; estado.blackout = estado.slides[idx]?.tipo === 'preto'; emitirEstado(); }
function proximoSlide() { if (estado.modo === 'slide' && estado.slides.length) { estado.indice = (estado.indice + 1) % estado.slides.length; emitirEstado(); } }
function slideAnterior() { if (estado.modo === 'slide' && estado.slides.length) { estado.indice = (estado.indice - 1 + estado.slides.length) % estado.slides.length; emitirEstado(); } }
function voltarParaInicio() { estado = { ...estado, modo: 'capa', itemId: '', titulo: 'Capa da Semana', slides: [], indice: 0, blackout: false }; emitirEstado(); }
function toggleBlackout() { estado.blackout = !estado.blackout; emitirEstado(); }
function toggleRelogio() { estado.mostrarRelogio = !estado.mostrarRelogio; emitirEstado(); }

function abrirModalBusca() { document.getElementById('modal-busca')?.classList.add('open'); renderizarBuscaLocal(); }
function fecharModalBusca() { document.getElementById('modal-busca')?.classList.remove('open'); }
function renderizarBuscaLocal() {
  const q = (document.getElementById('input-busca-musica')?.value || '').toLowerCase();
  const box = document.getElementById('resultados-busca-local');
  if (!box) return;
  const achados = (db.musicas || []).filter(m => `${m.titulo} ${m.interprete}`.toLowerCase().includes(q)).slice(0, 10);
  box.innerHTML = achados.map(m => `<div class="search-result-item"><div><strong>${escHtml(m.titulo)}</strong><div style="font-size:11px;color:#94a3b8;">${escHtml(m.interprete)}</div></div><button class="btn-green" onclick="projetarMusicaDireta('${escHtml(m.id)}')">Projetar</button></div>`).join('') || '<p style="color:#94a3b8;font-size:12px;">Não encontrada no acervo.</p>';
}
function projetarMusicaDireta(mid) {
  const m = (db.musicas || []).find(x => x.id === mid);
  if (!m) return;
  fecharModalBusca();
  estado = { ...estado, modo: 'slide', itemId: 'MUS-' + m.id, titulo: m.titulo, isMusic: true, slides: m.slides || [], indice: 0, blackout: false };
  emitirEstado();
}
async function buscarMusicaNaInternet() {
  const q = (document.getElementById('input-busca-musica')?.value || '').trim();
  const box = document.getElementById('resultados-busca-web');
  if (!q || !box) return;
  box.innerHTML = '<p style="color:#fde68a;font-size:12px;">Buscando...</p>';
  const resp = await fetch(`${API_BASE}?action=searchOnline&q=${encodeURIComponent(q)}&t=${Date.now()}`);
  const lista = await resp.json();
  box.innerHTML = (lista || []).map(it => `<div class="search-result-item"><div><strong>${escHtml(it.titulo)}</strong><div style="font-size:11px;color:#94a3b8;">${escHtml(it.interprete)}</div></div><button class="btn-green" onclick="baixarEProjetarTemporario('${escHtml(it.titulo).replace(/'/g,"\\'")}','${escHtml(it.interprete).replace(/'/g,"\\'")}')">1 Slide Temp</button></div>`).join('') || '<p style="color:#94a3b8;font-size:12px;">Nenhum resultado.</p>';
}
async function baixarEProjetarTemporario(titulo, interprete) {
  const resp = await fetch(`${API_BASE}?action=getLyrics&titulo=${encodeURIComponent(titulo)}&interprete=${encodeURIComponent(interprete)}&t=${Date.now()}`);
  const res = await resp.json();
  if (!res?.ok || !res.letra) return alert('Letra não encontrada automaticamente.');
  fecharModalBusca();
  estado = { ...estado, modo: 'slide', itemId: 'TEMP-' + Date.now(), titulo: titulo + ' (Temp)', isMusic: true, slides: [{ tipo: 'estrofe', rotulo: 'Slide Temporário', texto: res.letra.trim() }], indice: 0, blackout: false };
  emitirEstado();
}

function renderizar() {
  renderizarSecretaria();
  renderizarAdmin();

  const meta = lerMetaSync();
  if (!syncOnlineOk && meta.lastSync && (db.musicas?.length || db.estruturaMissa?.length)) {
    atualizarStatusSync(`● Base local (${meta.lastSync})`, false);
  }

  const roteiro = montarRoteiroCompleto();
  const capa = getImagemCapa();
  const corRef = db.config?.corRefrao || '#FDE68A';
  const corTxt = db.config?.corTexto || '#FFFFFF';

  const plAtual = getPlaylistAtual();
  const lblMass = document.getElementById('label-mass-ativa');
  const popMass = document.getElementById('mass-popover');
  if (lblMass) lblMass.textContent = plAtual ? plAtual.nome : 'Selecionar Missa';
  if (popMass) popMass.innerHTML = (db.playlists || []).map(p => `<button class="mass-option ${plAtual && p.id === plAtual.id ? 'active' : ''}" onclick="escolherMissa('${escHtml(p.id)}')"><span>${escHtml(p.nome)}</span>${plAtual && p.id === plAtual.id ? '<span>●</span>' : ''}</button>`).join('');

  const lista = document.getElementById('lista-roteiro');
  if (lista) lista.innerHTML = roteiro.map(it => `<div class="playlist-item ${estado.itemId === it.id ? 'active' : ''}" onclick="selecionarItem('${escHtml(it.id)}')"><div class="t">${escHtml(it.titulo)}</div><div class="s">${escHtml(it.sub)}</div></div>`).join('') || '<p style="color:#94a3b8;font-size:13px;">Nenhum item ativo neste horário.</p>';

  const grade = document.getElementById('grade-slides');
  if (grade) {
    document.getElementById('titulo-item-ativo').textContent = estado.titulo;
    document.getElementById('contador-slides').textContent = estado.modo === 'slide' ? `${estado.indice + 1}/${estado.slides.length}` : 'Capa';
    grade.innerHTML = estado.slides.map((s, i) => `<div class="slide-card ${s.tipo === 'refrao' ? 'refrao' : 'estrofe'} ${i === estado.indice ? 'active' : ''}" onclick="selecionarSlide(${i})"><div class="slide-label">${escHtml(s.rotulo || `Slide ${i + 1}`)}</div><div>${escHtml(estado.isMusic ? String(s.texto || '').toUpperCase() : s.texto)}</div></div>`).join('');
  }

  const mb = document.getElementById('mirror-box'), mt = document.getElementById('mirror-text'), mo = document.getElementById('mirror-overlay');
  if (mb && mt && mo) {
    mb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    if (estado.blackout) { mo.style.opacity = '1'; mt.innerHTML = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      mo.style.opacity = '0.55';
      mt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      const corpo = estado.isMusic ? String(s.texto || '').toUpperCase() : String(s.texto || '');
      if (s.tipo === 'recado' && s.rotulo) {
        mt.innerHTML = `<div style="color:${corRef};font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px;">${escHtml(s.rotulo)}</div><div>${escHtml(corpo)}</div>`;
      } else {
        mt.textContent = corpo;
      }
    } else { mo.style.opacity = '0'; mt.innerHTML = ''; }
  }

  const tb = document.getElementById('telao-body'), tt = document.getElementById('telao-text'), to = document.getElementById('telao-overlay');
  if (tb && tt && to) {
    tb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    tt.style.fontFamily = db.config?.fonteFamilia || "'Segoe UI', Inter, Arial, sans-serif";
    if (estado.blackout) { to.style.opacity = '1'; tt.innerHTML = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      to.style.opacity = String(1 - ((db.config?.visibilidadeFundoPct || 40) / 100));
      tt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      const corpo = estado.isMusic ? String(s.texto || '').toUpperCase() : String(s.texto || '');
      if (s.tipo === 'recado' && s.rotulo) {
        tt.innerHTML = `<div style="color:${corRef};font-size:0.55em;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-bottom:0.5em;">${escHtml(s.rotulo)}</div><div>${escHtml(corpo)}</div>`;
      } else {
        tt.textContent = corpo;
      }
    } else { to.style.opacity = '0'; tt.innerHTML = ''; }
  }
}

document.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (e.key === 'ArrowRight') proximoSlide();
  if (e.key === 'ArrowLeft') slideAnterior();
  if (e.key.toLowerCase() === 'b') toggleBlackout();
});

renderizar();
if (document.getElementById('lista-roteiro') || document.getElementById('secretaria-conteudo') || document.getElementById('admin-conteudo')) {
  sincronizarDados();
}
