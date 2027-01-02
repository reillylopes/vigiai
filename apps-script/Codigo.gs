/**
 * Vigiai API — backend novo e seguro (Apps Script standalone).
 *
 * Projeto: "Vigiai API". Implantar como Web App:
 *   executeAs = USER_DEPLOYING, access = ANYONE_ANONYMOUS.
 * A segurança NÃO está no acesso da implantação (a URL é pública por desenho,
 * para o front no GitHub Pages conseguir chamar sem conta Google): está aqui,
 * no código — PIN por papel validado no servidor (hash SHA-256 + salt),
 * token de sessão, deviceKey do aparelho do Operador e bloqueio por tentativas.
 *
 * Banco: planilha BD_VIGIAI, apontada pela Script Property BD_ID.
 * Fallback documentado: se BD_ID não estiver definida, usa BD_ID_FALLBACK
 * abaixo (BD de produção). Para testar na cópia de segurança, basta definir
 * BD_ID com o id da cópia — nenhum código muda.
 *
 * Schema: limpo e alinhado por cabeçalho (o BD está sendo realinhado).
 * A leitura tolera, como defesa barata, os deslocamentos conhecidos da
 * auditoria de 2027-01-01 (Playlists F/G trocados, Recados com JSON em
 * Atualizado_Em, Oracoes_Fixas deslocada). A escrita é SEMPRE alinhada
 * ao cabeçalho. Não há compatibilidade com o front/API antigos: o sistema
 * atual não está em uso e a implantação antiga será desativada.
 *
 * MULTI-PARÓQUIA (v2.1): um BD único para todas as paróquias, porque o
 * acervo de músicas/orações é compartilhado. Cada paróquia tem um slug
 * estável (ex.: 'cordemaria') que é o seu ID em tudo:
 *   - GLOBAIS (uma cópia só): Musicas, Oracoes_Banco, Oracoes_Fixas,
 *     Oracoes_Eucaristicas e Modelos_Missa (modelo-template somente
 *     leitura; não há action de gravar modelo). Em Musicas/Oracoes_Banco
 *     a coluna Paroquia_Id registra só a ORIGEM do cadastro — não bloqueia
 *     as outras paróquias: secretaria/admin de qualquer paróquia ativa
 *     grava no acervo, e apagar apaga para todas.
 *   - PARTICULARES (coluna Paroquia_Id, leitura/escrita filtradas pela
 *     paróquia da sessão): Config_Padrao (incl. capa e celebração, que
 *     moram em chaves internas de config), Estrutura_Missa, Playlists,
 *     Recados, Oracoes_Semana, Leituras_Semana. IDs nessas abas são
 *     escopados por paróquia (EST-20 existe em cada uma).
 *   - Aba Paroquias: registro (slug, nome, logo, cores, rodapé, ativo),
 *     criada pelo código se não existir.
 * PINs, deviceKey, token, bloqueio, estado e comandos são POR PARÓQUIA:
 * o PIN de uma nunca lê nem grava dado particular de outra. Linhas sem
 * Paroquia_Id (base anterior ao multi-paróquia) são da paróquia padrão;
 * PINs/deviceKey/token antigos (sem slug) também valem só para ela.
 *
 * Nenhum PIN, token ou segredo em texto puro neste arquivo nem na planilha.
 */

var VERSAO = '2.2.0';
var SLUG_PADRAO = 'cordemaria'; // primeira paróquia (setup original)
var BD_ID_FALLBACK = '1kxPYsm2-Cb9gGpt-g9Jd-lrHxAcDNbPUsfFPXLpN9Ec'; // BD_VIGIAI (produção)

var PAPEIS = ['secretaria', 'admin', 'operador', 'controle'];
// 'controle' (celular/tablet que comanda) entra com o PIN do operador.
var PAPEL_PIN = { secretaria: 'SECRETARIA', admin: 'ADMIN', operador: 'OPERADOR', controle: 'OPERADOR' };

var TOKEN_TTL_SEG = 12 * 60 * 60;      // 12h (guardado em Properties: CacheService limita a 6h)
var BLOQUEIO_MAX_ERROS = 5;
var BLOQUEIO_SEG = 15 * 60;            // 15 min
var ESTADO_TTL_SEG = 6 * 60 * 60;      // teto do CacheService
var COMANDOS_TTL_SEG = 60 * 60;
var CAPA_MAX_BYTES = 3 * 1024 * 1024;  // upload
var CAPA_DATAURL_MAX_BYTES = 800 * 1024; // acima disso, getData devolve url, não dataUrl
var PAYLOAD_MAX_CHARS = 5 * 1024 * 1024;
var PASTA_CAPAS = 'Vigiai Capas';

var ABA = {
  paroquias: 'Paroquias',
  config: 'Config_Padrao',
  estrutura: 'Estrutura_Missa',
  musicas: 'Musicas',
  oracoesBanco: 'Oracoes_Banco',
  oracoesSemana: 'Oracoes_Semana',
  oracoesFixas: 'Oracoes_Fixas',
  oracoesEucaristicas: 'Oracoes_Eucaristicas',
  modelos: 'Modelos_Missa',
  playlists: 'Playlists',
  recados: 'Recados',
  leituras: 'Leituras_Semana',
  capas: 'Capas_Historico'
};

// Cabeçalhos do schema limpo. Colunas que faltarem numa aba existente são
// acrescentadas ao fim (nunca renomeadas/reordenadas) na primeira escrita.
var CABECALHOS = {};
// Paroquia_Id vai sempre AO FIM: garantirColunas_ acrescenta a coluna numa
// aba antiga sem deslocar nenhuma coluna existente. Nas abas particulares
// ela é o dono da linha; em Musicas/Oracoes_Banco (globais), só a origem.
CABECALHOS[ABA.paroquias] = ['ID', 'Slug', 'Nome', 'Logo_Url', 'Cor_Primaria', 'Cor_Destaque', 'Rodape', 'Ativo', 'Atualizado_Em'];
CABECALHOS[ABA.config] = ['Chave', 'Valor', 'Descricao', 'Paroquia_Id'];
CABECALHOS[ABA.estrutura] = ['ID', 'Grupo', 'Nome', 'Tipo', 'Ordem', 'Ativo_Padrao', 'Atualizado_Em', 'Paroquia_Id'];
// Link_YouTube/Link_YouTube_Alt (Vigiai Cantor, 2027-01-02) vão AO FIM,
// depois de Paroquia_Id: garantirColunas_ acrescenta sem deslocar nada.
CABECALHOS[ABA.musicas] = ['ID', 'Titulo', 'Interprete', 'Momento', 'Tags', 'Refrao', 'Estrofes_JSON', 'Slides_JSON', 'Atualizado_Em', 'Comeca_Refrao', 'Paroquia_Id', 'Link_YouTube', 'Link_YouTube_Alt'];
CABECALHOS[ABA.oracoesBanco] = ['ID', 'Titulo', 'Slides_JSON', 'Atualizado_Em', 'Paroquia_Id'];
CABECALHOS[ABA.oracoesSemana] = ['Item_Estrutura_Id', 'Oracao_Id', 'Slides_JSON', 'Atualizado_Em', 'Paroquia_Id'];
CABECALHOS[ABA.oracoesFixas] = ['ID', 'Titulo', 'Categoria', 'Texto', 'Obrigatoria', 'Slides_JSON'];
CABECALHOS[ABA.oracoesEucaristicas] = ['ID', 'Nome', 'Prefacio', 'Respostas_JSON', 'Descricao', 'Ativo'];
CABECALHOS[ABA.modelos] = ['ID', 'Nome_Celebracao', 'Tipo_Modelo', 'Imagem_Evangelho_Url', 'Salmo_Refrao',
  'Salmo_Estrofes_JSON', 'Leituras_JSON', 'Oracao_Eucaristica_Id', 'Oracoes_Ids_JSON',
  'Musicas_Fixas_Ids_JSON', 'Atualizado_Em', 'Atos_Config_JSON'];
CABECALHOS[ABA.playlists] = ['ID', 'Nome_Horario', 'Modelo_Id', 'Imagem_Evangelho_Url', 'Musicas_Ids_JSON', 'Atualizado_Em', 'Atos_Override_JSON', 'Paroquia_Id'];
CABECALHOS[ABA.recados] = ['ID', 'Titulo', 'Texto', 'Ativo', 'Slides_JSON', 'Atualizado_Em', 'Paroquia_Id'];
CABECALHOS[ABA.leituras] = ['Tipo', 'Referencia', 'Titulo', 'Refrao', 'Texto', 'Revisado', 'Atualizado_Em', 'Paroquia_Id'];
// Memória de capas por Evangelho: uma linha por capa salva (arquivo no
// Drive + metadados pesquisáveis). A capa da semana continua morando nas
// chaves capa* da config; o histórico é o que permite reconhecer, um ano
// depois, que já existe capa para o mesmo Evangelho e sugerir reusar.
CABECALHOS[ABA.capas] = ['ID', 'File_Id', 'Referencia', 'Referencia_Norm', 'Titulo',
  'Celebracao', 'Salvo_Em', 'Mime', 'Tamanho', 'Paroquia_Id'];

var TIPOS_LEITURA = ['primeira', 'salmo', 'segunda', 'aclamacao', 'evangelho'];
var TIPOS_ESTRUTURA = ['musica', 'oracao', 'aviso', 'preto'];
var TIPOS_COMANDO = ['proximo', 'anterior', 'capa', 'telaPreta', 'pular'];

// Chaves de Config_Padrao que o Admin pode gravar via saveConfig.
var CONFIG_PERMITIDAS = ['nomeParoquia', 'logoParoquiaUrl', 'fonteFamilia', 'tamanhoFontePx',
  'corRefrao', 'corTexto', 'visibilidadeFundoPct', 'paddingV', 'paddingH',
  'mostrarRelogio', 'mostrarGuias'];
// Chaves internas (capa/celebração): gravadas só pelas actions próprias e
// nunca devolvidas cruas dentro de `config` no getData.
var CONFIG_INTERNAS = ['capaFileId', 'capaMime', 'capaTamanho', 'capaTitulo', 'capaReferencia',
  'capaAtualizadoEm', 'celebracaoNome', 'corLiturgica', 'dataDomingo', 'leiturasAtualizadoEm'];

/* ============================ entrada HTTP ============================ */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'ping') return responder_({ ok: true, app: 'vigiai-api', version: VERSAO });
  if (action === 'setupStatus') {
    return responder_(acaoSetupStatus_({ paroquia: (e.parameter && e.parameter.paroquia) || '' }));
  }
  return responder_(erro_('ACAO_DESCONHECIDA', 'Use POST com envelope JSON. GET só aceita action=ping ou action=setupStatus.'));
}

function doPost(e) {
  try {
    var bruto = (e && e.postData && e.postData.contents) || '';
    if (!bruto) return responder_(erro_('VALIDACAO', 'Corpo vazio.'));
    if (bruto.length > PAYLOAD_MAX_CHARS) return responder_(erro_('PAYLOAD_GRANDE', 'Payload acima do limite.'));
    var req;
    try { req = JSON.parse(bruto); } catch (err) { return responder_(erro_('VALIDACAO', 'JSON inválido.')); }
    if (!req || typeof req.action !== 'string') return responder_(erro_('VALIDACAO', 'Campo action obrigatório.'));
    var payload = (req.payload && typeof req.payload === 'object') ? req.payload : {};
    return responder_(despachar_(req.action, payload, req));
  } catch (err) {
    // Nunca vazar stack/mensagem interna para o cliente.
    return responder_(erro_('ERRO_INTERNO', 'Erro interno. Tente de novo; se persistir, avise o administrador.'));
  }
}

function responder_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function erro_(code, message) { return { ok: false, code: code, message: message }; }
function falha_(code, message) { var e = new Error(message); e.code = code; throw e; }

function despachar_(action, payload, req) {
  req = req || {};
  req.__action = action;
  try {
    switch (action) {
      case 'ping': return { ok: true, app: 'vigiai-api', version: VERSAO };
      case 'setupStatus': return acaoSetupStatus_(payload);
      case 'setup': return comLock_(function () { return acaoSetup_(payload); });
      case 'cadastrarParoquia': return comLock_(function () { return acaoCadastrarParoquia_(payload); });
      case 'login': return acaoLogin_(payload);
      case 'logout': return acaoLogout_(req);
      case 'getData': return acaoGetData_(payload, req);
      case 'searchOnline':
      case 'getLyrics':
        exigirLeitura_(req);
        return erro_('INDISPONIVEL', 'Busca de letras online não está disponível nesta versão. Cadastre a música manualmente no acervo.');
      // Acervo GLOBAL: secretaria/admin de qualquer paróquia ativa.
      case 'saveMusica': return comLock_(function () { return acaoSaveMusica_(payload, req); });
      case 'deleteMusica': return comLock_(function () { return acaoDelete_(ABA.musicas, payload, req, ['secretaria', 'admin'], false); });
      case 'saveOracaoBanco': return comLock_(function () { return acaoSaveOracaoBanco_(payload, req); });
      case 'deleteOracaoBanco': return comLock_(function () { return acaoDelete_(ABA.oracoesBanco, payload, req, ['secretaria', 'admin'], false); });
      // Particulares: sempre e só a paróquia da sessão.
      case 'saveOracoesSemana': return comLock_(function () { return acaoSaveOracoesSemana_(payload, req); });
      case 'saveRecado': return comLock_(function () { return acaoSaveRecado_(payload, req); });
      case 'deleteRecado': return comLock_(function () { return acaoDelete_(ABA.recados, payload, req, ['secretaria', 'admin'], true); });
      case 'savePlaylist': return comLock_(function () { return acaoSavePlaylist_(payload, req); });
      case 'deletePlaylist': return comLock_(function () { return acaoDelete_(ABA.playlists, payload, req, ['secretaria', 'admin'], true); });
      case 'saveLeiturasSemana': return comLock_(function () { return acaoSaveLeituras_(payload, req); });
      case 'saveCapa': return comLock_(function () { return acaoSaveCapa_(payload, req); });
      case 'usarCapa': return comLock_(function () { return acaoUsarCapa_(payload, req); });
      case 'capaImagem': return acaoCapaImagem_(payload, req);
      case 'saveConfig': return comLock_(function () { return acaoSaveConfig_(payload, req); });
      case 'saveParoquia': return comLock_(function () { return acaoSaveParoquia_(payload, req); });
      case 'saveEstruturaMissa': return comLock_(function () { return acaoSaveEstrutura_(payload, req); });
      case 'publicarEstado': return comLock_(function () { return acaoPublicarEstado_(payload, req); });
      case 'obterEstado': return acaoObterEstado_(payload, req);
      case 'enviarComando': return comLock_(function () { return acaoEnviarComando_(payload, req); });
      case 'lerComandos': return comLock_(function () { return acaoLerComandos_(payload, req); });
      default: return erro_('ACAO_DESCONHECIDA', 'Action desconhecida: ' + action);
    }
  } catch (err) {
    if (err && err.code) return erro_(err.code, err.message);
    throw err;
  }
}

function comLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) falha_('OCUPADO', 'Outra gravação em andamento. Tente de novo em instantes.');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ============================ utilidades ============================ */

function props_() { return PropertiesService.getScriptProperties(); }
function cache_() { return CacheService.getScriptCache(); }
function agoraISO_() { return new Date().toISOString(); }
function texto_(v, max) {
  if (v === null || v === undefined) return '';
  var s = String(v);
  if (max && s.length > max) falha_('VALIDACAO', 'Texto acima do limite de ' + max + ' caracteres.');
  return s;
}
function bool_(v, padrao) {
  if (v === true || v === 'SIM' || v === 'sim' || v === 'true' || v === 1) return true;
  if (v === false || v === 'NAO' || v === 'NÃO' || v === 'nao' || v === 'false' || v === 0) return false;
  return padrao;
}
function parseJSON_(v, padrao) {
  if (v === null || v === undefined || v === '') return padrao;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return padrao; }
}
function novoId_(prefixo) {
  return prefixo + '-' + Date.now().toString(36).toUpperCase() + '-' +
    Utilities.getUuid().replace(/-/g, '').substring(0, 6).toUpperCase();
}
function sha256Hex_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}
function hashComSalt_(salt, segredo) { return sha256Hex_(salt + ':' + segredo); }
function igualTempoConstante_(a, b) {
  a = String(a || ''); b = String(b || '');
  var diff = a.length ^ b.length;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  }
  return diff === 0;
}
function validarSlides_(slides) {
  if (!Array.isArray(slides)) falha_('VALIDACAO', 'slides deve ser uma lista.');
  if (slides.length > 200) falha_('VALIDACAO', 'Máximo de 200 slides por item.');
  return slides.map(function (s, i) {
    if (!s || typeof s !== 'object') falha_('VALIDACAO', 'Slide ' + (i + 1) + ' inválido.');
    return {
      tipo: texto_(s.tipo || 'oracao', 30),
      rotulo: texto_(s.rotulo || '', 120),
      texto: texto_(s.texto || '', 20000)
    };
  });
}

/**
 * Rodar no editor do Apps Script para gerar o valor da Script Property
 * SETUP_HASH a partir do código de instalação escolhido.
 * Ex.: gerarHashSetup('codigo-que-so-o-reilly-sabe') → copie o log para
 * Script Properties > SETUP_HASH. O código em si nunca fica gravado.
 * Vale para o setup da primeira paróquia e, com um código NOVO a cada
 * vez, para cadastrar cada paróquia seguinte (o servidor apaga o
 * SETUP_HASH assim que o código é usado).
 */
function gerarHashSetup(codigoInstalacao) {
  if (!codigoInstalacao || String(codigoInstalacao).length < 10) {
    throw new Error('Escolha um código de instalação com pelo menos 10 caracteres.');
  }
  var h = sha256Hex_(String(codigoInstalacao));
  Logger.log('SETUP_HASH=' + h);
  return h;
}

/* ============================ paróquias: slug e registro ============================ */

/**
 * Slug = ID estável da paróquia. Nunca muda depois do cadastro (o nome
 * pode). Formato: minúsculas, dígitos e hífens, 3–50 caracteres.
 */
function validarSlug_(slug) {
  slug = texto_(slug || '', 60).trim().toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 50) {
    falha_('VALIDACAO', 'Slug inválido. Use minúsculas, dígitos e hífens (ex.: cordemaria), 3 a 50 caracteres.');
  }
  return slug;
}

/** Slug vindo do payload: ausente = paróquia padrão (front antigo). */
function slugDoPayload_(payload) {
  var bruto = payload && payload.paroquia;
  if (bruto === undefined || bruto === null || bruto === '') return SLUG_PADRAO;
  return validarSlug_(bruto);
}

/** 'cordemaria' → 'CORDEMARIA' (pedaço das Script Properties). */
function chaveSlug_(slug) { return slug.toUpperCase().replace(/-/g, '_'); }

/** Dono de uma linha particular; sem Paroquia_Id = paróquia padrão (legado). */
function paroquiaDaLinha_(linha) {
  var v = texto_(linha && linha.Paroquia_Id || '').trim();
  return v || SLUG_PADRAO;
}

function linhaParaParoquia_(l) {
  var slug = texto_(l.Slug || l.ID || '').trim().toLowerCase();
  return {
    slug: slug,
    nome: texto_(l.Nome),
    logoUrl: texto_(l.Logo_Url),
    corPrimaria: texto_(l.Cor_Primaria),
    corDestaque: texto_(l.Cor_Destaque),
    rodape: texto_(l.Rodape),
    ativo: bool_(l.Ativo, true),
    atualizadoEm: texto_(l.Atualizado_Em)
  };
}

/**
 * Registro da paróquia na aba Paroquias, ou null se não existe.
 * Exceção de migração: se a aba ainda não existe (ou a linha da padrão
 * sumiu), a paróquia padrão existe "virtualmente" — é a paróquia única
 * da base anterior, e a linha real é (re)criada no setup/cadastro ou na
 * primeira gravação autenticada. Para as demais, sem linha = não existe.
 */
function registroParoquia_(slug) {
  var dados = lerAba_(ABA.paroquias, false);
  for (var i = 0; i < dados.linhas.length; i++) {
    var p = linhaParaParoquia_(dados.linhas[i]);
    if (p.slug === slug) return p;
  }
  if (slug === SLUG_PADRAO) {
    return { slug: slug, nome: '', logoUrl: '', corPrimaria: '', corDestaque: '',
             rodape: '', ativo: true, atualizadoEm: '', virtual: true };
  }
  return null;
}

/**
 * Garante a aba Paroquias (cria se não existir) e a linha da paróquia
 * padrão (nome/logo herdados da config legada). Só é chamada em caminho
 * de escrita já autorizado e sob lock (setup, cadastro, gravações) —
 * leitura (getData/login) nunca escreve na planilha.
 */
function garantirParoquias_() {
  garantirColunas_(ABA.paroquias);
  var dados = lerAba_(ABA.paroquias, false);
  var temPadrao = dados.linhas.some(function (l) {
    return linhaParaParoquia_(l).slug === SLUG_PADRAO;
  });
  if (!temPadrao) {
    var config = lerConfig_(SLUG_PADRAO);
    var logo = texto_(config.logoParoquiaUrl || '');
    if (logo.indexOf('data:') === 0 && logo.length > 200000) logo = ''; // leveza
    upsertPorId_(ABA.paroquias, {
      ID: SLUG_PADRAO, Slug: SLUG_PADRAO,
      Nome: texto_(config.nomeParoquia || ''),
      Logo_Url: logo, Cor_Primaria: '', Cor_Destaque: '', Rodape: '',
      Ativo: 'SIM', Atualizado_Em: agoraISO_()
    });
  }
}

/** Payload pode declarar a paróquia; se declarar outra, é tentativa cruzada. */
function conferirParoquiaPayload_(payload, slugSessao) {
  if (!payload || payload.paroquia === undefined || payload.paroquia === null || payload.paroquia === '') return;
  if (validarSlug_(payload.paroquia) !== slugSessao) {
    falha_('SEM_PERMISSAO', 'Sua sessão é da paróquia ' + slugSessao + ' e não acessa dados particulares de outra paróquia.');
  }
}

function validarCorHex_(v, rotulo) {
  v = texto_(v || '', 20).trim();
  if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) falha_('VALIDACAO', rotulo + ' deve ser cor hex #RRGGBB.');
  return v;
}

function validarLogoUrl_(v) {
  v = texto_(v || '', 2000).trim();
  if (v && !/^https?:\/\//.test(v) && v.indexOf('data:image/') !== 0) {
    falha_('VALIDACAO', 'logoUrl deve ser uma URL http(s) (logo hospedada) ou imagem data: pequena.');
  }
  return v;
}

/* ============================ autenticação (por paróquia) ============================ */

// PINs em Script Properties por slug: PIN_<SLUG>_SECRETARIA_HASH/SALT etc.
// (slug em maiúsculas, hífen vira '_': PIN_CORDEMARIA_ADMIN_HASH).
// Legado sem slug (PIN_SECRETARIA_HASH...) vale SÓ para a paróquia padrão.
function pinGuardado_(slug, chavePapel) {
  var p = props_();
  var hash = p.getProperty('PIN_' + chaveSlug_(slug) + '_' + chavePapel + '_HASH');
  if (hash) {
    return { hash: hash, salt: p.getProperty('PIN_' + chaveSlug_(slug) + '_' + chavePapel + '_SALT') || '' };
  }
  if (slug === SLUG_PADRAO) {
    var legado = p.getProperty('PIN_' + chavePapel + '_HASH');
    if (legado) return { hash: legado, salt: p.getProperty('PIN_' + chavePapel + '_SALT') || '' };
  }
  return null;
}

function configurado_(slug) {
  return !!(pinGuardado_(slug, 'SECRETARIA') && pinGuardado_(slug, 'ADMIN') &&
            pinGuardado_(slug, 'OPERADOR'));
}

function acaoSetupStatus_(payload) {
  var slug = slugDoPayload_(payload || {});
  var registro = registroParoquia_(slug);
  // bdIdDefinido=false significa que o fallback (produção) está em uso:
  // confira antes de testar, para não gravar na base real sem querer.
  return { ok: true, paroquia: slug, configurado: configurado_(slug),
           aberto: modoAberto_(),
           existe: !!(registro && !registro.virtual),
           ativo: registro ? registro.ativo : false,
           bdIdDefinido: !!props_().getProperty('BD_ID') };
}

function validarPin_(pin, rotulo) {
  pin = String(pin === null || pin === undefined ? '' : pin);
  if (!/^\d{6,12}$/.test(pin)) falha_('VALIDACAO', 'PIN ' + rotulo + ' deve ter de 6 a 12 dígitos.');
  return pin;
}

/** Valida os 3 PINs de uma paróquia (formato + todos diferentes). */
function validarPinsParoquia_(payload) {
  var pins = {
    secretaria: validarPin_(payload.pinSecretaria, 'da Secretaria'),
    admin: validarPin_(payload.pinAdmin, 'do Admin'),
    operador: validarPin_(payload.pinOperador, 'do Operador')
  };
  if (pins.admin === pins.secretaria) falha_('VALIDACAO', 'O PIN do Admin deve ser diferente do PIN da Secretaria.');
  if (pins.operador === pins.secretaria || pins.operador === pins.admin) {
    falha_('VALIDACAO', 'O PIN do Operador deve ser diferente dos demais.');
  }
  return pins;
}

function gravarPin_(slug, chavePapel, pin) {
  var salt = Utilities.getUuid();
  var p = props_();
  p.setProperty('PIN_' + chaveSlug_(slug) + '_' + chavePapel + '_SALT', salt);
  p.setProperty('PIN_' + chaveSlug_(slug) + '_' + chavePapel + '_HASH', hashComSalt_(salt, pin));
}

function gravarPins_(slug, pins) {
  gravarPin_(slug, 'SECRETARIA', pins.secretaria);
  gravarPin_(slug, 'ADMIN', pins.admin);
  gravarPin_(slug, 'OPERADOR', pins.operador);
}

/**
 * deviceKey do aparelho do Operador daquela paróquia: '<slug>.<uuid>.<uuid>'.
 * O slug vai em claro no prefixo (não é segredo) para o servidor saber de
 * qual paróquia conferir o hash. Devolvida UMA vez (setup/cadastro); no
 * servidor fica só o hash com salt em DEVICE_<SLUG>_HASH/SALT.
 */
function gerarDeviceKey_(slug) {
  var deviceKey = slug + '.' + Utilities.getUuid() + '.' + Utilities.getUuid();
  var salt = Utilities.getUuid();
  props_().setProperty('DEVICE_' + chaveSlug_(slug) + '_SALT', salt);
  props_().setProperty('DEVICE_' + chaveSlug_(slug) + '_HASH', hashComSalt_(salt, deviceKey));
  return deviceKey;
}

/* Código de instalação: uso único, com bloqueio por tentativas.
 * O dono define SETUP_HASH nas Script Properties (gerarHashSetup) para o
 * setup da primeira paróquia e REDEFINE um código novo para cada paróquia
 * nova; o código é apagado pelo servidor assim que é usado com sucesso. */
function conferirCodigoInstalacao_(payload) {
  var rest = bloqueioRestanteSeg_('setup');
  if (rest > 0) falha_('BLOQUEADO', 'Muitas tentativas. Aguarde ' + Math.ceil(rest / 60) + ' min e tente de novo.');
  var setupHash = props_().getProperty('SETUP_HASH');
  if (!setupHash) {
    falha_('SETUP_INVALIDO', 'SETUP_HASH não definida nas Script Properties. O dono precisa gerar um código de instalação novo (veja o README).');
  }
  var codigo = texto_(payload.codigoInstalacao || '', 200);
  if (!codigo || !igualTempoConstante_(sha256Hex_(codigo), setupHash)) {
    registrarErroPin_('setup');
    falha_('SETUP_INVALIDO', 'Código de instalação inválido.');
  }
  cache_().remove('fails_setup');
}

/** Campos de identidade da paróquia vindos de setup/cadastro/saveParoquia. */
function identidadeDoPayload_(payload, atual) {
  atual = atual || {};
  return {
    nome: payload.nome !== undefined ? texto_(payload.nome, 200).trim() : (atual.nome || ''),
    logoUrl: payload.logoUrl !== undefined ? validarLogoUrl_(payload.logoUrl) : (atual.logoUrl || ''),
    corPrimaria: payload.corPrimaria !== undefined ? validarCorHex_(payload.corPrimaria, 'corPrimaria') : (atual.corPrimaria || ''),
    corDestaque: payload.corDestaque !== undefined ? validarCorHex_(payload.corDestaque, 'corDestaque') : (atual.corDestaque || ''),
    rodape: payload.rodape !== undefined ? texto_(payload.rodape, 300) : (atual.rodape || '')
  };
}

function gravarRegistroParoquia_(slug, identidade) {
  upsertPorId_(ABA.paroquias, {
    ID: slug, Slug: slug, Nome: identidade.nome, Logo_Url: identidade.logoUrl,
    Cor_Primaria: identidade.corPrimaria, Cor_Destaque: identidade.corDestaque,
    Rodape: identidade.rodape, Ativo: 'SIM', Atualizado_Em: agoraISO_()
  });
}

/** Setup da PRIMEIRA paróquia (cordemaria), como sempre foi. */
function acaoSetup_(payload) {
  var slug = slugDoPayload_(payload);
  if (slug !== SLUG_PADRAO) {
    falha_('VALIDACAO', 'Setup é só da primeira paróquia (' + SLUG_PADRAO + '). Para outra paróquia, use cadastrarParoquia.');
  }
  if (configurado_(slug)) falha_('JA_CONFIGURADO', 'Esta paróquia já foi configurada. Setup não pode ser repetido.');
  conferirCodigoInstalacao_(payload);
  var pins = validarPinsParoquia_(payload);
  identidadeDoPayload_(payload, null); // valida cores/logo antes de gravar

  garantirParoquias_(); // cria aba + linha herdando nome/logo da config
  var identidade = identidadeDoPayload_(payload, registroParoquia_(slug));
  gravarRegistroParoquia_(slug, identidade);
  if (identidade.nome || identidade.logoUrl) {
    var pares = {};
    if (identidade.nome) pares.nomeParoquia = identidade.nome;
    if (identidade.logoUrl) pares.logoParoquiaUrl = identidade.logoUrl;
    gravarConfigChaves_(pares, null, slug);
  }
  gravarPins_(slug, pins);
  var deviceKey = gerarDeviceKey_(slug);
  props_().deleteProperty('SETUP_HASH'); // código de instalação é de uso único
  return { ok: true, configurado: true, paroquia: slug, deviceKey: deviceKey };
}

/**
 * Cadastro de uma paróquia NOVA. Autorização: só o código de instalação
 * novo que o dono gerou (SETUP_HASH redefinida por ele para esta paróquia,
 * uso único) — de propósito NÃO pede token de outra paróquia: admin de
 * uma paróquia não tem poder sobre outra, e quem controla as Script
 * Properties é o dono do sistema.
 *
 * Cria: registro em Paroquias, PINs e deviceKey próprios, estrutura de
 * missa copiada da paróquia padrão, config visual padrão (sem capa,
 * celebração nem leituras — isso é da semana de cada uma) e as playlists
 * dos horários pedidos. Se uma tentativa anterior morreu no meio (linha
 * existe, PINs não), repetir com um código válido completa o cadastro
 * sem duplicar o que já foi semeado.
 */
function acaoCadastrarParoquia_(payload) {
  var slug = validarSlug_(payload.slug || payload.paroquia || '');
  if (slug === SLUG_PADRAO) {
    falha_('VALIDACAO', SLUG_PADRAO + ' é a primeira paróquia: use setup (ou ela já está configurada).');
  }
  if (!configurado_(SLUG_PADRAO)) {
    falha_('NAO_CONFIGURADO', 'Configure a primeira paróquia (setup) antes de cadastrar outra.');
  }
  if (configurado_(slug)) falha_('JA_CONFIGURADO', 'Já existe uma paróquia configurada com o slug ' + slug + '.');
  conferirCodigoInstalacao_(payload);
  var pins = validarPinsParoquia_(payload);
  var identidade = identidadeDoPayload_(payload, registroParoquia_(slug));
  if (!identidade.nome) falha_('VALIDACAO', 'nome da paróquia é obrigatório.');
  var horarios = validarHorarios_(payload.horarios);

  garantirParoquias_();
  gravarRegistroParoquia_(slug, identidade);
  var estruturaItens = semearEstrutura_(slug);
  semearConfig_(slug, identidade);
  var playlists = semearPlaylists_(slug, horarios);
  gravarPins_(slug, pins);
  var deviceKey = gerarDeviceKey_(slug);
  props_().deleteProperty('SETUP_HASH'); // uso único: próximo cadastro pede código novo
  return {
    ok: true, configurado: true, deviceKey: deviceKey,
    paroquia: { slug: slug, nome: identidade.nome, logoUrl: identidade.logoUrl,
                corPrimaria: identidade.corPrimaria, corDestaque: identidade.corDestaque,
                cores: { primaria: identidade.corPrimaria, destaque: identidade.corDestaque },
                rodape: identidade.rodape },
    estruturaItens: estruturaItens, playlists: playlists
  };
}

function validarHorarios_(horarios) {
  if (!Array.isArray(horarios) || !horarios.length) {
    falha_('VALIDACAO', 'horarios deve ser uma lista com ao menos um {nome} (ex.: "Domingo — 10h00").');
  }
  if (horarios.length > 20) falha_('VALIDACAO', 'Máximo de 20 horários por paróquia.');
  var vistos = {};
  return horarios.map(function (h) {
    if (!h || typeof h !== 'object') falha_('VALIDACAO', 'Horário inválido.');
    var nome = texto_(h.nome || '', 120).trim();
    if (!nome) falha_('VALIDACAO', 'Todo horário precisa de nome.');
    var chave = nome.toLowerCase();
    if (vistos[chave]) falha_('VALIDACAO', 'Horário duplicado: ' + nome);
    vistos[chave] = true;
    return { nome: nome, estruturaConfig: h.estruturaConfig };
  });
}

/** Estrutura de missa copiada da paróquia padrão (mesmos IDs, dono novo). */
function semearEstrutura_(slug) {
  var existentes = lerAba_(ABA.estrutura, false).linhas
    .filter(function (l) { return paroquiaDaLinha_(l) === slug; });
  if (existentes.length) return existentes.length; // retomada: não duplica
  var objetos = lerAba_(ABA.estrutura, false).linhas
    .filter(function (l) { return paroquiaDaLinha_(l) === SLUG_PADRAO; })
    .map(function (l) {
      return { ID: String(l.ID), Grupo: texto_(l.Grupo), Nome: texto_(l.Nome),
               Tipo: texto_(l.Tipo), Ordem: Number(l.Ordem) || 0,
               Ativo_Padrao: bool_(l.Ativo_Padrao, true) ? 'SIM' : 'NAO',
               Atualizado_Em: agoraISO_(), Paroquia_Id: slug };
    });
  if (objetos.length) substituirLinhas_(ABA.estrutura, objetos, slug);
  return objetos.length;
}

/**
 * Config padrão da paróquia nova: visual da paróquia padrão (fonte, cores
 * do telão, margens...), nome/logo próprios. NÃO copia capa, celebração
 * nem leituras (chaves internas são da semana de cada paróquia).
 */
function semearConfig_(slug, identidade) {
  if (Object.keys(lerConfig_(slug)).length) return; // retomada
  var origem = lerConfig_(SLUG_PADRAO);
  var pares = {};
  Object.keys(origem).forEach(function (k) {
    if (CONFIG_INTERNAS.indexOf(k) >= 0) return;
    if (k === 'nomeParoquia' || k === 'logoParoquiaUrl') return;
    pares[k] = origem[k];
  });
  pares.nomeParoquia = identidade.nome;
  pares.logoParoquiaUrl = identidade.logoUrl;
  gravarConfigChaves_(pares, null, slug);
}

/** Playlists dos horários, com a estrutura padrão toda ativa e sem músicas. */
function semearPlaylists_(slug, horarios) {
  var existentes = lerAba_(ABA.playlists, false).linhas
    .filter(function (l) { return paroquiaDaLinha_(l) === slug; });
  if (existentes.length) {
    return existentes.map(function (l) { return { id: String(l.ID), nome: texto_(l.Nome_Horario) }; });
  }
  var estrutura = lerAba_(ABA.estrutura, false).linhas
    .filter(function (l) { return paroquiaDaLinha_(l) === slug; });
  var modeloPadrao = lerAba_(ABA.modelos, false).linhas.some(function (l) {
    return String(l.ID) === 'MOD-SEMANA';
  }) ? 'MOD-SEMANA' : '';
  return horarios.map(function (h) {
    var estruturaConfig = h.estruturaConfig !== undefined
      ? limparEstruturaConfig_(h.estruturaConfig)
      : estrutura.reduce(function (acc, l) {
          acc[String(l.ID)] = { ativo: bool_(l.Ativo_Padrao, true), musicaId: '' };
          return acc;
        }, {});
    var id = novoId_('PL');
    upsertPorId_(ABA.playlists, {
      ID: id, Nome_Horario: h.nome, Modelo_Id: modeloPadrao,
      Imagem_Evangelho_Url: '', Musicas_Ids_JSON: '[]',
      Atualizado_Em: agoraISO_(),
      Atos_Override_JSON: JSON.stringify(estruturaConfig)
    }, slug);
    return { id: id, nome: h.nome };
  });
}

/** Bloqueio por tentativas: chave é '<slug>_<papel>' (ou 'setup'). */
function bloqueioRestanteSeg_(chave) {
  var ate = cache_().get('lock_' + chave);
  if (!ate) return 0;
  var rest = Math.ceil((Number(ate) - Date.now()) / 1000);
  return rest > 0 ? rest : 0;
}

function registrarErroPin_(chave) {
  var c = cache_();
  var erros = Number(c.get('fails_' + chave) || 0) + 1;
  if (erros >= BLOQUEIO_MAX_ERROS) {
    c.put('lock_' + chave, String(Date.now() + BLOQUEIO_SEG * 1000), BLOQUEIO_SEG);
    c.remove('fails_' + chave);
  } else {
    c.put('fails_' + chave, String(erros), BLOQUEIO_SEG);
  }
}

function acaoLogin_(payload) {
  var slug = slugDoPayload_(payload);
  var papel = texto_(payload.papel || '', 30).toLowerCase();
  if (PAPEIS.indexOf(papel) < 0) falha_('VALIDACAO', 'Papel inválido. Use secretaria, admin, operador ou controle.');
  var registro = registroParoquia_(slug);
  if (!registro) falha_('NAO_ENCONTRADO', 'Paróquia não encontrada: ' + slug);
  if (!registro.ativo) falha_('PAROQUIA_INATIVA', 'Esta paróquia está inativa. Fale com o administrador do sistema.');
  if (!configurado_(slug)) falha_('NAO_CONFIGURADO', 'Paróquia ainda não configurada. Rode o setup/cadastro primeiro.');
  var chaveBloqueio = slug + '_' + papel;
  var rest = bloqueioRestanteSeg_(chaveBloqueio);
  if (rest > 0) falha_('BLOQUEADO', 'Muitas tentativas. Aguarde ' + Math.ceil(rest / 60) + ' min e tente de novo.');
  var pin = String(payload.pin === null || payload.pin === undefined ? '' : payload.pin);
  var guardado = pinGuardado_(slug, PAPEL_PIN[papel]);
  if (!pin || !guardado || !igualTempoConstante_(hashComSalt_(guardado.salt, pin), guardado.hash)) {
    registrarErroPin_(chaveBloqueio);
    falha_('PIN_INVALIDO', 'PIN inválido.');
  }
  cache_().remove('fails_' + chaveBloqueio);
  var token = Utilities.getUuid() + '.' + Utilities.getUuid();
  // Properties (não Cache): token vale 12h e o CacheService limita a 6h.
  // A chave é o hash do token — o token em si não fica gravado. O token
  // carrega slug+papel: é ele que amarra a sessão à paróquia.
  props_().setProperty('TOK_' + sha256Hex_(token),
    JSON.stringify({ papel: papel, paroquia: slug, expiraEm: Date.now() + TOKEN_TTL_SEG * 1000 }));
  return { ok: true, token: token, papel: papel, paroquia: slug, expiraEmSeg: TOKEN_TTL_SEG };
}

/** Sessão do token: {papel, paroquia}. Token antigo sem slug = padrão. */
function sessaoDoToken_(token) {
  if (!token || typeof token !== 'string') return null;
  var chave = 'TOK_' + sha256Hex_(token);
  var bruto = props_().getProperty(chave);
  if (!bruto) return null;
  var dados = parseJSON_(bruto, null);
  if (!dados || !dados.papel || Date.now() > Number(dados.expiraEm || 0)) {
    props_().deleteProperty(chave);
    return null;
  }
  var slug = SLUG_PADRAO;
  try { slug = dados.paroquia ? validarSlug_(dados.paroquia) : SLUG_PADRAO; }
  catch (e) { props_().deleteProperty(chave); return null; }
  return { papel: dados.papel, paroquia: slug };
}

/** Sessão da deviceKey: {papel:'operador', paroquia, device:true} ou null. */
function sessaoDaDeviceKey_(deviceKey) {
  if (!deviceKey || typeof deviceKey !== 'string') return null;
  var partes = deviceKey.split('.');
  var slug, salt, esperado;
  if (partes.length === 3) { // formato novo: '<slug>.<uuid>.<uuid>'
    try { slug = validarSlug_(partes[0]); } catch (e) { return null; }
    salt = props_().getProperty('DEVICE_' + chaveSlug_(slug) + '_SALT') || '';
    esperado = props_().getProperty('DEVICE_' + chaveSlug_(slug) + '_HASH') || '';
  } else if (partes.length === 2) { // legado sem slug: só paróquia padrão
    slug = SLUG_PADRAO;
    salt = props_().getProperty('DEVICE_OPERADOR_SALT') || '';
    esperado = props_().getProperty('DEVICE_OPERADOR_HASH') || '';
  } else {
    return null;
  }
  if (!esperado) return null;
  if (!igualTempoConstante_(hashComSalt_(salt, deviceKey), esperado)) return null;
  return { papel: 'operador', paroquia: slug, device: true };
}

function acaoLogout_(req) {
  if (req.token) props_().deleteProperty('TOK_' + sha256Hex_(String(req.token)));
  return { ok: true };
}

/* ============================ modo aberto (temporário) ============================ */
/**
 * MODO_ABERTO=1 nas Script Properties: demonstração SEM PIN (decisão do
 * dono em 2027-01-01, para apresentar o projeto ao vivo antes de bloquear).
 * Ligado: leitura, gravações da Secretaria e comandos do controle entram
 * sem token/deviceKey, como sessão sintética da paróquia do payload
 * (padrão: cordemaria). Continuam exigindo autenticação/código, mesmo
 * aberto: setup, cadastrarParoquia, ações só de admin (saveConfig,
 * saveParoquia, saveEstruturaMissa) e apagar do acervo global
 * (deleteMusica, deleteOracaoBanco). RISCO: quem tiver o link lê e edita
 * o conteúdo da paróquia. Desligar = apagar a propriedade MODO_ABERTO
 * (ou pôr 0): volta o PIN obrigatório na hora, sem novo deploy.
 */
var ACOES_SENSIVEIS = ['saveConfig', 'saveParoquia', 'saveEstruturaMissa',
                       'deleteMusica', 'deleteOracaoBanco'];
function modoAberto_() {
  var v = props_().getProperty('MODO_ABERTO');
  return v === '1' || v === 'true' || v === 'SIM' || v === 'sim';
}
function sessaoAberta_(req, papel) {
  if (!modoAberto_()) return null;
  if (ACOES_SENSIVEIS.indexOf(req && req.__action) >= 0) return null;
  var bruto = (req && (req.paroquiaId ||
    (req.payload && (req.payload.paroquiaId || req.payload.paroquia)))) || '';
  var slug = SLUG_PADRAO;
  try { if (bruto) slug = validarSlug_(bruto); } catch (e) { slug = SLUG_PADRAO; }
  return { papel: papel, paroquia: slug, aberto: true };
}

/** Leitura (getData): token de qualquer papel OU deviceKey — da paróquia. */
function exigirLeitura_(req) {
  var sessao = sessaoDoToken_(req.token) || sessaoDaDeviceKey_(req.deviceKey) ||
               sessaoAberta_(req, 'secretaria');
  if (!sessao) falha_('NAO_AUTENTICADO', 'Faça login para continuar.');
  return sessao;
}

/**
 * Gravação de conteúdo: token de um dos papéis listados, de uma paróquia
 * ATIVA (é o que autoriza gravar no acervo global). deviceKey NÃO grava
 * conteúdo. Também garante a aba Paroquias na primeira gravação após a
 * atualização para multi-paróquia. Devolve a sessão {papel, paroquia}.
 */
function exigirPapel_(req, papeis) {
  var sessao = sessaoDoToken_(req.token);
  if (!sessao && papeis.indexOf('secretaria') >= 0) {
    sessao = sessaoAberta_(req, 'secretaria');
  }
  if (!sessao) falha_('NAO_AUTENTICADO', 'Faça login para continuar.');
  if (papeis.indexOf(sessao.papel) < 0) {
    falha_('SEM_PERMISSAO', 'Seu papel (' + sessao.papel + ') não pode fazer isso.');
  }
  garantirParoquias_();
  var registro = registroParoquia_(sessao.paroquia);
  if (!registro || !registro.ativo) {
    falha_('PAROQUIA_INATIVA', 'Sua paróquia está inativa. Fale com o administrador do sistema.');
  }
  return sessao;
}

/** Operador em ação: token operador/controle conforme o caso, ou deviceKey. */
function exigirOperador_(req, aceitarControle) {
  var sessao = sessaoDoToken_(req.token);
  if (sessao && (sessao.papel === 'operador' || (aceitarControle && sessao.papel === 'controle'))) {
    return sessao;
  }
  var device = sessaoDaDeviceKey_(req.deviceKey);
  if (device) return device;
  if (sessao) falha_('SEM_PERMISSAO', 'Seu papel (' + sessao.papel + ') não pode fazer isso.');
  var aberta = sessaoAberta_(req, 'operador');
  if (aberta) return aberta;
  falha_('NAO_AUTENTICADO', 'Faça login para continuar.');
}

/* ============================ planilha (schema limpo) ============================ */

function bd_() {
  var id = props_().getProperty('BD_ID') || BD_ID_FALLBACK;
  return SpreadsheetApp.openById(id);
}

/** Lê uma aba por cabeçalho. Devolve {cabecalho, linhas:[{coluna:valor, __linha}]}. */
function lerAba_(nome, criarSeFaltar) {
  var ss = bd_();
  var sheet = ss.getSheetByName(nome);
  if (!sheet) {
    if (!criarSeFaltar) return { sheet: null, cabecalho: CABECALHOS[nome].slice(), linhas: [] };
    sheet = ss.insertSheet(nome);
    sheet.getRange(1, 1, 1, CABECALHOS[nome].length).setValues([CABECALHOS[nome]]);
    return { sheet: sheet, cabecalho: CABECALHOS[nome].slice(), linhas: [] };
  }
  var valores = sheet.getDataRange().getValues();
  if (!valores.length) return { sheet: sheet, cabecalho: CABECALHOS[nome].slice(), linhas: [] };
  var cabecalho = valores[0].map(function (c) { return String(c || '').trim(); });
  var linhas = [];
  for (var i = 1; i < valores.length; i++) {
    var row = valores[i];
    var vazia = row.every(function (c) { return c === '' || c === null || c === undefined; });
    if (vazia) continue;
    var obj = { __linha: i + 1, __bruto: row };
    for (var j = 0; j < cabecalho.length; j++) {
      if (cabecalho[j]) obj[cabecalho[j]] = (j < row.length ? row[j] : '');
    }
    linhas.push(obj);
  }
  return { sheet: sheet, cabecalho: cabecalho, linhas: linhas };
}

/** Garante as colunas do schema (acrescenta as que faltam ao fim). Devolve cabeçalho final. */
function garantirColunas_(nome) {
  var dados = lerAba_(nome, true);
  if (dados.sheet.getLastRow() === 0) {
    // Aba pré-existente e vazia (criada à mão): sem isto, a primeira linha
    // de dados viraria o "cabeçalho" e a leitura não acharia nada.
    dados.sheet.getRange(1, 1, 1, CABECALHOS[nome].length).setValues([CABECALHOS[nome]]);
    return { sheet: dados.sheet, cabecalho: CABECALHOS[nome].slice() };
  }
  var cab = dados.cabecalho.slice();
  var faltam = CABECALHOS[nome].filter(function (c) { return cab.indexOf(c) < 0; });
  if (faltam.length) {
    // escreve a partir da última coluna de cabeçalho preenchida
    var ultima = 0;
    for (var i = 0; i < cab.length; i++) if (cab[i]) ultima = i + 1;
    dados.sheet.getRange(1, ultima + 1, 1, faltam.length).setValues([faltam]);
    cab = cab.slice(0, ultima).concat(faltam);
  }
  return { sheet: dados.sheet, cabecalho: cab };
}

function linhaParaValores_(cabecalho, obj) {
  return cabecalho.map(function (c) {
    var v = obj[c];
    return (v === undefined || v === null) ? '' : v;
  });
}

/**
 * Upsert por ID (coluna ID). obj usa nomes de coluna. Devolve o id.
 * Com `slug` (aba particular), a identidade é (Paroquia_Id, ID): linha de
 * outra paróquia com o mesmo ID é outro registro e nunca é tocada; a
 * escrita sempre grava Paroquia_Id. Sem slug (aba global/Paroquias), o ID
 * é global.
 */
function upsertPorId_(nome, obj, slug) {
  var g = garantirColunas_(nome);
  if (slug) obj.Paroquia_Id = slug;
  var dados = lerAba_(nome, false);
  var existente = null;
  for (var i = 0; i < dados.linhas.length; i++) {
    if (String(dados.linhas[i].ID) !== String(obj.ID)) continue;
    if (slug && paroquiaDaLinha_(dados.linhas[i]) !== slug) continue;
    existente = dados.linhas[i]; break;
  }
  // Preserva colunas não enviadas de um registro existente.
  if (existente) {
    g.cabecalho.forEach(function (c) {
      if (obj[c] === undefined && existente[c] !== undefined) obj[c] = existente[c];
    });
  }
  var valores = linhaParaValores_(g.cabecalho, obj);
  if (existente) {
    g.sheet.getRange(existente.__linha, 1, 1, valores.length).setValues([valores]);
  } else {
    g.sheet.appendRow(valores);
  }
  return obj.ID;
}

/** Apaga por ID; com `slug`, só apaga linha daquela paróquia. */
function apagarPorId_(nome, id, slug) {
  var dados = lerAba_(nome, false);
  for (var i = 0; i < dados.linhas.length; i++) {
    if (String(dados.linhas[i].ID) !== String(id)) continue;
    if (slug && paroquiaDaLinha_(dados.linhas[i]) !== slug) continue;
    dados.sheet.deleteRow(dados.linhas[i].__linha);
    return true;
  }
  return false;
}

/**
 * Substituição das linhas DAQUELA paróquia (estrutura, orações da semana,
 * leituras): linhas das outras são preservadas como estão (linha legada
 * sem Paroquia_Id é reescrita já carimbada como paróquia padrão).
 */
function substituirLinhas_(nome, objetos, slug) {
  var g = garantirColunas_(nome);
  var dados = lerAba_(nome, false);
  var mantidas = dados.linhas
    .filter(function (l) { return paroquiaDaLinha_(l) !== slug; })
    .map(function (l) {
      var o = {};
      g.cabecalho.forEach(function (c) { o[c] = l[c]; });
      o.Paroquia_Id = paroquiaDaLinha_(l);
      return o;
    });
  objetos.forEach(function (o) { o.Paroquia_Id = slug; });
  var todas = mantidas.concat(objetos);
  var ultima = g.sheet.getLastRow();
  if (ultima > 1) {
    g.sheet.getRange(2, 1, ultima - 1, Math.max(g.cabecalho.length, g.sheet.getLastColumn()))
      .clearContent();
  }
  if (todas.length) {
    var valores = todas.map(function (o) { return linhaParaValores_(g.cabecalho, o); });
    g.sheet.getRange(2, 1, valores.length, g.cabecalho.length).setValues(valores);
  }
}

/** Config (chave→valor) só daquela paróquia. */
function lerConfig_(slug) {
  var dados = lerAba_(ABA.config, false);
  var config = {};
  dados.linhas.forEach(function (l) {
    if (l.Chave && paroquiaDaLinha_(l) === slug) {
      config[String(l.Chave)] = (l.Valor === undefined ? '' : l.Valor);
    }
  });
  return config;
}

/** Grava chaves de config daquela paróquia (identidade = Chave+Paroquia_Id). */
function gravarConfigChaves_(pares, descricoes, slug) {
  var g = garantirColunas_(ABA.config);
  var dados = lerAba_(ABA.config, false);
  var porChave = {};
  dados.linhas.forEach(function (l) {
    if (paroquiaDaLinha_(l) === slug) porChave[String(l.Chave)] = l;
  });
  Object.keys(pares).forEach(function (chave) {
    var obj = {
      Chave: chave,
      Valor: pares[chave],
      Descricao: (descricoes && descricoes[chave]) ||
        (porChave[chave] ? porChave[chave].Descricao : '') || '',
      Paroquia_Id: slug
    };
    var valores = linhaParaValores_(g.cabecalho, obj);
    if (porChave[chave]) {
      g.sheet.getRange(porChave[chave].__linha, 1, 1, valores.length).setValues([valores]);
    } else {
      g.sheet.appendRow(valores);
    }
  });
}

/* ---- defesa barata: deslocamentos conhecidos da auditoria (só leitura) ---- */
function pareceJSON_(v) {
  return typeof v === 'string' && /^\s*[\[{]/.test(v);
}
function pareceTimestamp_(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
}

/* ============================ getData (formato limpo) ============================ */

/**
 * getData {paroquia: slug}: acervo GLOBAL inteiro + particulares SÓ da
 * paróquia da sessão. Se o payload declarar outra paróquia, recusa —
 * quem manda é a sessão (token/deviceKey), nunca o payload.
 */
function acaoGetData_(payload, req) {
  var sessao = exigirLeitura_(req);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var slug = sessao.paroquia;
  var registro = registroParoquia_(slug);
  if (!registro || !registro.ativo) {
    falha_('PAROQUIA_INATIVA', 'Sua paróquia está inativa. Fale com o administrador do sistema.');
  }
  var configBruta = lerConfig_(slug);
  var config = {};
  Object.keys(configBruta).forEach(function (k) {
    if (CONFIG_INTERNAS.indexOf(k) >= 0) return;
    var v = configBruta[k];
    // Leveza: logo em base64 gigante não volta (front usa logo própria/URL).
    if (k === 'logoParoquiaUrl' && typeof v === 'string' && v.indexOf('data:') === 0 && v.length > 200000) v = '';
    config[k] = v;
  });
  ['tamanhoFontePx', 'visibilidadeFundoPct', 'paddingV', 'paddingH'].forEach(function (k) {
    if (config[k] !== undefined && config[k] !== '') config[k] = Number(config[k]);
  });
  // Identidade: a aba Paroquias manda em nome/logo/cores/rodapé; a config
  // da paróquia é o fallback (base anterior ao multi-paróquia).
  var paroquia = {
    slug: slug,
    nome: registro.nome || texto_(config.nomeParoquia || ''),
    logoUrl: registro.logoUrl || texto_(config.logoParoquiaUrl || ''),
    corPrimaria: registro.corPrimaria,
    corDestaque: registro.corDestaque,
    cores: { primaria: registro.corPrimaria, destaque: registro.corDestaque },
    rodape: registro.rodape
  };
  if (paroquia.nome) config.nomeParoquia = paroquia.nome;
  if (paroquia.logoUrl) config.logoParoquiaUrl = paroquia.logoUrl;

  var daParoquia = function (l) { return paroquiaDaLinha_(l) === slug; };

  var estruturaMissa = lerAba_(ABA.estrutura, false).linhas.filter(daParoquia).map(function (l) {
    return {
      id: String(l.ID), grupo: texto_(l.Grupo), nome: texto_(l.Nome),
      tipo: texto_(l.Tipo), ordem: Number(l.Ordem) || 0,
      ativoPadrao: bool_(l.Ativo_Padrao, true), paroquiaId: slug
    };
  }).sort(function (a, b) { return a.ordem - b.ordem; });

  var musicas = lerAba_(ABA.musicas, false).linhas.map(function (l) {
    return {
      id: String(l.ID), titulo: texto_(l.Titulo), interprete: texto_(l.Interprete),
      momento: texto_(l.Momento), tags: texto_(l.Tags),
      refrao: texto_(l.Refrao), estrofes: parseJSON_(l.Estrofes_JSON, []),
      slides: parseJSON_(l.Slides_JSON, []),
      comecaRefrao: bool_(l.Comeca_Refrao, false),
      linkYoutube: texto_(l.Link_YouTube || ''),
      linkYoutubeAlt: texto_(l.Link_YouTube_Alt || ''),
      // Acervo global: Paroquia_Id é só a origem do cadastro ('' = legado).
      origemParoquiaId: texto_(l.Paroquia_Id || ''),
      atualizadoEm: texto_(l.Atualizado_Em)
    };
  });

  var oracoesBanco = lerAba_(ABA.oracoesBanco, false).linhas.map(function (l) {
    return { id: String(l.ID), titulo: texto_(l.Titulo), slides: parseJSON_(l.Slides_JSON, []),
             origemParoquiaId: texto_(l.Paroquia_Id || ''),
             atualizadoEm: texto_(l.Atualizado_Em) };
  });

  var oracoesSemana = lerAba_(ABA.oracoesSemana, false).linhas.filter(daParoquia).map(function (l) {
    return {
      itemEstruturaId: String(l.Item_Estrutura_Id), oracaoId: String(l.Oracao_Id || ''),
      slides: parseJSON_(l.Slides_JSON, []),
      ativo: true, // schema final não tem coluna Ativo: item presente = ativo
      paroquiaId: slug,
      atualizadoEm: texto_(l.Atualizado_Em)
    };
  });

  var oracoesFixas = lerAba_(ABA.oracoesFixas, false).linhas.map(function (l) {
    // Defesa barata (schema antigo deslocado): sem coluna Texto, Obrigatoria
    // guardando o texto integral e Slides_JSON vazio.
    var deslocada = !l.Texto && !l.Slides_JSON && l.Obrigatoria &&
      ['SIM', 'NAO', 'NÃO'].indexOf(String(l.Obrigatoria).trim().toUpperCase()) < 0;
    if (deslocada) {
      return {
        id: String(l.ID), titulo: texto_(l.Categoria), categoria: texto_(l.Titulo),
        texto: texto_(l.Obrigatoria), obrigatoria: false,
        slides: [{ tipo: 'oracao', rotulo: texto_(l.Categoria), texto: texto_(l.Obrigatoria) }]
      };
    }
    var slides = parseJSON_(l.Slides_JSON, []);
    if (!slides.length && l.Texto) {
      slides = [{ tipo: 'oracao', rotulo: texto_(l.Titulo), texto: texto_(l.Texto) }];
    }
    return {
      id: String(l.ID), titulo: texto_(l.Titulo), categoria: texto_(l.Categoria),
      texto: texto_(l.Texto), obrigatoria: bool_(l.Obrigatoria, false), slides: slides
    };
  });

  var oracoesEucaristicas = lerAba_(ABA.oracoesEucaristicas, false).linhas.map(function (l) {
    return {
      id: String(l.ID), nome: texto_(l.Nome), prefacio: texto_(l.Prefacio),
      respostas: parseJSON_(l.Respostas_JSON, []),
      descricao: texto_(l.Descricao), ativo: bool_(l.Ativo, true)
    };
  });

  var modelosMissa = lerAba_(ABA.modelos, false).linhas.map(function (l) {
    return {
      id: String(l.ID), nomeCelebracao: texto_(l.Nome_Celebracao),
      tipoModelo: texto_(l.Tipo_Modelo),
      imagemEvangelhoUrl: texto_(l.Imagem_Evangelho_Url),
      salmoRefrao: texto_(l.Salmo_Refrao),
      salmoEstrofes: parseJSON_(l.Salmo_Estrofes_JSON, []),
      oracaoEucaristicaId: texto_(l.Oracao_Eucaristica_Id),
      oracoesIds: parseJSON_(l.Oracoes_Ids_JSON, []),
      atualizadoEm: texto_(l.Atualizado_Em)
    };
  });

  var playlists = lerAba_(ABA.playlists, false).linhas.filter(daParoquia).map(function (l) {
    // Defesa: PL-SAB tinha Atos_Override_JSON e Atualizado_Em trocados.
    var atos = l.Atos_Override_JSON, atualizado = l.Atualizado_Em;
    if (pareceJSON_(atualizado) && (pareceTimestamp_(atos) || !atos)) {
      var tmp = atos; atos = atualizado; atualizado = tmp;
    }
    return {
      id: String(l.ID), nome: texto_(l.Nome_Horario), modeloId: texto_(l.Modelo_Id),
      imagemEvangelhoUrl: texto_(l.Imagem_Evangelho_Url),
      musicaIds: [], // fonte única das músicas da missa é estruturaConfig
      estruturaConfig: parseJSON_(atos, {}),
      paroquiaId: slug,
      atualizadoEm: texto_(atualizado)
    };
  });

  var recados = lerAba_(ABA.recados, false).linhas.filter(daParoquia).map(function (l) {
    // Defesa: REC-1 tinha o JSON de slides em Atualizado_Em e o timestamp
    // numa 6ª coluna sem cabeçalho.
    var slides = parseJSON_(l.Slides_JSON, null);
    var atualizado = l.Atualizado_Em;
    if ((!slides || !slides.length) && pareceJSON_(atualizado)) {
      slides = parseJSON_(atualizado, []);
      var extra = l.__bruto && l.__bruto[5];
      atualizado = pareceTimestamp_(extra) ? extra : '';
    }
    return {
      id: String(l.ID), titulo: texto_(l.Titulo), texto: texto_(l.Texto),
      ativo: bool_(l.Ativo, true), slides: slides || [], paroquiaId: slug,
      atualizadoEm: texto_(atualizado)
    };
  });

  var leituras = lerLeituras_(configBruta, slug);
  var capa = montarCapa_(configBruta);

  return {
    ok: true, version: VERSAO,
    paroquia: paroquia,
    config: config,
    estruturaMissa: estruturaMissa,
    musicas: musicas,
    oracoesBanco: oracoesBanco,
    oracoesSemana: oracoesSemana,
    oracoesFixas: oracoesFixas,
    oracoesEucaristicas: oracoesEucaristicas,
    modelosMissa: modelosMissa,
    playlists: playlists,
    recados: recados,
    // Leveza: sem base64 aqui. Só a url da capa atual, se houver arquivo.
    imagensDrive: capa.url ? [{ url: capa.url }] : [],
    capa: capa,
    capas: listarCapas_(slug, configBruta),
    leiturasSemana: leituras,
    celebracao: leituras.celebracao
  };
}

function leituraVazia_() {
  return { referencia: '', titulo: '', refrao: '', texto: '', revisado: false };
}

function lerLeituras_(configBruta, slug) {
  var porTipo = {};
  TIPOS_LEITURA.forEach(function (t) { porTipo[t] = leituraVazia_(); });
  lerAba_(ABA.leituras, false).linhas.forEach(function (l) {
    if (paroquiaDaLinha_(l) !== slug) return;
    var tipo = String(l.Tipo || '').toLowerCase();
    if (TIPOS_LEITURA.indexOf(tipo) < 0) return;
    porTipo[tipo] = {
      referencia: texto_(l.Referencia), titulo: texto_(l.Titulo),
      refrao: texto_(l.Refrao), texto: texto_(l.Texto),
      revisado: bool_(l.Revisado, false)
    };
  });
  var celebracao = {
    nome: texto_(configBruta.celebracaoNome || ''),
    corLiturgica: texto_(configBruta.corLiturgica || ''),
    dataDomingo: texto_(configBruta.dataDomingo || ''),
    atualizadoEm: texto_(configBruta.leiturasAtualizadoEm || '')
  };
  return {
    celebracao: celebracao,
    corLiturgica: celebracao.corLiturgica,
    dataDomingo: celebracao.dataDomingo,
    atualizadoEm: celebracao.atualizadoEm,
    leituras: porTipo
  };
}

function montarCapa_(configBruta) {
  var capa = {
    url: '', dataUrl: '', fileId: '',
    titulo: texto_(configBruta.capaTitulo || ''),
    referencia: texto_(configBruta.capaReferencia || ''),
    referenciaNorm: normalizarReferencia_(configBruta.capaReferencia || ''),
    atualizadoEm: texto_(configBruta.capaAtualizadoEm || '')
  };
  var fileId = texto_(configBruta.capaFileId || '');
  capa.fileId = fileId;
  if (!fileId) return capa;
  capa.url = 'https://drive.google.com/file/d/' + fileId + '/view';
  var tamanho = Number(configBruta.capaTamanho || 0);
  if (tamanho > 0 && tamanho <= CAPA_DATAURL_MAX_BYTES) {
    try {
      var blob = DriveApp.getFileById(fileId).getBlob();
      var mime = texto_(configBruta.capaMime || blob.getContentType() || 'image/jpeg');
      capa.dataUrl = 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) {
      capa.dataUrl = ''; // arquivo sumiu do Drive: front cai para url/placeholder
    }
  }
  return capa;
}

/* ============================ gravações de conteúdo ============================ */

/** Link de estudo do Vigiai Cantor: vazio ou URL do YouTube, nada além. */
function validarLinkYoutube_(valor) {
  var url = texto_(valor || '', 500).trim();
  if (!url) return '';
  if (!/^https:\/\/(www\.|m\.|music\.)?youtube\.com\/(watch\?|shorts\/|live\/|embed\/)\S*$/.test(url) &&
      !/^https:\/\/youtu\.be\/\S+$/.test(url)) {
    falha_('VALIDACAO', 'Link do YouTube inválido: cole o endereço completo do vídeo (youtube.com ou youtu.be).');
  }
  return url;
}

function acaoSaveMusica_(payload, req) {
  // Acervo global: secretaria/admin de qualquer paróquia ativa grava;
  // Paroquia_Id guarda só a origem do cadastro (edição não troca a origem).
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var titulo = texto_(payload.titulo || '', 300).trim();
  if (!titulo) falha_('VALIDACAO', 'Título da música é obrigatório.');
  var slides = validarSlides_(payload.slides || []);
  var refrao = payload.refrao !== undefined ? texto_(payload.refrao, 20000)
    : slides.filter(function (s) { return s.tipo === 'refrao'; })
        .map(function (s) { return s.texto; }).join('\n\n');
  var estrofes = Array.isArray(payload.estrofes) ? payload.estrofes.map(function (t) { return texto_(t, 20000); })
    : slides.filter(function (s) { return s.tipo === 'estrofe'; })
        .map(function (s) { return s.texto; });
  var id = texto_(payload.id || '', 80) || novoId_('MUS');
  var obj = {
    ID: id, Titulo: titulo,
    Slides_JSON: JSON.stringify(slides),
    Refrao: refrao, Estrofes_JSON: JSON.stringify(estrofes),
    Atualizado_Em: agoraISO_()
  };
  if (payload.interprete !== undefined) obj.Interprete = texto_(payload.interprete, 200);
  if (payload.momento !== undefined) obj.Momento = texto_(payload.momento, 80);
  if (payload.tags !== undefined) obj.Tags = texto_(payload.tags, 300);
  if (payload.comecaRefrao !== undefined) obj.Comeca_Refrao = payload.comecaRefrao ? 'SIM' : 'NAO';
  if (payload.linkYoutube !== undefined) obj.Link_YouTube = validarLinkYoutube_(payload.linkYoutube);
  if (payload.linkYoutubeAlt !== undefined) obj.Link_YouTube_Alt = validarLinkYoutube_(payload.linkYoutubeAlt);
  var jaExiste = lerAba_(ABA.musicas, false).linhas.some(function (l) {
    return String(l.ID) === String(id);
  });
  if (!jaExiste) obj.Paroquia_Id = sessao.paroquia;
  upsertPorId_(ABA.musicas, obj);
  return { ok: true, id: id };
}

function acaoSaveOracaoBanco_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']); // acervo global
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var titulo = texto_(payload.titulo || '', 300).trim();
  if (!titulo) falha_('VALIDACAO', 'Título da oração é obrigatório.');
  var id = texto_(payload.id || '', 80) || novoId_('ORA');
  var obj = {
    ID: id, Titulo: titulo,
    Slides_JSON: JSON.stringify(validarSlides_(payload.slides || [])),
    Atualizado_Em: agoraISO_()
  };
  var jaExiste = lerAba_(ABA.oracoesBanco, false).linhas.some(function (l) {
    return String(l.ID) === String(id);
  });
  if (!jaExiste) obj.Paroquia_Id = sessao.paroquia; // origem, sem bloquear ninguém
  upsertPorId_(ABA.oracoesBanco, obj);
  return { ok: true, id: id };
}

function acaoSaveOracoesSemana_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  if (!Array.isArray(payload.itens)) falha_('VALIDACAO', 'itens deve ser uma lista.');
  if (payload.itens.length > 100) falha_('VALIDACAO', 'Máximo de 100 itens.');
  var vistos = {};
  // Schema final sem coluna Ativo: desmarcar = item não entra (substituição
  // total). Ao remarcar, o front copia os slides de novo do banco/fixas.
  var objetos = payload.itens.filter(function (item) {
    return item && bool_(item.ativo, true) && texto_(item.oracaoId || '', 80).trim();
  }).map(function (item) {
    if (!item || typeof item !== 'object') falha_('VALIDACAO', 'Item inválido.');
    var estId = texto_(item.itemEstruturaId || '', 80).trim();
    if (!estId) falha_('VALIDACAO', 'itemEstruturaId é obrigatório.');
    if (vistos[estId]) falha_('VALIDACAO', 'itemEstruturaId duplicado: ' + estId);
    vistos[estId] = true;
    return {
      Item_Estrutura_Id: estId,
      Oracao_Id: texto_(item.oracaoId || '', 80),
      Slides_JSON: JSON.stringify(validarSlides_(item.slides || [])),
      Atualizado_Em: agoraISO_()
    };
  });
  substituirLinhas_(ABA.oracoesSemana, objetos, sessao.paroquia);
  return { ok: true, total: objetos.length };
}

function acaoSaveRecado_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var titulo = texto_(payload.titulo || '', 300).trim();
  if (!titulo) falha_('VALIDACAO', 'Título do recado é obrigatório.');
  var textoRecado = texto_(payload.texto || '', 20000);
  var slides = payload.slides !== undefined ? validarSlides_(payload.slides)
    : textoRecado.split(/\n\s*\n/).filter(function (t) { return t.trim(); })
        .map(function (t, i) { return { tipo: 'recado', rotulo: titulo + ' (' + (i + 1) + ')', texto: t.trim() }; });
  var id = texto_(payload.id || '', 80) || novoId_('REC');
  upsertPorId_(ABA.recados, {
    ID: id, Titulo: titulo, Texto: textoRecado,
    Ativo: bool_(payload.ativo, true) ? 'SIM' : 'NAO',
    Atualizado_Em: agoraISO_(),
    Slides_JSON: JSON.stringify(slides)
  }, sessao.paroquia);
  return { ok: true, id: id };
}

function limparEstruturaConfig_(estruturaConfig) {
  if (!estruturaConfig || typeof estruturaConfig !== 'object' || Array.isArray(estruturaConfig)) {
    falha_('VALIDACAO', 'estruturaConfig deve ser um objeto {EST-id: {ativo, musicaId}}.');
  }
  var limpo = {};
  Object.keys(estruturaConfig).slice(0, 100).forEach(function (estId) {
    var c = estruturaConfig[estId] || {};
    limpo[texto_(estId, 80)] = {
      ativo: bool_(c.ativo, true),
      musicaId: texto_(c.musicaId || '', 80)
    };
  });
  return limpo;
}

function acaoSavePlaylist_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var nome = texto_(payload.nome || '', 120).trim();
  if (!nome) falha_('VALIDACAO', 'Nome do horário é obrigatório.');
  var limpo = limparEstruturaConfig_(payload.estruturaConfig || {});
  var id = texto_(payload.id || '', 80) || novoId_('PL');
  var obj = {
    ID: id, Nome_Horario: nome,
    Musicas_Ids_JSON: '[]', // fonte única = estruturaConfig (Atos_Override_JSON)
    Atualizado_Em: agoraISO_(),               // alinhado: F = timestamp
    Atos_Override_JSON: JSON.stringify(limpo) // alinhado: G = JSON
  };
  if (payload.modeloId !== undefined) obj.Modelo_Id = texto_(payload.modeloId, 80);
  if (payload.imagemEvangelhoUrl !== undefined) obj.Imagem_Evangelho_Url = texto_(payload.imagemEvangelhoUrl, 2000);
  upsertPorId_(ABA.playlists, obj, sessao.paroquia);
  return { ok: true, id: id };
}

/**
 * Apagar: aba particular só apaga linha da própria paróquia (id de outra
 * paróquia = NAO_ENCONTRADO, sem vazar que existe). Aba global apaga para
 * todas — é o desenho do acervo compartilhado.
 */
function acaoDelete_(aba, payload, req, papeis, particular) {
  var sessao = exigirPapel_(req, papeis);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var id = texto_(payload.id || '', 80).trim();
  if (!id) falha_('VALIDACAO', 'id é obrigatório.');
  if (!apagarPorId_(aba, id, particular ? sessao.paroquia : null)) {
    falha_('NAO_ENCONTRADO', 'Registro não encontrado: ' + id);
  }
  return { ok: true, id: id };
}

function acaoSaveLeituras_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var leituras = payload.leituras || {};
  if (typeof leituras !== 'object' || Array.isArray(leituras)) falha_('VALIDACAO', 'leituras deve ser um objeto.');
  var objetos = TIPOS_LEITURA.map(function (tipo) {
    var l = leituras[tipo] || {};
    return {
      Tipo: tipo,
      Referencia: texto_(l.referencia || '', 300),
      Titulo: texto_(l.titulo || '', 300),
      Refrao: texto_(l.refrao || '', 2000),
      Texto: texto_(l.texto || '', 60000),
      Revisado: bool_(l.revisado, false) ? 'SIM' : 'NAO',
      Atualizado_Em: agoraISO_()
    };
  });
  substituirLinhas_(ABA.leituras, objetos, sessao.paroquia); // cria Leituras_Semana se não existir
  gravarConfigChaves_({
    celebracaoNome: texto_(payload.celebracao || '', 300),
    corLiturgica: texto_(payload.corLiturgica || '', 60),
    dataDomingo: texto_(payload.dataDomingo || '', 30),
    leiturasAtualizadoEm: agoraISO_()
  }, null, sessao.paroquia);
  return { ok: true, leiturasSemana: lerLeituras_(lerConfig_(sessao.paroquia), sessao.paroquia) };
}

function acaoSaveConfig_(payload, req) {
  var sessao = exigirPapel_(req, ['admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var pares = {};
  Object.keys(payload).forEach(function (k) {
    if (k === 'paroquia') return; // já conferido contra a sessão
    if (CONFIG_PERMITIDAS.indexOf(k) < 0) falha_('VALIDACAO', 'Chave de config não permitida: ' + k);
    var v = payload[k];
    if (['tamanhoFontePx', 'visibilidadeFundoPct', 'paddingV', 'paddingH'].indexOf(k) >= 0) {
      v = Number(v);
      if (!isFinite(v) || v < 0 || v > 1000) falha_('VALIDACAO', k + ' deve ser número entre 0 e 1000.');
      v = String(v);
    } else if (k === 'corRefrao' || k === 'corTexto') {
      v = texto_(v, 20);
      if (!/^#[0-9a-fA-F]{6}$/.test(v)) falha_('VALIDACAO', k + ' deve ser cor hex #RRGGBB.');
    } else if (k === 'mostrarRelogio' || k === 'mostrarGuias') {
      v = bool_(v, false) ? 'SIM' : 'NAO';
    } else {
      v = texto_(v, 2000);
    }
    pares[k] = v;
  });
  if (!Object.keys(pares).length) falha_('VALIDACAO', 'Nenhuma chave para gravar.');
  gravarConfigChaves_(pares, null, sessao.paroquia);
  // Nome/logo também vivem no registro da paróquia (fonte da identidade
  // no getData): manter os dois em sincronia, só na própria paróquia.
  if (pares.nomeParoquia !== undefined || pares.logoParoquiaUrl !== undefined) {
    var atual = registroParoquia_(sessao.paroquia) || {};
    gravarRegistroParoquia_(sessao.paroquia, {
      nome: pares.nomeParoquia !== undefined ? pares.nomeParoquia : (atual.nome || ''),
      logoUrl: pares.logoParoquiaUrl !== undefined ? pares.logoParoquiaUrl : (atual.logoUrl || ''),
      corPrimaria: atual.corPrimaria || '', corDestaque: atual.corDestaque || '',
      rodape: atual.rodape || ''
    });
  }
  return { ok: true };
}

/**
 * Identidade da PRÓPRIA paróquia (nome, logo, cores, rodapé): só o admin
 * dela. Slug e ativo não mudam por aqui — slug é ID estável e desativar
 * paróquia é decisão do dono do sistema (aba Paroquias, Ativo=NAO).
 */
function acaoSaveParoquia_(payload, req) {
  var sessao = exigirPapel_(req, ['admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var atual = registroParoquia_(sessao.paroquia) || {};
  var identidade = identidadeDoPayload_(payload, atual);
  if (!identidade.nome) falha_('VALIDACAO', 'nome da paróquia não pode ficar vazio.');
  gravarRegistroParoquia_(sessao.paroquia, identidade);
  gravarConfigChaves_({
    nomeParoquia: identidade.nome, logoParoquiaUrl: identidade.logoUrl
  }, null, sessao.paroquia);
  return { ok: true, paroquia: {
    slug: sessao.paroquia, nome: identidade.nome, logoUrl: identidade.logoUrl,
    corPrimaria: identidade.corPrimaria, corDestaque: identidade.corDestaque,
    cores: { primaria: identidade.corPrimaria, destaque: identidade.corDestaque },
    rodape: identidade.rodape
  } };
}

function acaoSaveEstrutura_(payload, req) {
  var sessao = exigirPapel_(req, ['admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  if (!Array.isArray(payload.itens) || !payload.itens.length) falha_('VALIDACAO', 'itens deve ser uma lista não vazia.');
  if (payload.itens.length > 100) falha_('VALIDACAO', 'Máximo de 100 momentos.');
  var vistos = {};
  var objetos = payload.itens.map(function (item, i) {
    if (!item || typeof item !== 'object') falha_('VALIDACAO', 'Item inválido.');
    var id = texto_(item.id || '', 80).trim();
    if (!id) falha_('VALIDACAO', 'Todo momento precisa de id.');
    if (vistos[id]) falha_('VALIDACAO', 'id duplicado: ' + id);
    vistos[id] = true;
    var tipo = texto_(item.tipo || '', 30);
    if (TIPOS_ESTRUTURA.indexOf(tipo) < 0) falha_('VALIDACAO', 'tipo inválido em ' + id + ': ' + tipo);
    return {
      ID: id, Grupo: texto_(item.grupo || '', 120), Nome: texto_(item.nome || '', 200),
      Tipo: tipo, Ordem: Number(item.ordem) || (i + 1),
      Ativo_Padrao: bool_(item.ativoPadrao, true) ? 'SIM' : 'NAO',
      Atualizado_Em: agoraISO_()
    };
  });
  substituirLinhas_(ABA.estrutura, objetos, sessao.paroquia);
  return { ok: true, total: objetos.length };
}

/* ============================ capa (Drive) ============================ */

function acaoSaveCapa_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var slug = sessao.paroquia; // capa é particular: mora na config da paróquia
  var bruto = texto_(payload.imagemBase64 || '', PAYLOAD_MAX_CHARS);
  if (!bruto) falha_('VALIDACAO', 'imagemBase64 é obrigatório.');
  var mime = texto_(payload.mimeType || '', 60).toLowerCase();
  var b64 = bruto;
  var m = bruto.match(/^data:(image\/(?:jpeg|png));base64,(.+)$/);
  if (m) { mime = m[1]; b64 = m[2]; }
  else if (bruto.indexOf('data:') === 0) falha_('VALIDACAO', 'Formato não aceito. Envie JPEG ou PNG.');
  if (mime !== 'image/jpeg' && mime !== 'image/png') {
    falha_('VALIDACAO', 'Formato não aceito. Envie JPEG ou PNG (mimeType ou dataUrl).');
  }
  b64 = b64.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(b64)) falha_('VALIDACAO', 'Base64 inválido.');
  var tamanhoAprox = Math.floor(b64.length * 3 / 4);
  if (tamanhoAprox > CAPA_MAX_BYTES) falha_('VALIDACAO', 'Imagem acima de 3 MB. Reduza antes de enviar.');
  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (e) { falha_('VALIDACAO', 'Base64 inválido.'); }
  if (bytes.length > CAPA_MAX_BYTES) falha_('VALIDACAO', 'Imagem acima de 3 MB. Reduza antes de enviar.');
  // Confere a assinatura do arquivo (não confia só no mime declarado).
  var b0 = bytes[0] < 0 ? bytes[0] + 256 : bytes[0];
  var b1 = bytes[1] < 0 ? bytes[1] + 256 : bytes[1];
  var ehJpeg = b0 === 0xFF && b1 === 0xD8;
  var ehPng = b0 === 0x89 && b1 === 0x50;
  if ((mime === 'image/jpeg' && !ehJpeg) || (mime === 'image/png' && !ehPng)) {
    falha_('VALIDACAO', 'O arquivo não é um ' + (mime === 'image/jpeg' ? 'JPEG' : 'PNG') + ' válido.');
  }

  // DriveApp (serviço básico) exige o escopo auth/drive no manifesto:
  // com drive.file, getFoldersByName/createFolder lançam exceção de
  // permissão e o saveCapa morria em ERRO_INTERNO (bug real 2027-01-01).
  // A pasta é localizada pelo ID guardado (CAPAS_FOLDER_ID) para nunca
  // duplicar; sem ID válido, procura pelo nome e só então cria.
  var arquivo;
  try {
    var pasta = null;
    var pastaId = props_().getProperty('CAPAS_FOLDER_ID');
    if (pastaId) {
      try { pasta = DriveApp.getFolderById(pastaId); } catch (ePasta) { pasta = null; }
      if (pasta && pasta.isTrashed()) pasta = null;
    }
    if (!pasta) {
      var pastas = DriveApp.getFoldersByName(PASTA_CAPAS);
      pasta = pastas.hasNext() ? pastas.next() : DriveApp.createFolder(PASTA_CAPAS);
      props_().setProperty('CAPAS_FOLDER_ID', pasta.getId());
    }
    var ext = mime === 'image/png' ? 'png' : 'jpg';
    var nome = 'capa-' + slug + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + ext;
    arquivo = pasta.createFile(Utilities.newBlob(bytes, mime, nome));
  } catch (eDrive) {
    falha_('CAPA_DRIVE', 'Não foi possível gravar a capa no Drive. ' +
      'Confira a autorização do Drive na implantação da Vigiai API e salve de novo.');
  }
  // Nunca deixar público: nenhum setSharing é chamado; o arquivo nasce
  // privado na conta que implanta e só sai daqui como dataUrl autenticado.

  // Migração: a capa que está saindo (salva antes do histórico existir)
  // entra no histórico antes de ser substituída, para não sumir da memória.
  var configAnterior = lerConfig_(slug);
  var fileAnterior = texto_(configAnterior.capaFileId || '');
  if (fileAnterior && fileAnterior !== arquivo.getId() &&
      !listarCapas_(slug, configAnterior).some(function (c) {
        return c.fileId === fileAnterior && c.id.indexOf('capa-atual-') !== 0;
      })) {
    registrarCapaHistorico_(slug, {
      fileId: fileAnterior,
      referencia: texto_(configAnterior.capaReferencia || ''),
      titulo: texto_(configAnterior.capaTitulo || ''),
      celebracao: '',
      salvoEm: texto_(configAnterior.capaAtualizadoEm || '') || agoraISO_(),
      mime: texto_(configAnterior.capaMime || 'image/jpeg'),
      tamanho: Number(configAnterior.capaTamanho || 0)
    });
  }
  var titulo = texto_(payload.titulo || '', 300);
  var referencia = texto_(payload.referencia || '', 300);
  var celebracao = texto_(payload.celebracao || '', 300);
  var salvoEm = agoraISO_();
  gravarConfigChaves_({
    capaFileId: arquivo.getId(),
    capaMime: mime,
    capaTamanho: String(bytes.length),
    capaTitulo: titulo,
    capaReferencia: referencia,
    capaAtualizadoEm: salvoEm
  }, null, slug);
  // Memória por Evangelho: registra no histórico e NUNCA manda a capa
  // anterior para a lixeira — é ela que será sugerida quando o mesmo
  // Evangelho voltar (ex.: Epifania do ano seguinte).
  registrarCapaHistorico_(slug, {
    fileId: arquivo.getId(), referencia: referencia, titulo: titulo,
    celebracao: celebracao, salvoEm: salvoEm, mime: mime,
    tamanho: bytes.length
  });
  var config = lerConfig_(slug);
  return { ok: true, capa: montarCapa_(config), capas: listarCapas_(slug, config) };
}

/**
 * Referência do Evangelho normalizada para casar a mesma passagem em
 * grafias diferentes: 'Mt 2,1-12', 'Mt 2, 1-12', 'Evangelho segundo
 * Mateus · Mt 2, 1-12', 'Mateus 2.1-12' e 'MT 2:1–12' viram 'mt 2,1-12'.
 * Sem padrão de livro/capítulo/versículo, devolve o texto limpo (sem
 * acento/caixa/pontuação) — ainda casa grafias iguais.
 */
function normalizarReferencia_(ref) {
  var s = texto_(ref || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  var livros = { mateus: 'mt', marcos: 'mc', lucas: 'lc', joao: 'jo',
                 mt: 'mt', mc: 'mc', lc: 'lc', jo: 'jo' };
  var m = s.match(/\b(mateus|marcos|lucas|joao|mt|mc|lc|jo)\b[^0-9]{0,24}?(\d{1,3})\s*[.,:;]\s*(\d{1,3})\s*(?:[-\u2013\u2014a]\s*(\d{1,3}))?/);
  if (m) {
    return livros[m[1]] + ' ' + Number(m[2]) + ',' + Number(m[3]) +
      (m[4] ? '-' + Number(m[4]) : '');
  }
  return s.replace(/evangelho|segundo|\bsao\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function registrarCapaHistorico_(slug, dados) {
  upsertPorId_(ABA.capas, {
    ID: novoId_('CAPA'),
    File_Id: dados.fileId,
    Referencia: dados.referencia || '',
    Referencia_Norm: normalizarReferencia_(dados.referencia || ''),
    Titulo: dados.titulo || '',
    Celebracao: dados.celebracao || '',
    Salvo_Em: dados.salvoEm || agoraISO_(),
    Mime: dados.mime || 'image/jpeg',
    Tamanho: String(dados.tamanho || '')
  }, slug);
}

/**
 * Histórico de capas da paróquia (metadados, sem base64), mais nova
 * primeiro. Migração suave: capa salva antes do histórico (só nas chaves
 * capa* da config, ex.: a da Epifania Mt 2,1-12) entra sintetizada na
 * leitura, sem escrever nada — continua válida e já pode ser sugerida.
 */
function listarCapas_(slug, configBruta) {
  var atualId = texto_(configBruta.capaFileId || '');
  var capas = lerAba_(ABA.capas, false).linhas
    .filter(function (l) { return paroquiaDaLinha_(l) === slug && texto_(l.File_Id || ''); })
    .map(function (l) {
      return {
        id: String(l.ID), fileId: texto_(l.File_Id),
        referencia: texto_(l.Referencia),
        referenciaNorm: texto_(l.Referencia_Norm) || normalizarReferencia_(l.Referencia),
        titulo: texto_(l.Titulo), celebracao: texto_(l.Celebracao),
        salvoEm: texto_(l.Salvo_Em), mime: texto_(l.Mime),
        tamanho: Number(l.Tamanho || 0),
        atual: texto_(l.File_Id) === atualId
      };
    });
  if (atualId && !capas.some(function (c) { return c.fileId === atualId; })) {
    capas.push({
      id: 'capa-atual-' + atualId, fileId: atualId,
      referencia: texto_(configBruta.capaReferencia || ''),
      referenciaNorm: normalizarReferencia_(configBruta.capaReferencia || ''),
      titulo: texto_(configBruta.capaTitulo || ''), celebracao: '',
      salvoEm: texto_(configBruta.capaAtualizadoEm || ''),
      mime: texto_(configBruta.capaMime || 'image/jpeg'),
      tamanho: Number(configBruta.capaTamanho || 0), atual: true
    });
  }
  capas.sort(function (a, b) { return String(b.salvoEm).localeCompare(String(a.salvoEm)); });
  return capas;
}

function acharCapaHistorico_(slug, configBruta, payload) {
  var id = texto_(payload.id || '', 120);
  var fileId = texto_(payload.fileId || '', 200);
  var capas = listarCapas_(slug, configBruta);
  for (var i = 0; i < capas.length; i++) {
    if ((id && capas[i].id === id) || (fileId && capas[i].fileId === fileId)) return capas[i];
  }
  return null;
}

/** Reaplica uma capa do histórico como capa da semana, sem gerar imagem. */
function acaoUsarCapa_(payload, req) {
  var sessao = exigirPapel_(req, ['secretaria', 'admin']);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var slug = sessao.paroquia;
  var config = lerConfig_(slug);
  var capa = acharCapaHistorico_(slug, config, payload);
  if (!capa) falha_('NAO_ENCONTRADO', 'Capa não encontrada no histórico desta paróquia.');
  try {
    var arquivo = DriveApp.getFileById(capa.fileId);
    if (arquivo.isTrashed()) throw new Error('na lixeira');
  } catch (eDrive) {
    falha_('CAPA_DRIVE', 'O arquivo desta capa não está mais no Drive. Crie uma capa nova.');
  }
  gravarConfigChaves_({
    capaFileId: capa.fileId,
    capaMime: capa.mime || 'image/jpeg',
    capaTamanho: String(capa.tamanho || ''),
    capaTitulo: capa.titulo,
    capaReferencia: capa.referencia,
    capaAtualizadoEm: agoraISO_()
  }, null, slug);
  var novaConfig = lerConfig_(slug);
  return { ok: true, capa: montarCapa_(novaConfig), capas: listarCapas_(slug, novaConfig) };
}

/** Imagem de uma capa do histórico (prévia da sugestão/galeria). */
function acaoCapaImagem_(payload, req) {
  var sessao = exigirLeitura_(req);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var capa = acharCapaHistorico_(sessao.paroquia, lerConfig_(sessao.paroquia), payload);
  if (!capa) falha_('NAO_ENCONTRADO', 'Capa não encontrada no histórico desta paróquia.');
  var url = 'https://drive.google.com/file/d/' + capa.fileId + '/view';
  var dataUrl = '';
  if (capa.tamanho > 0 && capa.tamanho <= CAPA_DATAURL_MAX_BYTES) {
    try {
      var blob = DriveApp.getFileById(capa.fileId).getBlob();
      dataUrl = 'data:' + (capa.mime || blob.getContentType() || 'image/jpeg') +
        ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) { dataUrl = ''; }
  }
  return { ok: true, id: capa.id, fileId: capa.fileId, url: url, dataUrl: dataUrl };
}

/* ============================ controle entre aparelhos ============================ */
// Estado, fila de comandos e seq são POR PARÓQUIA (chaves com o slug):
// o controle de uma paróquia nunca comanda o telão de outra. Nota: aqui
// não se confere Ativo na planilha a cada polling (custo); paróquia
// desativada perde login/getData/gravação na hora e o controle quando o
// token/deviceKey dela for revogado ou expirar.

function proximoSeq_(chave, slug) {
  // chave: 'SEQ_ESTADO' | 'SEQ_COMANDO'. A paróquia padrão herda o seq
  // legado (sem slug) para o controle não ver o número andar para trás.
  var chaveSlug = chave + '_' + chaveSlug_(slug);
  var atual = props_().getProperty(chaveSlug);
  if (atual === null && slug === SLUG_PADRAO) atual = props_().getProperty(chave);
  var proximo = Number(atual || 0) + 1;
  props_().setProperty(chaveSlug, String(proximo));
  return proximo;
}

function acaoPublicarEstado_(payload, req) {
  var sessao = exigirOperador_(req, false);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  if (!payload.estado || typeof payload.estado !== 'object' || Array.isArray(payload.estado)) {
    falha_('VALIDACAO', 'estado deve ser um objeto.');
  }
  var serializado = JSON.stringify(payload.estado);
  if (serializado.length > 100000) falha_('VALIDACAO', 'estado grande demais (máx. 100 KB).');
  var registro = { estado: payload.estado, seq: proximoSeq_('SEQ_ESTADO', sessao.paroquia), atualizadoEm: agoraISO_() };
  cache_().put('vigiai_estado_' + sessao.paroquia, JSON.stringify(registro), ESTADO_TTL_SEG);
  return { ok: true, seq: registro.seq };
}

function acaoObterEstado_(payload, req) {
  var sessao = exigirOperador_(req, true);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var bruto = cache_().get('vigiai_estado_' + sessao.paroquia);
  if (!bruto) return { ok: true, estado: null, seq: 0, atualizadoEm: '' };
  var registro = parseJSON_(bruto, null);
  if (!registro) return { ok: true, estado: null, seq: 0, atualizadoEm: '' };
  return { ok: true, estado: registro.estado, seq: registro.seq, atualizadoEm: registro.atualizadoEm };
}

function acaoEnviarComando_(payload, req) {
  var sessao = sessaoDoToken_(req.token) || sessaoAberta_(req, 'controle');
  if (!sessao) falha_('NAO_AUTENTICADO', 'Faça login para continuar.');
  if (sessao.papel !== 'controle') {
    falha_('SEM_PERMISSAO', 'Só o controle envia comandos.');
  }
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var comando = payload.comando || {};
  var tipo = texto_(comando.tipo || '', 30);
  if (TIPOS_COMANDO.indexOf(tipo) < 0) {
    falha_('VALIDACAO', 'comando.tipo deve ser proximo, anterior, capa, telaPreta ou pular.');
  }
  var registro = {
    seq: proximoSeq_('SEQ_COMANDO', sessao.paroquia), tipo: tipo,
    momentoId: texto_(comando.momentoId || '', 80),
    slide: (comando.slide === undefined || comando.slide === null) ? null : Number(comando.slide),
    criadoEm: agoraISO_()
  };
  if (registro.slide !== null && (!isFinite(registro.slide) || registro.slide < 0)) {
    falha_('VALIDACAO', 'comando.slide deve ser número >= 0.');
  }
  var chaveFila = 'vigiai_comandos_' + sessao.paroquia;
  var fila = parseJSON_(cache_().get(chaveFila), []);
  if (!Array.isArray(fila)) fila = [];
  fila.push(registro);
  if (fila.length > 100) fila = fila.slice(fila.length - 100);
  cache_().put(chaveFila, JSON.stringify(fila), COMANDOS_TTL_SEG);
  return { ok: true, seq: registro.seq };
}

function acaoLerComandos_(payload, req) {
  var sessao = exigirOperador_(req, false);
  conferirParoquiaPayload_(payload, sessao.paroquia);
  var chaveFila = 'vigiai_comandos_' + sessao.paroquia;
  var fila = parseJSON_(cache_().get(chaveFila), []);
  cache_().remove(chaveFila); // consome a fila da própria paróquia
  return { ok: true, comandos: Array.isArray(fila) ? fila : [] };
}

/**
 * Manutenção (rodar no editor quando quiser): apaga tokens expirados das
 * Script Properties. Tokens expirados já são recusados no uso; isto é só
 * faxina para as properties não acumularem.
 */
function limparTokensExpirados() {
  var p = props_();
  var todas = p.getProperties();
  var removidos = 0;
  Object.keys(todas).forEach(function (k) {
    if (k.indexOf('TOK_') !== 0) return;
    var dados = parseJSON_(todas[k], null);
    if (!dados || Date.now() > Number(dados.expiraEm || 0)) {
      p.deleteProperty(k);
      removidos++;
    }
  });
  Logger.log('Tokens expirados removidos: ' + removidos);
  return removidos;
}
