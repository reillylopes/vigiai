# Vigiai — front definitivo

## Entrada pelo site = Secretaria; Operador/Controle instalados

Decisão do Reilly (2027-01-01): o site público é a porta da
**Secretaria** de cada paróquia — abre, identifica a paróquia, digita
o PIN da Secretaria e cai direto no menu dela. **Operador, Controle e
Admin não aparecem no site** (sem links nem menus): Operador e
Controle são atalhos **instaláveis** no notebook/tablet da igreja
(`operador.html` / `controle.html`, PWA "Vigiai Operador" / "Vigiai
Controle", tela cheia standalone, ícone da logo Vigiai), com o acesso
salvo no aparelho para abrir já dentro, sem PIN a cada missa. O
Telão abre como janela do Operador. O Admin segue em `admin.html`,
acesso separado com PIN próprio, fora do site público.

Identificação da paróquia, nesta ordem: `?paroquia=<slug>` na URL →
subdomínio `<slug>.vigiai.com.br` → padrão do deploy
(`cordemaria`). Na tela de entrada da Secretaria dá para trocar
a identificação da paróquia antes de entrar.

### Hospedagem gratuita hoje e o domínio amanhã

- **Hoje, sem domínio:** GitHub Pages no repositório atual
  (`reillylopes.github.io/vigiai/`) — gratuito, HTTPS, já é onde o
  sistema mora. Alternativa equivalente: **Cloudflare Pages**
  (gratuito, deploy do mesmo repo; o arquivo `_redirects` já vai
  junto para o slug por caminho funcionar lá).
- **Amanhã, `www.vigiai.com.br`:** registrar o domínio e apontar
  para a hospedagem escolhida — no GitHub Pages, domínio
  personalizado nas configurações do Pages + CNAME `www` no DNS; no
  Cloudflare Pages, adicionar o domínio personalizado no painel.
  **Nenhuma mudança de código**: o slug já é lido de
  `vigiai.com.br/<slug>` (via `_redirects` no Cloudflare; no GitHub
  Pages, usar `?paroquia=<slug>`) ou de
  `<slug>.vigiai.com.br` (subdomínio curinga apontando para a mesma
  hospedagem). A Coração de Maria, primeira a testar, acessa pelo
  site, digita o PIN e abre a Secretaria dela.

### Endereço do Operador de cada igreja

Cada paróquia tem o **seu endereço de Operador**, e o atalho no
computador que projeta já nasce com ele — o operador não digita
senha nem escolhe paróquia: abre e vê só a operação daquela igreja
(nome, logo e missas dela). Não há seletor nem troca de paróquia na
tela do Operador.

Endereços prontos para copiar, trocando `<slug>` pela identificação
da paróquia (ex.: `cordemaria`):

    Hoje (GitHub Pages):
    https://reillylopes.github.io/vigiai/operador.html?paroquia=<slug>

    Amanhã (domínio próprio, mesmo código):
    https://www.vigiai.com.br/<slug>/operador
    https://<slug>.vigiai.com.br/operador.html

**O endereço sozinho não é a segurança** — slug é adivinhável. Quem
amarra o computador à paróquia é a **chave instalada** (deviceKey,
ou sessão do PIN com "manter instalado"), validada no servidor a
cada sincronização. Consequências práticas:

- **Atalho copiado para outro computador não entra**: sem a chave
  instalada naquele aparelho, a tela pede PIN ou chave uma vez.
  Copiar o atalho copia só o endereço, nunca o acesso.
- **Endereço de outra paróquia neste computador é bloqueado**: se o
  aparelho está instalado para a paróquia A e alguém abre o
  endereço do Operador da paróquia B, o sistema não mostra operação
  de ninguém — avisa que o aparelho está instalado para outra
  paróquia e oferece abrir o endereço certo ou desinstalar a outra
  e instalar esta (com PIN/chave). Colar chave de outra paróquia
  também é recusado na hora, com o nome das duas identificações.
- **Atalho do app instalado sem slug** (start_url do PWA) abre na
  paróquia da chave instalada, se houver uma só.

### Instalar Operador e Controle no aparelho (uma vez)

1. **Notebook do Operador:** abrir o **endereço do Operador daquela
   igreja** (acima) no Chrome/Edge, menu ⋮ → "Instalar Vigiai
   Operador" (ou "Salvar e compartilhar → Criar atalho" marcando
   "Abrir como janela"). Fixar na barra de tarefas. Na primeira
   abertura, entrar com o PIN do Operador com **"Manter instalado
   neste aparelho"** marcado — ou colar a **chave do aparelho
   (deviceKey)** mostrada uma única vez no fim da
   instalação/setup. Depois disso abre já dentro, sem senha,
   inclusive offline com o banco salvo. Para cortar: botão
   **"Desinstalar acesso"** no rodapé do Painel Operador apaga
   chave e sessão.
2. **Tablet/celular do Controle:** abrir
   `controle.html?paroquia=<slug>` daquela igreja, "Adicionar
   à tela inicial"/"Instalar app", entrar uma vez com o PIN do
   Controle mantendo "Manter instalado" marcado. O botão **Sair**
   apaga a sessão salva.
3. A Secretaria **não** guarda sessão: no site, fechar a aba encerra
   o acesso. É de propósito — computador compartilhado não fica
   logado.

Limite conhecido do backend atual: o token de login vale 12h e a
`deviceKey` é única por paróquia (nasce no setup). O Operador com a
chave instalada não pede PIN nunca; o Controle instalado abre já
dentro enquanto o token valer — passado esse prazo, pede o PIN uma
vez e renova. Para o Controle nunca pedir PIN, o backend precisa
emitir chave por aparelho no login (`instalarAparelho`, já enviado
pelo front) e aceitar essa chave no `enviarComando` — o front já
guarda a chave se a API a devolver.

## Implantação (único passo de configuração)

A `API_URL` no bloco de configuração do `index.html` já aponta para a
URL `/exec` do Apps Script **Vigiai API** implantado (contrato v2).
Se a implantação for refeita e a URL mudar, troque só essa linha.
Não há nenhuma senha/PIN neste front.

Na primeira abertura com a API no ar, se `setupStatus` disser que não
está configurado, aparece a tela de instalação: código de instalação +
criação dos PINs (Secretaria, Admin, Operador/Controle). O aparelho que
faz o setup fica instalado como Painel Operador (`deviceKey` no
`localStorage`). Secretaria/Admin/Controle entram com PIN; a sessão
fica no `sessionStorage` (só na aba).

## Duplicar para outra paróquia

O sistema foi feito para ser duplicado: **mesmo código, outra
paróquia**. O banco de músicas é único e compartilhado; as regras das
missas (playlists/horários) e as configurações particulares (nome,
logo, cores, rodapé, PINs) são separadas por paróquia no servidor.

No front, a paróquia é parametrizada no bloco de configuração do
deploy, no topo do script do `index.html`, junto da `API_URL`:

    var PAROQUIA_SLUG_PADRAO = "cordemaria";

Para outra paróquia, troque esse slug no deploy dela — ou abra o mesmo
endereço com `?paroquia=slug-da-paroquia` (os atalhos
`operador.html` etc. repassam o parâmetro). O slug vai como
`paroquiaId` em **toda** chamada à API, inclusive `setup` e `login`:
cada paróquia tem sua instalação e seus PINs. Cache offline,
`deviceKey` do Operador e sessão são guardados separados por slug
neste aparelho.

Nome, logo, cores e rodapé vêm do `getData` da paróquia
(`paroquia: {nome, logoUrl, cores: {primaria, destaque}, rodape}` ou
`config.nomeParoquia`/`config.logoParoquiaUrl`). Nada da primeira
paróquia fica fixo no código além do padrão inicial acima
(`cordemaria`); sem dados da nova paróquia, a tela mostra só
"Paróquia" até sincronizar.

## Como funciona

- **Dados reais** via `getData`; sem dado fictício. BD vazio = estado
  vazio honesto (capa + avisos de pendência), nunca conteúdo inventado.
- **Cache offline** no `localStorage` (banco + data da sincronização),
  sem guardar a capa em base64 gigante. Sincroniza ao abrir, quando a
  internet volta e pelo botão **Sincronizar**. Erro de sincronização
  nunca apaga o cache. Edição aberta na Secretaria não é apagada por
  sincronização automática.
- **Secretaria grava de verdade**: músicas por missa nas playlists
  (`savePlaylist`, inclusive copiar para as outras missas), acervo
  (`saveMusica`/`deleteMusica`), leituras/salmo com revisão
  (`saveLeiturasSemana`), orações da semana e do banco, recados e capa
  (upload ou IA Pollinations → `saveCapa` em JPEG reduzido). A busca de
  liturgia por data preenche aguardando revisão; só grava ao confirmar
  e salvar. Estrutura e configurações do telão são gravadas pelo
  **Admin** (`saveEstruturaMissa`/`saveConfig`).
- **Operador**: roteiro da estrutura real + base única + músicas do
  horário. Tela Preta é cortina manual de preto puro (só desliga no
  botão). "Próximo" avança de momento e nunca volta ao início.
  Publica o estado (`publicarEstado`), lê comandos do Controle
  (`lerComandos`, ~2s) e fala com o Telão da mesma máquina por
  `BroadcastChannel`. "Abrir Telão" abre `telao.html` em janela
  própria; clique no Telão alterna tela cheia.
- **Controle**: login com PIN, comandos pela fila da API
  (`enviarComando`) e confirmação pelo estado publicado
  (`obterEstado`, ~2s), com playlist para pular de momento.
- **Busca de música** do Operador é no banco local offline;
  `searchOnline`/`getLyrics` são opcionais e, se a API responder
  `ok:false`, a tela avisa com honestidade.

## Premissas do contrato assumidas no front

- Toda chamada leva `paroquiaId` (no envelope e no payload). O
  servidor usa o slug para separar missas/configurações/PINs por
  paróquia, mantendo o acervo de músicas único.
- `getData` devolve `{paroquia?, config, estruturaMissa, musicas, oracoesBanco,
  oracoesSemana, playlists, recados, capa{titulo,referencia,dataUrl?,
  url?}, leiturasSemana, celebracao, syncedAt}` (aceita também
  embrulhado em `dados`). Playlists trazem
  `estruturaConfig[estId]={ativo,musicaId}`; orações da semana ligam
  por `itemEstruturaId`; leituras são itens com
  `id` em `primeira|salmo|segunda|aclamacao|evangelho` (ou objeto por
  essas chaves), com `referencia/titulo/refrao/texto/revisado/origem`.
- Momentos de leitura são reconhecidos pelo nome na estrutura (o BD
  guarda 1ª/Salmo/2ª/Evangelho como `oracao` e Aclamação como
  `musica`); ao gravar a estrutura, o tipo original volta como veio.
  Momento `preto` projeta preto puro naquele momento.
- Payloads de gravação seguem o formato já usado pelo sistema:
  `savePlaylist` recebe a playlist inteira com `estruturaConfig`
  atualizado; `saveOracoesSemana`/`saveLeiturasSemana`/
  `saveEstruturaMissa` recebem `{itens:[...]}` (leituras também em
  `leituras`, com `celebracao`); `saveCapa` recebe
  `{imagemBase64 (JPEG sem o prefixo data:), mimeType, titulo,
  referencia}`; comandos do Controle são
  `{comando:{id,tipo:proximo|anterior|capa|preta|pular,indice?,
  momento?}}` e `lerComandos` devolve `{comandos:[...]}` consumindo a
  fila; `obterEstado` devolve `{estado:{...}}`.
- Liga/desliga de momento vale para as 5 missas: Admin grava pela
  estrutura; Secretaria grava o mesmo `ativo` nas 5 playlists.
