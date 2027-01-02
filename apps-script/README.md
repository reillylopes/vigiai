# Vigiai API — backend novo (Apps Script)

Backend seguro do Vigiai definitivo, **multi-paróquia**: um BD único para
todas as paróquias (o acervo de músicas/orações é compartilhado), com
missas, configurações, logo, capa e leituras separados por paróquia
(slug estável, ex.: `cordemaria`). Projeto **standalone** chamado
**"Vigiai API"**, apontando para a planilha `BD_VIGIAI` pelo ID guardado
em Script Property.
O sistema atual não está em uso: não há compatibilidade com o front/API antigos,
e a implantação antiga será desativada na troca (sem rollback operacional —
o backup do BD é a rede de segurança dos dados).

Arquivos: `Codigo.gs` (tudo), `appsscript.json` (manifesto), `testes/teste-local.js`
(testes com mocks, sem tocar em nada real). Contrato para o front:
`../contrato-api-v2.md`.

## Implantação passo a passo

1. **Criar o projeto**: script.google.com → Novo projeto → renomear para **Vigiai API**.
2. **Colar os arquivos**: em Configurações do projeto, marque
   "Mostrar arquivo de manifesto appsscript.json no editor". Cole o conteúdo de
   `Codigo.gs` no arquivo de código e o de `appsscript.json` no manifesto
   (webapp `USER_DEPLOYING` + `ANYONE_ANONYMOUS`, fuso America/Sao_Paulo,
   escopos só Sheets + Drive). A URL pública é por desenho — quem protege
   é o PIN validado no servidor, não o acesso da implantação.
3. **Script Properties** (Configurações do projeto → Propriedades do script):
   - `BD_ID` = id da planilha. **Primeiro teste: use o backup**
     `BD_VIGIAI_BACKUP_2027-01-01` (pegue o ID no Drive; não fica no repo).
     Produção é `1kxPYsm2-Cb9gGpt-g9Jd-lrHxAcDNbPUsfFPXLpN9Ec`.
     Se `BD_ID` faltar, o código usa a produção como fallback documentado —
     confira `setupStatus` (`bdIdDefinido: true`) antes de testar gravando.
   - `SETUP_HASH` = hash do código de instalação. Gere no editor executando
     `gerarHashSetup('um-codigo-longo-que-so-voce-sabe')` e copie o valor do log.
     O código em si não fica gravado em lugar nenhum. O servidor apaga o
     `SETUP_HASH` assim que o código é usado: para cadastrar cada paróquia
     nova, você gera e define um código **novo** (ver "Duplicar para outra
     paróquia").
4. **Implantar**: Implantar → Nova implantação → App da Web → executar como
   **Eu**, acesso **Qualquer pessoa**. Na primeira vez o Google pede autorização
   (Sheets + Drive) — é a conta que implanta que lê/grava o BD e guarda as capas.
   Guarde a URL `/exec`: é o `API_BASE` do front novo.
5. **Conferir**: abrir `<URL>/exec?action=ping` → `{"ok":true,"app":"vigiai-api",...}`;
   `<URL>/exec?action=setupStatus` → `configurado:false`, `bdIdDefinido:true`
   (aceita `&paroquia=<slug>` para consultar uma paróquia específica).
6. **Setup da primeira paróquia** (`cordemaria`, uma única vez, pela tela
   do front novo ou por POST): action `setup` com `codigoInstalacao` + PINs da
   Secretaria, Admin e Operador (6–12 dígitos, todos diferentes) e,
   opcionalmente, `nome`, `logoUrl`, `corPrimaria`, `corDestaque`, `rodape`.
   A resposta traz a **deviceKey do Operador uma única vez** — instale-a no
   aparelho do telão/PC da igreja e não a perca: no servidor fica só o hash.
   O `SETUP_HASH` é apagado pelo próprio setup. O setup também cria a aba
   `Paroquias` no BD com a linha da primeira paróquia.
7. **Testar no backup**: login dos 3 papéis + controle, `getData`, salvar uma
   música/recado/leituras, enviar uma capa, comando do controle → operador.
8. **Virar para produção**: trocar a Script Property `BD_ID` para o id de
   produção. **Não precisa refazer setup** — PINs e deviceKey moram no projeto
   do script, não na planilha. (A capa testada no backup não vem junto: a
   Secretaria envia a capa da semana já em produção.)
9. **Desativar a implantação antiga**: no projeto antigo do Apps Script,
   Implantar → Gerenciar implantações → arquivar a implantação web. A URL antiga
   para de responder e o acesso aberto sem PIN morre com ela.

## Decisões de desenho

- **Multi-paróquia num BD só** (v2.1): duplicar para outra paróquia não
  duplica planilha nem projeto — cadastra-se a paróquia e ela nasce com
  estrutura de missa e config visual copiadas, playlists dos horários dela
  e PINs/deviceKey próprios. **Globais** (uma cópia, leitura para qualquer
  paróquia autenticada): `Musicas`, `Oracoes_Banco`, `Oracoes_Fixas`,
  `Oracoes_Eucaristicas` e `Modelos_Missa` (template somente leitura — não
  há action de gravar modelo; se um dia houver, ela nasce escopada).
  **Particulares** (coluna `Paroquia_Id` ao fim da aba, criada pelo código
  na primeira gravação; leitura/escrita filtradas pela paróquia da sessão):
  `Config_Padrao` (incl. capa e celebração, que moram em chaves internas),
  `Estrutura_Missa`, `Playlists`, `Recados`, `Oracoes_Semana`,
  `Leituras_Semana`. IDs particulares são escopados por paróquia. Em
  `Musicas`/`Oracoes_Banco`, `Paroquia_Id` é só a **origem** do cadastro:
  secretaria/admin de qualquer paróquia **ativa** grava no acervo, e apagar
  apaga para todas (combinar isso com as paróquias!). A aba `Paroquias`
  (`ID|Slug|Nome|Logo_Url|Cor_Primaria|Cor_Destaque|Rodape|Ativo|Atualizado_Em`)
  é criada pelo código se não existir (setup, cadastro ou primeira gravação
  autenticada após a atualização); leitura nunca escreve na planilha.
  **Migração**: linha antiga sem `Paroquia_Id` é da paróquia padrão; PINs,
  deviceKey e tokens antigos sem slug valem só para ela — atualizar o
  código não quebra a paróquia que já está no ar.
- **Cadastro de paróquia nova só com código de instalação novo**: o dono
  redefine `SETUP_HASH` para cada paróquia e o código é de uso único
  (apagado ao usar, com bloqueio após 5 tentativas). De propósito não pede
  token de outra paróquia: admin de uma paróquia não tem poder sobre outra;
  quem controla as Script Properties é o dono do sistema.
- **Leituras da semana moram em aba nova `Leituras_Semana`** (criada pelo código
  na primeira gravação; 1 linha por tipo: primeira/salmo/segunda/aclamacao/
  evangelho, com referência, título, refrão, texto e revisado). Celebração, cor
  litúrgica e data do domingo ficam em chaves novas de `Config_Padrao`
  (`celebracaoNome`, `corLiturgica`, `dataDomingo`). Por quê não
  `Modelos_Missa.Leituras_JSON`: a aba nova não toca em nenhuma aba existente,
  o texto integral de 5 leituras não vira um JSON gigante numa célula do modelo,
  e `revisado` por leitura (aguardando revisão da Secretaria) é coluna de verdade,
  filtrável na planilha. O modelo segue só com o que já tinha.
- **Capa no Drive, nunca pública**: pasta `Vigiai Capas` (criada se não existir;
  o ID fica em `CAPAS_FOLDER_ID` nas Script Properties para nunca duplicar).
  O escopo precisa ser `auth/drive`: o serviço básico `DriveApp` não funciona
  com `drive.file` (`getFoldersByName`/`createFolder` lançam exceção de
  permissão — foi o bug do "Erro interno" ao salvar capa em 2027-01-01).
  Ao trocar o escopo no manifesto, o Google pede **reautorização** na próxima
  implantação/execução pelo dono.
  Nenhum `setSharing` é chamado. O front recebe a capa como `dataUrl` no
  `getData` autenticado quando o arquivo tem até ~800 KB; acima disso recebe só
  a `url` do Drive (que, por ser privada, não abre sem login — por isso o front
  deve comprimir a capa para ≤ 800 KB antes de enviar; o limite de upload é 3 MB).
  **Memória de capa por Evangelho**: cada capa salva fica na pasta e ganha
  uma linha na aba `Capas_Historico` (referência do Evangelho normalizada —
  `Mt 2,1-12` casa com `Evangelho segundo Mateus · Mt 2, 1-12` —, título,
  celebração, data e `File_Id`). A capa anterior **nunca** vai para a
  lixeira: quando o mesmo Evangelho voltar (ex.: Epifania do ano seguinte),
  a Secretaria sugere reusar a capa guardada (`usarCapa` reaplica sem gerar
  imagem; `capaImagem` devolve a prévia). Capa salva antes do histórico
  entra sintetizada na leitura a partir das chaves `capa*` da config
  (migração suave, sem escrita). `getData` traz o histórico só com
  metadados em `capas`, sem base64.
- **Token de 12h em Script Properties** (chave = hash do token), não no
  CacheService: o cache do Apps Script limita a expiração a 6h. O token
  carrega **slug + papel** — é ele que amarra a sessão à paróquia; payload
  declarando outra paróquia é recusado (`SEM_PERMISSAO`). Estado e fila de
  comandos do controle ficam no CacheService (6h/1h), **por paróquia**
  (chaves com slug; `seq` idem, herdando o legado na paróquia padrão).
  `limparTokensExpirados()` no editor faz a faxina opcional.
- **PINs só como hash SHA-256 com salt, por paróquia e papel**, em Script
  Properties: `PIN_<SLUG>_SECRETARIA_HASH/SALT`, `PIN_<SLUG>_ADMIN_*`,
  `PIN_<SLUG>_OPERADOR_*` (slug em maiúsculas, hífen vira `_`:
  `PIN_CORDEMARIA_ADMIN_HASH`; o papel `controle` usa o PIN do
  operador daquela paróquia). deviceKey idem: `DEVICE_<SLUG>_HASH/SALT`,
  formato `<slug>.<uuid>.<uuid>`. Comparação em tempo constante.
  5 erros → bloqueio de 15 min **por paróquia+papel**.
- **Schema limpo por cabeçalho** (BD realinhado em 2027-01-01): leitura e
  escrita sempre pelo nome da coluna. Ficou só uma defesa barata de leitura
  para os deslocamentos antigos (Playlists F/G, Recados, Oracoes_Fixas) —
  se uma linha antiga reaparecer, ela é lida certa e a próxima gravação a
  deixa alinhada. Músicas da missa têm fonte única: `estruturaConfig` da
  playlist (`Musicas_Ids_JSON` é gravado como `[]`).
- **`searchOnline`/`getLyrics` são stub honesto** (`{ok:false, code:'INDISPONIVEL'}`):
  a fonte da API antiga é desconhecida e scraping inventado não entra.
  Música nova se cadastra manualmente no acervo.

## Duplicar para outra paróquia

Não se duplica planilha, projeto nem implantação: o BD e a URL `/exec` são
os mesmos, e o acervo de músicas/orações já nasce compartilhado. O que se
cadastra é a paróquia, com identidade, missas e acessos próprios.

**Passo a passo** (quem faz é o dono do sistema — você):

1. **Combine o slug** com a paróquia: curto, minúsculas e hífens
   (ex.: `sao-jose`). O slug é o ID estável dela para sempre — **não muda
   depois** (o nome pode). É ele que vai na URL/config do front dela
   (`?paroquia=sao-jose`).
2. **Gere um código de instalação novo** só para esta paróquia: no editor,
   `gerarHashSetup('um-codigo-longo-e-novo')` e defina o valor do log em
   Script Properties > `SETUP_HASH`. Nunca reutilize o código de outra
   paróquia nem deixe `SETUP_HASH` definida "para depois": quem tiver o
   código cadastra uma paróquia.
3. **Cadastre** com a action `cadastrarParoquia` (POST, sem token):
   ```json
   { "action": "cadastrarParoquia", "payload": {
       "codigoInstalacao": "<o código novo>",
       "slug": "sao-jose", "nome": "Paróquia São José",
       "logoUrl": "https://.../logo.png",
       "corPrimaria": "#14532D", "corDestaque": "#FACC15",
       "rodape": "Paróquia São José — Londrina",
       "pinSecretaria": "<6-12 dígitos>", "pinAdmin": "<outro>",
       "pinOperador": "<outro>",
       "horarios": [ { "nome": "Sábado — 19h00" },
                     { "nome": "Domingo — 10h00" } ] } }
   ```
   Isso cria: linha em `Paroquias`, PINs e deviceKey próprios, estrutura de
   missa copiada da primeira paróquia, config visual padrão (fonte/cores do
   telão/margens — **sem** capa, celebração nem leituras, que são da semana
   de cada uma) e uma playlist por horário (estrutura ativa, músicas por
   escolher). O `SETUP_HASH` é apagado pelo servidor ao concluir.
4. **Entregue os acessos só àquela paróquia**, por canal seguro: os três
   PINs (Secretaria/Admin/Operador dela) e a `deviceKey` da resposta
   (aparece **uma vez**; instale no aparelho do telão/PC dela).
5. **Aponte o front dela** para o mesmo `API_BASE` com o slug dela
   (`?paroquia=sao-jose` ou config da instalação) e confira:
   `setupStatus&paroquia=sao-jose` → `configurado:true`; login da Secretaria
   dela; `getData` mostrando nome/logo/cores dela, horários dela e o acervo
   de músicas completo. A Secretaria dela escolhe as músicas de cada missa,
   sobe a capa e as leituras da semana — nada disso mexe nas outras.
6. **Ajustes de identidade** depois: o Admin dela usa `saveParoquia`
   (nome/logo/cores/rodapé) e `saveConfig`/`saveEstruturaMissa` — tudo só
   na paróquia dela.

**O que nunca compartilhar entre paróquias:**

- PINs e deviceKey: cada paróquia tem os seus; o da Secretaria de uma não
  entra na outra, e é assim que tem que continuar. Não reutilize os mesmos
  PINs "para facilitar" — vazou um, vazou só uma paróquia.
- O código de instalação e o acesso ao projeto do script / Script
  Properties / planilha `BD_VIGIAI`: isso é do dono do sistema. Paróquia
  nenhuma precisa (nem deve) ter acesso direto ao BD — ela usa o front.
- A logo/identidade de uma na outra: cada uma cadastra a sua
  (`logoUrl` hospedada, URL pública da imagem).

**E o acervo global, atenção:** música/oracão do banco cadastrada por uma
paróquia aparece para todas, e **apagar apaga para todas**. Combine com as
Secretarias: corrigir título/letra é bem-vindo; apagar só o que é erro de
cadastro. A origem de cada cadastro fica registrada (`origemParoquiaId`).

## Modo aberto (demonstração sem PIN) — temporário

Decisão do dono em 2027-01-01: apresentar o projeto ao vivo sem PIN e
bloquear depois. É uma chave liga/desliga, sem desmontar a segurança:

- **Ligar**: Configurações do projeto → Propriedades do script →
  `MODO_ABERTO` = `1`. O `setupStatus` passa a devolver `aberto:true` e o
  front entra direto (Secretaria pelo site, Operador/Controle pelos
  atalhos), com aviso "Modo demonstração sem PIN" na tela.
- **O que abre**: leitura (`getData`), gravações da Secretaria (músicas,
  orações da semana, recados, playlists, leituras, capa) e o controle
  entre aparelhos — sem token/deviceKey, na paróquia do endereço.
- **O que continua fechado mesmo aberto**: `setup` e
  `cadastrarParoquia` (código de instalação), ações só de admin
  (`saveConfig`, `saveParoquia`, `saveEstruturaMissa`) e apagar do
  acervo global (`deleteMusica`, `deleteOracaoBanco`).
- **RISCO**: quem tiver o link lê e edita o conteúdo da paróquia.
  Não divulgue o endereço enquanto estiver aberto.
- **Bloquear depois**: apagar a propriedade `MODO_ABERTO` (ou pôr `0`).
  O PIN volta a ser obrigatório na hora, sem novo deploy — aí é só rodar
  o setup e criar os PINs (passo 6 da implantação).

## Operação

- **Trocar PINs / gerar nova deviceKey de uma paróquia** (perdeu o aparelho,
  vazou um PIN): não há action para isso de propósito. Quem tem acesso ao
  projeto do script apaga as properties `PIN_<SLUG>_*_HASH`/`_SALT` (e
  `DEVICE_<SLUG>_*`) **daquela paróquia** — na primeira paróquia, apague
  também as legadas sem slug (`PIN_SECRETARIA_*`, `PIN_ADMIN_*`,
  `PIN_OPERADOR_*`, `DEVICE_OPERADOR_*`), senão ela continua "configurada"
  pelos PINs antigos. Depois define um novo `SETUP_HASH`
  (passo 3) e roda `setup` (primeira paróquia) ou `cadastrarParoquia` com o
  mesmo slug (as demais) de novo — PINs novos e deviceKey nova, sem duplicar
  estrutura/config/playlists já semeadas; a antiga para de valer na hora.
  As outras paróquias não são afetadas.
- **Desativar uma paróquia**: na aba `Paroquias`, `Ativo` = `NAO`. Login,
  `getData` e gravações (inclusive no acervo global) param na hora
  (`PAROQUIA_INATIVA`); o controle dela para quando o token expirar ou a
  deviceKey for revogada (apagar `DEVICE_<SLUG>_*`). Reativar = `SIM`.
  Não apague a linha da paróquia padrão (o código a recria); apagar a linha
  de outra paróquia também derruba o login dela, mas os PINs continuam nas
  properties — apague os dois se for definitivo.
- **Revogar sessões**: apagar as properties `TOK_*` derruba todos os logins
  de todas as paróquias.
- **Erros** voltam sempre como `{ok:false, code, message}` sem stack.
  Códigos em `../contrato-api-v2.md`.
- **Testes locais**: `node testes/teste-local.js` (mocks de
  SpreadsheetApp/PropertiesService/CacheService/LockService/DriveApp/Utilities;
  141 verificações, incluindo multi-paróquia: PIN da A não grava/lê na B,
  `getData` filtrado, cadastro de paróquia nova, acervo global nas duas,
  controle separado, legado da paróquia padrão). Rode antes de colar uma
  versão nova no editor.
- **Atualizar o código depois de implantado**: colar o novo `Codigo.gs` e
  Implantar → Gerenciar implantações → editar → Nova versão (a URL `/exec`
  não muda; os atalhos do front sobrevivem).
