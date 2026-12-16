// PokeDeck — o Pokehunt num app só.
// Cada conta do jogo é uma página do Pokehunt com sessão própria ("persist:ph-<id>") num WebContentsView.
// Só a conta aberta na tela é desenhada; as outras continuam ligadas e caçando sem aparecer.
// Dentro de cada conta roda game/game-preload.js: o tempo pro próximo nível e os recordes de XP/h
// (a extensão que fizemos, agora embutida) e a leitura que alimenta o Início do app.
// Com a tela dividida, todas as contas aparecem juntas, cada uma na sua célula.
// Aqui também ficam o diário (diario.json), o vigia (sem XP, página travada) e a economia (fundo sem som/animação, limite de MB).
const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Tray, Menu, Notification, nativeImage, dialog, clipboard, ClipboardItem, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

// Jogo rodando mesmo com a janela minimizada ou escondida na bandeja.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling');

if (process.env.POKEDECK_DATA) app.setPath('userData', process.env.POKEDECK_DATA);
// Segunda cópia do app: sai na hora, antes de ler ou gravar qualquer arquivo (a primeira só vem para a frente).
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const GAME = process.env.POKEDECK_GAME || 'https://pokehunt.com.br/game';
const GAME_HOST = new URL(GAME).hostname.replace(/^www\./, '');
const MAX_ACCOUNTS = 4;
const ICON = path.join(__dirname, 'build', 'icon.png');
const OVERLAY_CSS = fs.readFileSync(path.join(__dirname, 'game', 'overlay.css'), 'utf8');
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const isGame = (url) => { const h = hostOf(url); return h === GAME_HOST || h.endsWith(`.${GAME_HOST}`); };

// O jogo e as páginas de login que ele pode usar abrem dentro da conta; o resto vai pro navegador.
const TRUSTED = ['challenges.cloudflare.com', 'accounts.google.com', 'accounts.youtube.com', 'discord.com', 'twitch.tv', 'id.twitch.tv', 'facebook.com', 'appleid.apple.com'];
const GOOGLE = /(^|\.)google\.(com?\.)?[a-z]{2,3}$|(^|\.)(gstatic\.com|googleusercontent\.com)$/;
function trusted(url) {
  if (url === 'about:blank') return true;
  try {
    const { protocol, hostname } = new URL(url);
    if (isGame(url)) return protocol === 'https:' || protocol === 'http:';
    return protocol === 'https:' && (GOOGLE.test(hostname) || TRUSTED.some((d) => hostname === d || hostname.endsWith(`.${d}`)));
  } catch { return false; }
}
// O login do Google recusa navegadores "Electron"; o resto do mundo prefere ver um Chrome comum.
const ORIGINAL_UA = app.userAgentFallback;
const CHROME_UA = ORIGINAL_UA.replace(/ (Electron|pokedeck|PokeDeck)\/\S+/g, '');

// ---------- Dados ----------
const dataFile = (n) => path.join(app.getPath('userData'), n);
// O BOM do começo (de arquivo salvo pelo Bloco de Notas ou pelo PowerShell) não pode zerar os ajustes.
function readJson(n, def) { try { return { ...def, ...JSON.parse(fs.readFileSync(dataFile(n), 'utf8').replace(/^﻿/, '')) }; } catch { return { ...def }; } }
// Grava num .tmp e troca pelo arquivo (não corrompe se o PC desligar no meio). Se falhar, anota em erros.log.
const errosSalvar = new Map();
function writeJson(n, obj) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const txt = JSON.stringify(obj, null, 2);
    const tmp = dataFile(n) + '.tmp';
    fs.writeFileSync(tmp, txt);
    fs.renameSync(tmp, dataFile(n));
    errosSalvar.delete(n);
  } catch (e) {
    const msg = String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ');
    if (errosSalvar.get(n) !== msg) {
      errosSalvar.set(n, msg);
      try { fs.appendFileSync(dataFile('erros.log'), `${new Date().toISOString()} não consegui salvar ${n}: ${msg}\n`); } catch {}
    }
  }
}

const DEFAULT_CONFIG = {
  accounts: [{ id: 'a1', name: 'Conta 1', muted: true, zoom: 1 }],
  selected: 'a1',
  bandeja: true,          // fechar a janela esconde na bandeja (o jogo continua)
  iniciarComPC: false,
  avisos: { nivel: true, shiny: true, caiu: true, semXp: true, travou: true },
  principal: null,        // id da conta principal (★): fica em primeiro e abre selecionada
  grade: false,           // tela dividida entre todas as contas
  zoomGrade: 0.67,        // zoom das contas na tela dividida
  gradeModo: 'igual',     // tela dividida: 'igual' (grade) ou 'destaque' (uma grande e as outras no canto)
  vigia: { semXpMin: 10, reabrirTravada: true, reconectar: true }, // semXpMin 0 = desligado
  economia: { fundoSemSom: true, fundoSemAnimacao: true, limiteMb: 0, ecoFundo: false, tamanho: 'medio', otimizarMb: 1200, otimizarHoras: 3 }, // otimizar: 🧹 limpar a memória da conta (limite em MB e a cada X horas; 0 = desligado); limiteMb: antigo, não é mais usado // tamanho: dos painéis da 🔋 (pequeno/medio/grande) // ecoFundo: Economia de energia nas contas que não estão na tela // limiteMb 0 = desligado
  janela: null,
};
let config;
// Recordes são de cada conta: "<id da conta>|<local>" -> { local, xph, rotulo, minutos, pokemon, nivel, shiny, img, quando, contaId, conta }
let recordes = {};
function saveConfig() { writeJson('pokedeck.json', config); }
function saveRecordes() { writeJson('recordes.json', { recordes }); }
const chaveLocal = (nome) => String(nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').slice(0, 80);
const localDaChave = (k) => (k.includes('|') ? k.slice(k.indexOf('|') + 1) : k);
// Só os recordes de uma conta, pela chave do local (o que a página do jogo usa).
function recordesDa(id) {
  const out = {};
  for (const [k, r] of Object.entries(recordes)) if (r.contaId === id) out[localDaChave(k)] = r;
  return out;
}
function avisarRecordes() {
  for (const [id, v] of views) if (!v.webContents.isDestroyed()) v.webContents.send('deck:recordes', recordesDa(id));
  send('deck:recordes', recordes);
}
// Dono de um recorde vindo de arquivo antigo ou importado: a conta com esse id, senão com esse nome, senão a aberta.
function donoDe(r) {
  const porId = r.contaId && account(r.contaId);
  if (porId) return porId;
  return config.accounts.find((a) => r.conta && a.name === r.conta) || account(config.selected) || config.accounts[0];
}
// Junta um recorde na conta certa; devolve true se entrou (novo ou maior que o de lá).
function juntarRecorde(v, chaveDoLocal) {
  if (!v || typeof v !== 'object' || !v.local || !(Number(v.xph) > 0)) return false;
  const a = donoDe(v);
  if (!a) return false;
  const k = `${a.id}|${chaveLocal(chaveDoLocal || v.local)}`;
  if (recordes[k] && recordes[k].xph >= v.xph) return false;
  recordes[k] = { ...v, xph: Math.round(v.xph), contaId: a.id, conta: a.name };
  return true;
}
function renomearRecordes(a) {
  let mudou = false;
  for (const r of Object.values(recordes)) if (r.contaId === a.id && r.conta !== a.name) { r.conta = a.name; mudou = true; }
  if (mudou) { saveRecordes(); avisarRecordes(); }
}
// 0.1.0 guardava um recorde por local para todas as contas: cada um vai para a conta que o fez.
function migrarRecordes() {
  const velhos = Object.entries(recordes).filter(([k]) => !k.includes('|'));
  if (!velhos.length) return;
  for (const [k] of velhos) delete recordes[k];
  for (const [k, r] of velhos) juntarRecorde(r && { ...r, contaId: undefined }, localDaChave(k));
  saveRecordes();
}

// ---------- Diário: horas logadas, XP, níveis e locais por dia, de cada conta ----------
// diario.json: { dias: { "2026-12-15": { "<id>": { conta, ms, xp, niveis, locais: { "<local>": ms } } } } }
let diario = { dias: {} }, diarioSujo = false;
const DIAS_GUARDADOS = 90;
const diaDe = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function saveDiario() {
  if (!diarioSujo) return;
  const dias = Object.keys(diario.dias).sort();
  for (const d of dias.slice(0, Math.max(0, dias.length - DIAS_GUARDADOS))) delete diario.dias[d];
  writeJson('diario.json', diario);
  diarioSujo = false;
}
// Além dos dias, o diário guarda "totais" que só sobem (desde sempre, por conta). O Bom dia é a diferença
// entre os totais de agora e a "marca" tirada na última vez que você estava olhando o app.
const entradaDoDia = (a, t = Date.now()) => ((diario.dias[diaDe(t)] ||= {})[a.id] ||= { conta: a.name, ms: 0, xp: 0, niveis: 0, locais: {} });
const totalDa = (a) => ((diario.totais ||= {})[a.id] ||= { ms: 0, xp: 0, niveis: 0, shinys: 0, shinysVistos: 0, reconexoes: 0, reaberturas: 0, locais: {} });
// Shinys de uma conta hoje e na semana (segunda a domingo), para os cartões do Início.
// "Vistos" nunca fica menor que "pegos": um shiny pego também foi visto, mesmo que a linha do chat tenha passado.
function shinysDaConta(id) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const seg = new Date(hoje); seg.setDate(seg.getDate() - ((seg.getDay() + 6) % 7));
  const r = { hojeVistos: 0, hojePegos: 0, semanaVistos: 0, semanaPegos: 0 };
  for (let d = new Date(seg); d <= hoje; d.setDate(d.getDate() + 1)) {
    const e = (diario.dias[diaDe(d)] || {})[id];
    if (!e) continue;
    const pegos = e.shinys || 0, vistos = Math.max(e.shinysVistos || 0, pegos);
    r.semanaVistos += vistos; r.semanaPegos += pegos;
    if (diaDe(d) === diaDe(hoje)) { r.hojeVistos = vistos; r.hojePegos = pegos; }
  }
  return r;
}
function somarDiario(a, campo, n = 1, t = Date.now()) {
  if (!a) return;
  const e = entradaDoDia(a, t), tot = totalDa(a);
  e.conta = a.name;
  e[campo] = (e[campo] || 0) + n;
  tot[campo] = (tot[campo] || 0) + n;
  diarioSujo = true;
}
function registrarDiario(a, antes, l) {
  if (!antes || !antes.logado || !l.logado) return;
  const dt = Math.min(30000, l.em - antes.em);
  if (!(dt > 0)) return;
  somarDiario(a, 'ms', dt, l.em);
  if (l.local) {
    const e = entradaDoDia(a, l.em), tot = totalDa(a);
    e.locais[l.local] = (e.locais[l.local] || 0) + dt;
    tot.locais[l.local] = (tot.locais[l.local] || 0) + dt;
  }
  if (antes.nivel && l.nivel && Number(l.nivel) > Number(antes.nivel)) somarDiario(a, 'niveis', Number(l.nivel) - Number(antes.nivel), l.em);
  else if (Number.isFinite(antes.xpFaltam) && Number.isFinite(l.xpFaltam) && antes.xpFaltam > l.xpFaltam) somarDiario(a, 'xp', antes.xpFaltam - l.xpFaltam, l.em);
}

// ---------- Bom dia: o que cada conta fez enquanto você estava fora ----------
const LONGE_MS = 3 * 60 * 60 * 1000;   // 3 h sem olhar o app = "estava fora"
let bomDiaAberto = false;
const copiaTotais = () => JSON.parse(JSON.stringify(diario.totais || {}));
function marcarVista() { diario.marca = { em: Date.now(), totais: copiaTotais() }; diarioSujo = true; }
function montarBomDia() {
  const m = diario.marca || { em: Date.now(), totais: {} };
  const contas = config.accounts.map((a) => {
    const agora = totalDa(a), antes = m.totais[a.id] || {};
    const d = (k) => Math.max(0, (agora[k] || 0) - (antes[k] || 0));
    const locais = Object.entries(agora.locais || {}).map(([l, ms]) => [l, ms - ((antes.locais || {})[l] || 0)]).filter(([, ms]) => ms > 60000).sort((x, y) => y[1] - x[1]).slice(0, 3);
    const l = leituras.get(a.id) || {};
    return { id: a.id, nome: a.name, ms: d('ms'), xp: d('xp'), niveis: d('niveis'), shinys: d('shinys'), shinysVistos: Math.max(d('shinysVistos'), d('shinys')), reconexoes: d('reconexoes'), reaberturas: d('reaberturas'), locais, nivel: l.nivel || null, logado: !!l.logado };
  });
  return { de: m.em, ate: Date.now(), contas };
}
// Você "está olhando" quando a janela está aberta na tela e o PC teve mouse ou teclado nos últimos 2 min.
// (Só o foco não basta: o app pode ficar a noite toda em primeiro plano com ninguém na frente.)
function estaOlhando() {
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return false;
  try { return powerMonitor.getSystemIdleTime() < 120; } catch { return win.isFocused(); }
}
// Chamado quando a janela aparece, quando o PC volta da suspensão ou do bloqueio, e a cada 30 s.
function verBomDia() {
  if (bomDiaAberto || !estaOlhando()) return;
  if (!diario.marca) { marcarVista(); return; }
  if (Date.now() - diario.marca.em < LONGE_MS) { marcarVista(); return; }
  const r = montarBomDia();
  if (!r.contas.some((c) => c.ms >= 10 * 60000)) { marcarVista(); return; } // nada que valha um resumo
  diario.bomDia = r; diarioSujo = true; bomDiaAberto = true;
  send('deck:bomdia', r);
}

// ---------- Janela ----------
let win = null, tray = null, quitting = false;
const views = new Map();     // id -> WebContentsView
const leituras = new Map();  // id -> última leitura da conta
const logadoDesde = new Map(); // id -> desde quando a conta está logada sem parar
const memoria = new Map();   // id -> MB que a página da conta está usando
let gameVisible = false, gameRect = null, gameCells = null;

function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }
const account = (id) => config.accounts.find((a) => a.id === id);
function snapshot() {
  return {
    accounts: config.accounts.map((a) => ({ ...a, leitura: leituras.get(a.id) || null, logadoDesde: logadoDesde.get(a.id) || null, memMb: memoria.get(a.id) || null, shinys: shinysDaConta(a.id), carregando: recarregando.has(a.id), limpando: limpandoAgora === a.id ? 'agora' : filaLimpar.some((f) => f.id === a.id) ? 'fila' : null })),
    selected: config.selected, max: MAX_ACCOUNTS, principal: config.principal,
    bandeja: config.bandeja, iniciarComPC: config.iniciarComPC, avisos: config.avisos,
    grade: config.grade, zoomGrade: config.zoomGrade, gradeModo: config.gradeModo, destaque: destaqueId(), vigia: config.vigia, economia: config.economia, sniper: sniper ? sniper.snapshot() : null,
    versao: app.getVersion(),
  };
}
const pushState = () => send('deck:state', snapshot());

function createWindow() {
  const j = config.janela || {};
  win = new BrowserWindow({
    width: j.w || 1440, height: j.h || 900, x: j.x, y: j.y, minWidth: 980, minHeight: 620,
    backgroundColor: '#090a10', title: 'PokeDeck', icon: fs.existsSync(ICON) ? ICON : undefined, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (j.max) win.maximize(); if (!process.argv.includes('--escondido')) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let t = null;
  const guardar = () => { clearTimeout(t); t = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getNormalBounds(); config.janela = { x: b.x, y: b.y, w: b.width, h: b.height, max: win.isMaximized() }; saveConfig();
  }, 600); };
  win.on('resize', guardar); win.on('move', guardar);
  win.on('close', (e) => {
    if (quitting || !config.bandeja) return;
    e.preventDefault(); win.hide();
    if (!config.avisouBandeja) { config.avisouBandeja = true; saveConfig(); notify('O PokeDeck continua na bandeja', 'Suas contas seguem caçando. Para sair de vez, use o ícone na bandeja.'); }
  });
  for (const a of config.accounts) openAccount(a);
}

// ⟳ Recarregar: a conta volta pra página do jogo (o login fica salvo). Enquanto carrega, o cabeçalho mostra
// "Recarregando...". A 🔋 e o resto da economia voltam sozinhos quando a página termina de carregar (did-finish-load).
const recarregando = new Map(); // id -> quando começou
function recarregar(id) {
  const v = views.get(id);
  if (!v || v.webContents.isDestroyed()) return;
  const t = Date.now(); recarregando.set(id, t); pushState();
  v.webContents.loadURL(GAME).catch(() => {});
  setTimeout(() => { if (recarregando.get(id) === t && recarregando.delete(id)) pushState(); }, 60000); // se a página nunca terminar
}
function limparTodas() { for (const a of config.accounts) pedirLimpeza(a.id, 'você pediu', true); }
function recarregarTodas() { for (const a of config.accounts) recarregar(a.id); }
function createTray() {
  const img = fs.existsSync(ICON) ? nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('PokeDeck');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Abrir o PokeDeck', click: showWin },
    { label: '⟳ Recarregar todas as contas', click: recarregarTodas },
    { label: '🧹 Limpar a memória de todas', click: () => limparTodas() },
    ...(sniper && sniper.algumLigado ? [{ label: '⏹ Desligar todos os Snipers', click: () => { sniper.desligarTodos(); tray.setContextMenu(menu()); } }] : []),
    { type: 'separator' },
    ...config.accounts.map((a) => { const l = leituras.get(a.id); return { label: `${a.name}: ${l && l.eta ? '⏱ ' + l.eta : l && l.logado ? 'caçando' : 'sem leitura'}`, enabled: false }; }),
    { type: 'separator' },
    { label: 'Sair', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', showWin);
  setInterval(() => { try { tray.setContextMenu(menu()); } catch {} }, 30000);
}
function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: fs.existsSync(ICON) ? ICON : undefined, silent: false });
  n.on('click', showWin);
  n.show();
}

// ---------- Contas (páginas do jogo) ----------
const partitionOf = (id) => `persist:ph-${id}`;
const prepared = new WeakSet();
function prepareSession(ses) {
  if (prepared.has(ses)) return;
  prepared.add(ses);
  ses.setUserAgent(CHROME_UA);
  ses.webRequest.onBeforeSendHeaders((d, cb) => {
    const h = d.requestHeaders;
    if (GOOGLE.test(hostOf(d.url))) h['User-Agent'] = ORIGINAL_UA;
    cb({ requestHeaders: h });
  });
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(['notifications', 'clipboard-sanitized-write', 'fullscreen'].includes(perm)));
  manterLogin(ses);
}

// O login do jogo vem em cookie "de sessão" (sem data para vencer), e o Chromium apaga esse tipo ao fechar o app:
// a conta abria deslogada. Cada cookie de sessão do jogo é regravado com validade de 30 dias, para ficar no disco.
const DIAS_LOGIN = 30;
function manterLogin(ses) {
  const regravar = (c) => {
    if (!c.session || !isGame(`https://${String(c.domain || '').replace(/^\./, '')}/`)) return;
    const host = String(c.domain).replace(/^\./, '');
    ses.cookies.set({
      url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`,
      name: c.name, value: c.value, path: c.path,
      ...(c.hostOnly ? {} : { domain: c.domain }),
      secure: c.secure, httpOnly: c.httpOnly,
      ...(c.sameSite && c.sameSite !== 'unspecified' ? { sameSite: c.sameSite } : {}),
      expirationDate: Math.floor(Date.now() / 1000) + DIAS_LOGIN * 86400,
    }).catch(() => {});
  };
  ses.cookies.on('changed', (_e, c, _cause, removed) => { if (!removed) regravar(c); });
  ses.cookies.get({}).then((lista) => lista.forEach(regravar)).catch(() => {});
}

function openAccount(a) {
  if (views.has(a.id)) return views.get(a.id);
  const ses = session.fromPartition(partitionOf(a.id));
  prepareSession(ses);
  const v = new WebContentsView({ webPreferences: { partition: partitionOf(a.id), preload: path.join(__dirname, 'game', 'game-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false } });
  v.setBackgroundColor('#090a10');
  views.set(a.id, v);
  const wc = v.webContents;
  wc.setAudioMuted(a.muted !== false);
  wc.setWindowOpenHandler(({ url }) => {
    // Pop-up de login (Google, Discord...) abre como janela da própria conta; o resto vai pro navegador.
    if (trusted(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, parent: win, webPreferences: { partition: partitionOf(a.id), contextIsolation: true, sandbox: true } } };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => { if (!trusted(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  wc.on('dom-ready', () => {
    if (isGame(wc.getURL())) wc.insertCSS(OVERLAY_CSS).catch(() => {});
    semAnimacao.delete(a.id); // a página nova não tem mais o CSS de antes
    aplicarFundo(a.id);
  });
  wc.on('did-start-loading', () => { carregouEm.set(a.id, Date.now()); ecoCss.delete(a.id); semAnimacao.delete(a.id); }); // página nova: o CSS inserido sumiu
  wc.on('did-finish-load', () => { aplicarFundo(a.id); });
  // o aviso fica pelo menos 4 s, pra dar tempo de ver (a página do jogo carrega rápido e depois entra sozinha)
  wc.on('did-stop-loading', () => { const t = recarregando.get(a.id); if (t) setTimeout(() => { if (recarregando.get(a.id) === t && recarregando.delete(a.id)) pushState(); }, Math.max(0, 4000 - (Date.now() - t))); });
  wc.on('render-process-gone', () => {
    const motivo = motivoQueda.get(a.id) || 'a página da conta fechou sozinha';
    motivoQueda.delete(a.id);
    setTimeout(() => { if (!wc.isDestroyed()) reabrir(a.id, motivo, true); }, 3000);
  });
  wc.on('unresponsive', () => {
    travadaDesde.set(a.id, Date.now());
    setTimeout(() => { if (travadaDesde.has(a.id) && !wc.isDestroyed() && config.vigia.reabrirTravada) reabrir(a.id, 'a página da conta travou', false, true); }, 30000);
  });
  wc.on('responsive', () => travadaDesde.delete(a.id));
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { e.preventDefault(); recarregar(a.id); }
  });
  wc.loadURL(GAME);
  layout();
  return v;
}

function closeAccount(id) {
  const v = views.get(id);
  if (!v) return;
  try { if (win && win.contentView.children.includes(v)) win.contentView.removeChildView(v); } catch {}
  try { v.webContents.close(); } catch {}
  views.delete(id);
  leituras.delete(id);
}

// Onde cada conta aparece: uma por vez (a selecionada) ou, com a tela dividida, cada uma na sua célula.
function boundsDe(id) {
  if (!gameVisible) return null;
  if (config.grade && gameCells) { const c = gameCells.find((x) => x.id === id); return c ? c.rect : null; }
  return id === config.selected && gameRect ? gameRect : null;
}
function layout() {
  if (!win || win.isDestroyed()) return;
  for (const [id, v] of views) {
    const rect = boundsDe(id);
    const attached = win.contentView.children.includes(v);
    if (rect) { if (!attached) win.contentView.addChildView(v); v.setBounds(rect); }
    else if (attached) win.contentView.removeChildView(v);
    aplicarFundo(id);
  }
}

// ---------- Economia: contas no fundo sem som e sem animações ----------
const NO_ANIM_CSS = '*, *::before, *::after { animation: none !important; transition: none !important; }';
const semAnimacao = new Map(); // id -> chave do CSS inserido

// ---------- Economia de energia (🔋) ----------
// Mostra só Equipe, Esta Sessão e a caçada (game/eco.css), some com o mapa e deixa o laço de desenho do jogo
// a 2 quadros por segundo. A caçada continua no servidor; ao desligar, o CSS sai e o desenho volta ao normal.
const ECO_CSS = fs.readFileSync(path.join(__dirname, 'game', 'eco.css'), 'utf8');
const ecoCss = new Map(); // id -> chave do CSS inserido (null enquanto insere)
// Tamanho máximo dos painéis da 🔋 na tela (1 = o tamanho do jogo com zoom 100%). Nos quadros pequenos eles
// ficam menores que isso (cabem no quadro); o limite só segura o quadro grande e a conta sozinha.
// 🎯 Sniper do Mercado (sniper.js): começa desligado; a aba Sniper liga.
const { criarSniper } = require('./sniper');
let sniper = null;
const ECO_MAX = { pequeno: 0.7, medio: 0.9, grande: 1.3 };
const ECO_JS = (on) => `(() => {
  if (!window.__phxEco) {
    const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
    const pend = new Map(); let seq = 0;
    const st = window.__phxEco = { on: false, raf, caf };
    window.requestAnimationFrame = function (cb) {
      if (!st.on) return raf(cb);
      const id = --seq;  // ids negativos: não se confundem com os do navegador
      pend.set(id, { t: setTimeout(() => { const p = pend.get(id); if (p) p.r = raf((ts) => { pend.delete(id); cb(ts); }); }, 500) });
      return id;
    };
    window.cancelAnimationFrame = function (id) {
      if (id < 0) { const p = pend.get(id); if (p) { clearTimeout(p.t); if (p.r) caf(p.r); pend.delete(id); } return; }
      return caf(id);
    };
  }
  window.__phxEco.on = ${on ? 'true' : 'false'};
  document.documentElement.dataset.phxEcoMax = '${ECO_MAX[config.economia.tamanho] || ECO_MAX.medio}';
  document.documentElement.classList.toggle('phx-eco', ${on ? 'true' : 'false'});
  if (!${on ? 'true' : 'false'}) for (const k of [...document.documentElement.style]) if (k.startsWith('--eco-')) document.documentElement.style.removeProperty(k);
  const nome = document.querySelector('.header-character-name');
  const linha = nome && (nome.closest('.pm-top > *, .header-character, .pm-trainer, header') || nome.parentElement);
  document.querySelectorAll('.phx-eco-treinador').forEach((el) => { if (el !== linha || !${on ? 'true' : 'false'}) el.classList.remove('phx-eco-treinador'); });
  if (${on ? 'true' : 'false'} && linha) linha.classList.add('phx-eco-treinador');
  return true;
})()`;
const querEco = (a, visivel) => !!a.eco || (!!config.economia.ecoFundo && !visivel);
function aplicarEco(id, quer) {
  const v = views.get(id);
  if (!v || v.webContents.isDestroyed()) return;
  const wc = v.webContents;
  if (!isGame(wc.getURL())) quer = false;
  const tem = ecoCss.has(id);
  if (quer && !tem) {
    ecoCss.set(id, null);
    wc.insertCSS(ECO_CSS).then((k) => { if (ecoCss.has(id)) ecoCss.set(id, k); else wc.removeInsertedCSS(k).catch(() => {}); }).catch(() => ecoCss.delete(id));
    wc.executeJavaScript(ECO_JS(true)).catch(() => {});
  } else if (!quer && tem) {
    const k = ecoCss.get(id);
    ecoCss.delete(id);
    if (k) wc.removeInsertedCSS(k).catch(() => {});
    wc.executeJavaScript(ECO_JS(false)).catch(() => {});
  } else if (quer) {
    wc.executeJavaScript(ECO_JS(true)).catch(() => {}); // a linha do treinador pode ter aparecido agora
  }
}
// Conta grande do modo destaque: a que você pôs lá agora, senão a principal (★), senão a selecionada.
let destaqueTemp = null;
const destaqueId = () => (account(destaqueTemp) && destaqueTemp) || (account(config.principal) && config.principal) || config.selected;
function aplicarFundo(id) {
  const a = account(id), v = views.get(id);
  if (!a || !v || v.webContents.isDestroyed()) return;
  const wc = v.webContents, visivel = !!boundsDe(id) && win && win.isVisible() && !win.isMinimized();
  wc.setAudioMuted(a.muted !== false || (config.economia.fundoSemSom && !visivel));
  // No modo destaque, a conta grande usa o zoom dela; as pequenas, o zoom da tela dividida.
  let zoom = config.grade && gameVisible && !(config.gradeModo === 'destaque' && id === destaqueId()) ? config.zoomGrade : a.zoom || 1;
  // Com a 🔋 num quadro estreito, o jogo trocaria pro layout compacto (abaixo de 900 px a Equipe vira uma tira e a
  // Esta Sessão some). Diminuímos o zoom pra página ter pelo menos 920 px de largura; os painéis são ampliados
  // de volta pelo encaixe da economia, então não ficam menores na tela.
  const b = boundsDe(id);
  if (querEco(a, visivel) && b && b.width > 0 && b.width / zoom < 920) zoom = Math.max(0.25, b.width / 920);
  if (Math.abs(wc.getZoomFactor() - zoom) > 0.001) wc.setZoomFactor(zoom);
  aplicarEco(id, querEco(a, visivel));
  const quer = config.economia.fundoSemAnimacao && !visivel && isGame(wc.getURL());
  if (quer && !semAnimacao.has(id)) {
    semAnimacao.set(id, null);
    wc.insertCSS(NO_ANIM_CSS).then((k) => { if (semAnimacao.has(id)) semAnimacao.set(id, k); else wc.removeInsertedCSS(k).catch(() => {}); }).catch(() => semAnimacao.delete(id));
  } else if (!quer && semAnimacao.has(id)) {
    const k = semAnimacao.get(id);
    semAnimacao.delete(id);
    if (k) wc.removeInsertedCSS(k).catch(() => {});
  }
}
const aplicarFundoTodas = () => { for (const id of views.keys()) aplicarFundo(id); };

// ---------- Vigia: página travada ou pesada demais é reaberta ----------
const carregouEm = new Map(), travadaDesde = new Map(), reabertaEm = new Map();
const motivoQueda = new Map();
function reabrir(id, motivo, forcar = false, matar = false) {
  const a = account(id), v = views.get(id);
  if (!a || !v || v.webContents.isDestroyed()) return;
  if (!forcar && Date.now() - (reabertaEm.get(id) || 0) < 5 * 60 * 1000) return; // no máximo uma vez a cada 5 min
  reabertaEm.set(id, Date.now());
  travadaDesde.delete(id);
  if (!matar) somarDiario(a, 'reaberturas'); // com "matar", conta quando a página voltar (render-process-gone)
  // Página travada não obedece a um loadURL: fecha o processo dela e o render-process-gone reabre.
  if (matar) { motivoQueda.set(id, motivo); try { v.webContents.forcefullyCrashRenderer(); return; } catch { motivoQueda.delete(id); } }
  v.webContents.loadURL(GAME);
  if (config.avisos.travou) notify(`${a.name} foi reaberta`, `O PokeDeck reabriu a conta porque ${motivo}.`);
}
function vigiarPaginas() {
  const agora = Date.now();
  for (const [id, v] of views) {
    if (v.webContents.isDestroyed() || v.webContents.isLoading()) continue;
    // A página do jogo manda uma leitura a cada 5 s; 2 min sem nada é página parada.
    const ultimo = Math.max((leituras.get(id) || {}).em || 0, carregouEm.get(id) || 0);
    if (config.vigia.reabrirTravada && ultimo && agora - ultimo > 2 * 60 * 1000) reabrir(id, 'a página parou de responder', false, true);
  }
}
function medirMemoria() {
  const porPid = new Map();
  for (const m of app.getAppMetrics()) porPid.set(m.pid, m.memory ? m.memory.workingSetSize : 0); // KB
  for (const [id, v] of views) {
    if (v.webContents.isDestroyed()) continue;
    const kb = porPid.get(v.webContents.getOSProcessId());
    if (!kb) continue;
    const mb = Math.round(kb / 1024);
    memoria.set(id, mb);
  }
  verOtimizar();
  pushState();
}

// ---------- 🧹 Limpar memória ----------
// A página do jogo vai acumulando memória com as horas (chega a 1 GB ou mais). O que devolve tudo é recarregar.
// Antes, limpamos o cache HTTP e o cache de código da sessão da conta. Cookies, localStorage e IndexedDB
// ficam: o login continua. A conta volta pro jogo sozinha (a reconexão clica em "Jogar grátis" e "Continuar")
// e a 🔋 volta quando a página termina de carregar. É uma conta por vez: a próxima só começa quando a anterior
// voltou logada (ou depois de 2 min). As automáticas ainda esperam 3 min entre uma e outra, e não mexem na
// conta que você está olhando agora (esperam até 30 min você parar).
const filaLimpar = []; // { id, motivo, manual, desde }
let limpandoAgora = null, ultimaLimpeza = 0;
const limpaEm = new Map(); // id -> quando foi limpa
function pedirLimpeza(id, motivo, manual = false) {
  if (!views.has(id) || limpandoAgora === id || filaLimpar.some((f) => f.id === id)) return;
  filaLimpar.push({ id, motivo, manual, desde: Date.now() });
  pushState();
  andarFila();
}
function contaEmFoco(id) {
  if (!win || !win.isVisible() || !win.isFocused() || !estaOlhando()) return false;
  return id === (config.grade ? destaqueId() : config.selected);
}
async function andarFila() {
  if (limpandoAgora || !filaLimpar.length) return;
  const agora = Date.now();
  const i = filaLimpar.findIndex((f) => f.manual || (agora - ultimaLimpeza > 3 * 60 * 1000 && (!contaEmFoco(f.id) || agora - f.desde > 30 * 60 * 1000)));
  if (i < 0) return; // tenta de novo no próximo minuto (verOtimizar)
  const f = filaLimpar.splice(i, 1)[0];
  const v = views.get(f.id);
  if (!v || v.webContents.isDestroyed()) return andarFila();
  limpandoAgora = f.id; ultimaLimpeza = agora; pushState();
  const ses = v.webContents.session;
  try { await ses.clearCache(); } catch {}
  try { await ses.clearCodeCaches({}); } catch {}
  recarregar(f.id);
  const ini = Date.now();
  const t = setInterval(() => {
    const l = leituras.get(f.id);
    if ((l && l.logado && l.em > ini + 5000) || Date.now() - ini > 120000 || !views.has(f.id)) {
      clearInterval(t);
      limpandoAgora = null; limpaEm.set(f.id, Date.now());
      pushState();
      setTimeout(andarFila, 2000);
    }
  }, 2000);
}
function verOtimizar() {
  const { otimizarMb: mb, otimizarHoras: h } = config.economia, agora = Date.now();
  for (const [id] of views) {
    const desde = Math.max(carregouEm.get(id) || 0, limpaEm.get(id) || 0);
    if (!desde || agora - desde < 15 * 60 * 1000) continue; // acabou de carregar: dá um tempo
    const usa = memoria.get(id) || 0;
    if (mb > 0 && usa > mb) pedirLimpeza(id, `estava usando ${usa} MB`);
    else if (h > 0 && agora - desde > h * 3600 * 1000) pedirLimpeza(id, `fazia ${h} h que não limpava`);
  }
  andarFila();
}

// ---------- Leituras e avisos ----------
const caidaDesde = new Map(), semXpDesde = new Map(), semXpAvisado = new Set();
function onLeitura(id, l) {
  const a = account(id);
  if (!a || !l) return;
  const antes = leituras.get(id);
  l.em = Date.now();
  leituras.set(id, l);
  travadaDesde.delete(id);
  registrarDiario(a, antes, l);
  if (l.logado) { if (!logadoDesde.has(id)) logadoDesde.set(id, l.em); } else logadoDesde.delete(id);
  // Vigia: caçando e sem XP entrar há X min (o "faltam" e o nível não mudam).
  const xpMudou = !antes || antes.xpFaltam !== l.xpFaltam || antes.nivel !== l.nivel || !antes.logado;
  if (xpMudou || !l.logado || !l.local) { semXpDesde.set(id, l.em); semXpAvisado.delete(id); }
  const lim = (config.vigia.semXpMin | 0) * 60000;
  if (lim > 0 && config.avisos.semXp && !semXpAvisado.has(id) && l.em - (semXpDesde.get(id) || l.em) >= lim) {
    semXpAvisado.add(id);
    notify(`${a.name} está sem ganhar XP`, `Logada em ${l.local}, mas sem XP há ${config.vigia.semXpMin} min. Confira a caçada.`);
  }
  if (l.nick && a.name !== l.nick && a.autoNome !== false && /^Conta \d+$/.test(a.name)) { a.name = l.nick.slice(0, 24); saveConfig(); renomearRecordes(a); }
  if (antes && l.nivel && antes.nivel && Number(l.nivel) > Number(antes.nivel) && config.avisos.nivel)
    notify(`${a.name} subiu de nível!`, `Agora no nível ${l.nivel}.`);
  // Caiu: a conta estava logada e parou de mostrar o jogo por 2 min seguidos.
  if (l.logado) caidaDesde.delete(id);
  else if (antes && antes.logado && !caidaDesde.has(id)) caidaDesde.set(id, Date.now());
  if (caidaDesde.has(id) && Date.now() - caidaDesde.get(id) > 2 * 60 * 1000 && config.avisos.caiu) {
    caidaDesde.set(id, Infinity);
    notify(`${a.name} saiu do jogo`, 'A página da conta não mostra mais o jogo. Abra o PokeDeck para conferir.');
  }
  send('deck:leitura', { id, leitura: l });
}

function onRecorde(id, r) {
  const a = account(id);
  if (!a || !r || !r.local || !(r.xph > 0)) return false;
  const k = `${id}|${chaveLocal(r.chave || r.local)}`;
  const atual = recordes[k];
  if (atual && atual.xph >= r.xph) return false;
  recordes[k] = {
    local: String(r.local).slice(0, 80), xph: Math.round(r.xph), rotulo: String(r.rotulo || 'XP/h').slice(0, 30), minutos: r.minutos | 0,
    pokemon: String(r.pokemon || '?').slice(0, 40), nivel: String(r.nivel || '').slice(0, 20), shiny: !!r.shiny,
    img: /^(https?:|data:image\/)/.test(r.img || '') ? String(r.img).slice(0, 2000) : '', quando: Date.now(),
    contaId: id, conta: a.name,
  };
  saveRecordes();
  avisarRecordes();
  return true;
}

// Shiny capturado pela própria conta: o contador ✦ do painel da sessão subiu.
// (O cartão dourado que o servidor mostra quando OUTRA pessoa pega um shiny não conta.)
function onShiny(id, s) {
  const a = account(id);
  if (!a || !s) return;
  const nome = String(s.nome || '').trim().slice(0, 40);
  const qtd = Math.max(1, Math.min(99, s.qtd | 0));
  somarDiario(a, 'shinys', qtd);
  pushState();
  if (!config.avisos.shiny) return;
  const oque = nome ? `um ${nome} shiny` : qtd > 1 ? `${qtd} shinys` : 'um shiny';
  notify(`✦ ${a.name} capturou ${oque}!`, s.local ? `Em ${String(s.local).slice(0, 80)}.` : 'Confira na conta.');
}

const idOfSender = (wc) => { for (const [id, v] of views) if (v.webContents === wc) return id; return null; };

// ---------- IPC ----------
function setupIpc() {
  // Vindos das páginas do jogo
  ipcMain.on('game:leitura', (e, l) => { const id = idOfSender(e.sender); if (id) onLeitura(id, l); });
  ipcMain.on('game:recorde', (e, r) => { const id = idOfSender(e.sender); if (id) onRecorde(id, r); });
  ipcMain.handle('game:recordes', (e) => { const id = idOfSender(e.sender); return id ? recordesDa(id) : {}; });
  ipcMain.on('game:shiny', (e, sh) => { const id = idOfSender(e.sender); if (id) onShiny(id, sh); });
  ipcMain.on('game:shinyVisto', (e) => { const a = account(idOfSender(e.sender)); if (!a) return; somarDiario(a, 'shinysVistos'); pushState(); });
  ipcMain.handle('game:opcoes', () => ({ reconectar: !!config.vigia.reconectar }));
  ipcMain.on('game:reconectou', (e) => {
    const id = idOfSender(e.sender), a = account(id);
    // Logo depois de abrir o app o jogo sempre mostra o "Continuar": entrar aí não é queda, não avisa.
    if (Date.now() - (carregouEm.get(id) || 0) < 90000) return;
    somarDiario(a, 'reconexoes');
    if (a && config.avisos.travou) notify(`${a.name} voltou pro jogo`, 'A conexão tinha caído; o PokeDeck clicou em "Jogar grátis" e "Continuar".');
  });
  ipcMain.on('game:precisaLogin', (e) => {
    const a = account(idOfSender(e.sender));
    if (a) notify(`${a.name} precisa entrar de novo`, 'O login dessa conta venceu. Abra o PokeDeck e entre na conta.');
  });

  // Vindos da tela do app
  ipcMain.handle('deck:state', () => snapshot());
  ipcMain.handle('deck:recordes', () => recordes);
  const retangulo = (r) => (r && r.width > 0 && r.height > 0 ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null);
  ipcMain.handle('deck:view', (_e, visible, rect, cells) => {
    gameVisible = !!visible;
    gameRect = retangulo(rect) || gameRect;
    gameCells = Array.isArray(cells) ? cells.map((c) => ({ id: String(c.id), rect: retangulo(c.rect) })).filter((c) => c.rect && account(c.id)) : null;
    layout();
    return true;
  });
  ipcMain.handle('deck:diario', () => ({ dias: diario.dias }));
  ipcMain.handle('deck:bomdia', () => diario.bomDia || null);
  ipcMain.handle('deck:bomdia:visto', () => { bomDiaAberto = false; marcarVista(); saveDiario(); return true; });
  // Imagem do cartão (Wrapped): um recorte da própria tela do app, salvo em PNG ou copiado.
  ipcMain.handle('deck:imagem', async (_e, rect, modo, nome) => {
    const r = retangulo(rect);
    if (!r || !win) return false;
    const img = await win.webContents.capturePage(r);
    if (modo === 'copiar') {
      // Electron novo: clipboard.write([ClipboardItem]) com o PNG; o antigo tinha writeImage.
      if (clipboard.writeImage) clipboard.writeImage(img);
      else await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
      return true;
    }
    const s = await dialog.showSaveDialog(win, { title: 'Salvar imagem', defaultPath: path.join(app.getPath('pictures'), String(nome || 'pokedeck-wrapped').replace(/[^\w.-]+/g, '-') + '.png'), filters: [{ name: 'Imagem PNG', extensions: ['png'] }] });
    if (s.canceled || !s.filePath) return false;
    fs.writeFileSync(s.filePath, img.toPNG());
    return true;
  });
  ipcMain.handle('deck:principal', (_e, id) => {
    config.principal = config.principal === id || !account(id) ? null : id;
    fixarPrincipal(); saveConfig();
    return snapshot();
  });
  ipcMain.handle('deck:order', (_e, ids) => {
    if (Array.isArray(ids)) {
      const pos = new Map(ids.map((id, i) => [String(id), i]));
      config.accounts.sort((x, y) => (pos.has(x.id) ? pos.get(x.id) : 99) - (pos.has(y.id) ? pos.get(y.id) : 99));
      fixarPrincipal(); saveConfig();
    }
    return snapshot();
  });
  // Pôr uma conta no lugar grande do modo destaque, só enquanto durar (não muda a ★).
  ipcMain.handle('deck:destaque', (_e, id) => { if (account(id)) { destaqueTemp = id; layout(); aplicarFundoTodas(); } return snapshot(); });
  ipcMain.handle('deck:select', (_e, id) => { if (account(id)) { config.selected = id; saveConfig(); layout(); } return snapshot(); });
  ipcMain.handle('deck:add', () => {
    if (config.accounts.length >= MAX_ACCOUNTS) return snapshot();
    let n = 1; while (config.accounts.some((a) => a.id === `a${n}`)) n++;
    const a = { id: `a${n}`, name: `Conta ${config.accounts.length + 1}`, muted: true, zoom: 1 };
    config.accounts.push(a); config.selected = a.id; saveConfig(); openAccount(a);
    return snapshot();
  });
  ipcMain.handle('deck:remove', async (_e, id) => {
    const a = account(id);
    if (!a) return snapshot();
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remover', 'Cancelar'], defaultId: 1, cancelId: 1, title: 'Remover conta', message: `Remover "${a.name}" do PokeDeck?`, detail: 'O login dessa conta é apagado deste PC. A conta no jogo não muda nada.' });
    if (r.response !== 0) return snapshot();
    closeAccount(id);
    config.accounts = config.accounts.filter((x) => x.id !== id);
    memoria.delete(id); logadoDesde.delete(id); if (sniper) sniper.contaSaiu(id); semAnimacao.delete(id); ecoCss.delete(id);
    fixarPrincipal();
    if (config.selected === id) config.selected = config.accounts[0] ? config.accounts[0].id : null;
    saveConfig();
    try { await session.fromPartition(partitionOf(id)).clearStorageData(); } catch {}
    layout();
    return snapshot();
  });
  ipcMain.handle('deck:rename', (_e, id, name) => { const a = account(id); if (a && String(name || '').trim()) { a.name = String(name).trim().slice(0, 24); a.autoNome = false; saveConfig(); renomearRecordes(a); } return snapshot(); });
  ipcMain.handle('deck:eco', (_e, id, on) => { const a = account(id); if (a) { a.eco = !!on; saveConfig(); aplicarFundo(id); } return snapshot(); });
  ipcMain.handle('deck:mute', (_e, id, muted) => { const a = account(id); if (a) { a.muted = !!muted; saveConfig(); aplicarFundo(id); } return snapshot(); });
  ipcMain.handle('deck:zoom', (_e, id, z) => { const a = account(id); if (a) { a.zoom = Math.max(0.5, Math.min(1.5, Number(z) || 1)); saveConfig(); aplicarFundo(id); } return snapshot(); });
  ipcMain.handle('deck:reload', (_e, id) => { recarregar(id); return snapshot(); });
  ipcMain.handle('deck:reload:todas', () => { recarregarTodas(); return snapshot(); });
  ipcMain.handle('deck:limpar', (_e, id) => { pedirLimpeza(id, 'você pediu', true); return snapshot(); });
  ipcMain.handle('deck:limpar:todas', () => { limparTodas(); return snapshot(); });
  ipcMain.handle('deck:move', (_e, id, dir) => {
    const i = config.accounts.findIndex((a) => a.id === id), j = i + (dir < 0 ? -1 : 1);
    if (i >= 0 && j >= 0 && j < config.accounts.length) { [config.accounts[i], config.accounts[j]] = [config.accounts[j], config.accounts[i]]; fixarPrincipal(); saveConfig(); }
    return snapshot();
  });
  ipcMain.handle('deck:settings', (_e, s) => {
    if (s && typeof s === 'object') {
      if ('bandeja' in s) config.bandeja = !!s.bandeja;
      if ('iniciarComPC' in s) { config.iniciarComPC = !!s.iniciarComPC; try { app.setLoginItemSettings({ openAtLogin: config.iniciarComPC, args: ['--escondido'] }); } catch {} }
      if (s.avisos && typeof s.avisos === 'object') for (const k of ['nivel', 'shiny', 'caiu', 'semXp', 'travou']) if (k in s.avisos) config.avisos[k] = !!s.avisos[k];
      if ('grade' in s) { config.grade = !!s.grade; destaqueTemp = null; }
      if ('gradeModo' in s) { config.gradeModo = s.gradeModo === 'destaque' ? 'destaque' : 'igual'; destaqueTemp = null; }
      if ('zoomGrade' in s) config.zoomGrade = Math.max(0.4, Math.min(1.25, Number(s.zoomGrade) || 0.67));
      if (s.vigia && typeof s.vigia === 'object') {
        if ('semXpMin' in s.vigia) config.vigia.semXpMin = Math.max(0, Math.min(240, s.vigia.semXpMin | 0));
        if ('reabrirTravada' in s.vigia) config.vigia.reabrirTravada = !!s.vigia.reabrirTravada;
        if ('reconectar' in s.vigia) config.vigia.reconectar = !!s.vigia.reconectar;
      }
      if (s.economia && typeof s.economia === 'object') {
        for (const k of ['fundoSemSom', 'fundoSemAnimacao', 'ecoFundo']) if (k in s.economia) config.economia[k] = !!s.economia[k];
        if (ECO_MAX[s.economia.tamanho]) { config.economia.tamanho = s.economia.tamanho; for (const id of ecoCss.keys()) { const v = views.get(id); if (v && !v.webContents.isDestroyed()) v.webContents.executeJavaScript(ECO_JS(true)).catch(() => {}); } }
        if ('otimizarMb' in s.economia) config.economia.otimizarMb = Math.max(0, Math.min(16000, s.economia.otimizarMb | 0));
        if ('otimizarHoras' in s.economia) config.economia.otimizarHoras = Math.max(0, Math.min(48, Number(s.economia.otimizarHoras) || 0));
      }
      saveConfig();
      layout();
    }
    return snapshot();
  });
  ipcMain.handle('deck:recorde:apagar', (_e, k) => {
    if (k === '*') recordes = {}; else delete recordes[k];
    saveRecordes();
    avisarRecordes();
    return recordes;
  });
  ipcMain.handle('deck:recorde:exportar', async () => {
    const r = await dialog.showSaveDialog(win, { title: 'Salvar recordes', defaultPath: 'pokedeck-recordes.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, JSON.stringify({ recordes }, null, 2));
    return true;
  });
  ipcMain.handle('deck:recorde:importar', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Importar recordes', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { recordes, novos: 0 };
    let dados = {};
    try { const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); dados = j.recordes || j.phxRecordes || j; } catch { return { recordes, novos: 0, erro: 'Arquivo inválido.' }; }
    let novos = 0;
    for (const [k, v] of Object.entries(dados || {})) if (juntarRecorde(v, localDaChave(k))) novos++;
    saveRecordes();
    avisarRecordes();
    return { recordes, novos };
  });
  ipcMain.handle('deck:abrirJogoNoNavegador', () => shell.openExternal(GAME));
}

// ---------- Início ----------
app.on('second-instance', showWin);
app.on('before-quit', () => {
  quitting = true; diarioSujo = true; saveDiario();
  for (const a of config.accounts) try { session.fromPartition(partitionOf(a.id)).cookies.flushStore(); } catch {}
});
// A conta principal fica sempre em primeiro.
function fixarPrincipal() {
  const i = config.accounts.findIndex((a) => a.id === config.principal);
  if (i > 0) config.accounts.unshift(...config.accounts.splice(i, 1));
  if (i < 0) config.principal = null;
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.whenReady().then(() => {
  config = readJson('pokedeck.json', DEFAULT_CONFIG);
  config.avisos = { ...DEFAULT_CONFIG.avisos, ...(config.avisos || {}) };
  delete config.avisos.recorde; // o aviso de recorde novo saiu na 0.1.1
  config.vigia = { ...DEFAULT_CONFIG.vigia, ...(config.vigia || {}) };
  config.economia = { ...DEFAULT_CONFIG.economia, ...(config.economia || {}) };
  if (!Array.isArray(config.accounts) || !config.accounts.length) config.accounts = DEFAULT_CONFIG.accounts.map((a) => ({ ...a }));
  config.accounts = config.accounts.slice(0, MAX_ACCOUNTS);
  fixarPrincipal();
  if (config.principal) config.selected = config.principal; // abre na conta principal
  if (!account(config.selected)) config.selected = config.accounts[0].id;
  recordes = readJson('recordes.json', { recordes: {} }).recordes || {};
  migrarRecordes();
  diario = readJson('diario.json', { dias: {} });
  if (!diario.dias || typeof diario.dias !== 'object') diario = { dias: {} };
  setupIpc();
  setupIpcAtualizacao();
  sniper = criarSniper({ ipcMain, readJson, writeJson, notify, pushState, snapshotGeral: () => snapshot(), account, views, leituras, idOfSender, onCompra: (c, x) => { somarDiario(c, 'sniperCompras', 1); somarDiario(c, 'sniperGasto', Number(x.price) || 0); } });
  createWindow();
  try { createTray(); } catch {}
  win.on('resize', layout);
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, aplicarFundoTodas);
  const bomDiaJa = () => setTimeout(() => { try { verBomDia(); } catch {} }, 1500);
  for (const ev of ['focus', 'show', 'restore']) win.on(ev, bomDiaJa);
  for (const ev of ['resume', 'unlock-screen']) powerMonitor.on(ev, bomDiaJa);
  setInterval(() => { try { verBomDia(); } catch {} }, 30000);
  setInterval(saveDiario, 60000);
  setInterval(() => { try { vigiarPaginas(); } catch {} }, 30000);
  setInterval(() => { try { medirMemoria(); } catch {} }, 60000);
  setTimeout(() => { try { medirMemoria(); } catch {} }, 15000);
  iniciarAtualizacao();
});

// ---------- Atualização automática ----------
// Procura versão nova ao abrir e a cada 2 h. No PokeDeck instalado, baixa sozinho em segundo plano e mostra
// a faixa "Versão X pronta · Atualizar agora / Depois"; "Atualizar agora" fecha, instala e abre de novo.
// O portátil não consegue se substituir: nele a faixa só avisa e abre a página de download.
// Onde procurar fica em package.json › build.publish (troque owner/repo lá). Para testar sem publicar nada,
// POKEDECK_UPDATE_URL aponta para uma pasta servida por http com o latest.yml e o instalador.
const PORTATIL = !!process.env.PORTABLE_EXECUTABLE_FILE;
let atualizacao = { fase: 'parado', versao: null, pct: 0, portatil: PORTATIL, erro: null, checadoEm: null, pagina: null };
let updater = null, procurarAtualizacao = null;
function paginaDeDownload() {
  try {
    const pub = [].concat(require('./package.json').build.publish || [])[0] || {};
    if (pub.provider === 'github') return `https://github.com/${pub.owner}/${pub.repo}/releases/latest`;
    if (pub.url) return pub.url;
  } catch {}
  return null;
}
function mudarAtualizacao(m) { atualizacao = { ...atualizacao, ...m }; send('deck:update', { ...atualizacao, versaoAtual: app.getVersion(), ativo: true }); }
function iniciarAtualizacao() {
  const urlTeste = process.env.POKEDECK_UPDATE_URL;
  if (!app.isPackaged && !urlTeste) return; // rodando do código (npm start): sem atualização
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch { return; }
  atualizacao.pagina = paginaDeDownload() || urlTeste;
  if (urlTeste) {
    // Fora do app instalado, o electron-updater precisa de um app-update.yml: escrevemos um apontando pro teste.
    const yml = path.join(app.getPath('userData'), 'update-teste.yml');
    const pub = [].concat(require('./package.json').build.publish || [])[0] || {};
    fs.writeFileSync(yml, urlTeste === 'github' ? `provider: github\nowner: ${pub.owner}\nrepo: ${pub.repo}\nupdaterCacheDirName: pokedeck-updater-teste\n` : `provider: generic\nurl: ${urlTeste}\nupdaterCacheDirName: pokedeck-updater-teste\n`);
    updater.forceDevUpdateConfig = true;
    updater.updateConfigPath = yml;
  }
  updater.autoDownload = !PORTATIL;
  updater.autoInstallOnAppQuit = !PORTATIL; // se você só sair pela bandeja, instala na saída
  updater.logger = null;
  updater.on('checking-for-update', () => mudarAtualizacao({ fase: 'procurando', erro: null }));
  updater.on('update-not-available', () => mudarAtualizacao({ fase: 'atual', checadoEm: Date.now() }));
  updater.on('update-available', (i) => mudarAtualizacao({ fase: PORTATIL ? 'disponivel' : 'baixando', versao: i.version, pct: 0, checadoEm: Date.now() }));
  updater.on('download-progress', (p) => mudarAtualizacao({ fase: 'baixando', pct: Math.round(p.percent || 0) }));
  updater.on('update-downloaded', (i) => {
    mudarAtualizacao({ fase: 'pronta', versao: i.version, pct: 100 });
    if (win && !win.isVisible()) notify(`PokeDeck ${i.version} pronto`, 'Abra o PokeDeck e clique em "Atualizar agora".');
  });
  updater.on('error', (e) => mudarAtualizacao({ fase: 'erro', erro: String((e && e.message) || e).split('\n')[0].slice(0, 160), checadoEm: Date.now() }));
  procurarAtualizacao = () => { if (atualizacao.fase !== 'baixando' && atualizacao.fase !== 'pronta') updater.checkForUpdates().catch(() => {}); };
  setTimeout(procurarAtualizacao, 20000);
  setInterval(procurarAtualizacao, 2 * 60 * 60 * 1000);
}
function setupIpcAtualizacao() {
  ipcMain.handle('deck:update', () => ({ ...atualizacao, versaoAtual: app.getVersion(), ativo: !!procurarAtualizacao }));
  ipcMain.handle('deck:update:procurar', () => { if (procurarAtualizacao) procurarAtualizacao(); return !!procurarAtualizacao; });
  ipcMain.handle('deck:update:instalar', () => {
    if (atualizacao.fase === 'disponivel' || PORTATIL) { if (atualizacao.pagina) shell.openExternal(atualizacao.pagina); return false; }
    if (!updater || atualizacao.fase !== 'pronta') return false;
    quitting = true; diarioSujo = true; saveDiario();
    for (const a of config.accounts) try { session.fromPartition(partitionOf(a.id)).cookies.flushStore(); } catch {}
    setTimeout(() => updater.quitAndInstall(true, true), 400); // instala sem perguntar e abre de novo
    return true;
  });
}
