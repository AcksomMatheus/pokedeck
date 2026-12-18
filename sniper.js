// PokeDeck: 🎯 Sniper do Mercado, configurado conta por conta.
// Cada conta tem os seus alvos (pokémon, tier mínimo, shiny, preço máximo), o seu saldo mínimo (reserva) e o seu
// liga/desliga. Uma conta ligada consulta o Mercado pela conexão do próprio jogo e, quando aparece um anúncio que
// bate com um alvo dela, compra com o mesmo pedido do botão Confirmar ou, no modo simular, só anota "compraria".
//
// Travas (todas aqui no processo principal, antes de pedir qualquer compra à página):
//   - preço máximo por alvo; máximo de compras por dia por alvo só se você preencher (vazio = sem limite);
//   - nunca deixar o saldo da conta abaixo do saldo mínimo (a única trava de saldo; não há limite de gasto por dia);
//   - uma compra por vez (no PokeDeck inteiro); o mesmo anúncio nunca é tentado duas vezes;
//   - pausa quando a conta não está no jogo; tudo começa desligado ao abrir o PokeDeck;
//   - ⏹ desliga na hora (na aba e na bandeja, "Desligar todos").
// Lista com mais de 3 s é conferida de novo antes da compra; depois, a compra é conferida pelo saldo.
//
// sniper.json: { contas: { "<id>": { ligado, simular, intervaloS, reserva, alvos: [...], dia: { data, gasto, porAlvo } } }, hist: [...], v }

const normSp = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const TIERS = ['D', 'C', 'B', 'A', 'S']; // do pior pro melhor
const tierOk = (t, min) => !min || TIERS.indexOf(String(t || '').toUpperCase()) >= TIERS.indexOf(min);
const CONTA_PADRAO = () => ({ ligado: false, simular: true, intervaloS: 15, reserva: 100000, alvos: [], dia: { data: '', gasto: 0, porAlvo: {} } });
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nf = (n) => Math.round(n).toLocaleString('pt-BR');
const num = (v, min, max, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };

function criarSniper(ctx) {
  const { ipcMain, readJson, writeJson, notify, pushState, snapshotGeral, account, views, leituras, idOfSender } = ctx;
  const dados = readJson('sniper.json', { contas: {}, hist: [] });
  if (!dados.contas || typeof dados.contas !== 'object') dados.contas = {};
  if (!Array.isArray(dados.hist)) dados.hist = [];
  for (const c of Object.values(dados.contas)) {
    Object.assign(c, { ...CONTA_PADRAO(), ...c }); c.ligado = false; // tudo começa desligado
    delete c.limiteDia; // 0.5.5: não existe mais limite de gasto por dia
    if (!(dados.v >= 2)) for (const x of c.alvos || []) x.maxDia = 0; // e o máximo por alvo virou opcional (vazio)
  }
  dados.v = 2;
  const rt = new Map(); // id -> { status, proximaEm, timer, vez }
  let comprando = false; // uma compra por vez, no PokeDeck inteiro
  const salvar = () => writeJson('sniper.json', dados);
  const conf = (id) => { if (!dados.contas[id]) dados.contas[id] = CONTA_PADRAO(); return dados.contas[id]; };
  const run = (id) => { if (!rt.has(id)) rt.set(id, { status: 'desligado', proximaEm: 0, timer: null, vez: 0, ocupado: false }); return rt.get(id); };
  const virarDia = (c) => { if (c.dia.data !== hoje()) c.dia = { data: hoje(), gasto: 0, porAlvo: {} }; };
  const anotar = (id, h) => { const a = account(id); dados.hist.unshift({ em: Date.now(), conta: id, nome: a ? a.name : '', ...h }); dados.hist = dados.hist.slice(0, 300); salvar(); };
  // Anúncio que já foi comprado, simulado ou que falhou de vez não é tentado de novo. Falha passageira (o jogo não
  // respondeu, página ocupada) não conta: tenta de novo na próxima rodada se ele ainda estiver lá.
  const PASSAGEIRA = /não respondeu|sem resposta|ocupad|conexão do jogo caiu|não deu pra conferir/;
  const jaVisto = (anuncio) => dados.hist.some((h) => h.anuncio === anuncio && (h.tipo === 'comprou' || h.tipo === 'simulou' || (h.tipo === 'falhou' && !PASSAGEIRA.test(h.motivo || ''))));
  // ---- Lista de pokémon pro seletor do alvo ----
  // Vem com o app (especies.json, tirada dos dados do jogo) e é atualizada uma vez por dia lendo os arquivos
  // que a página do jogo já carregou (do cache dela, sem consultar o Mercado). "No Mercado" = espécies que
  // apareceram na vitrine do Mercado quando o Sniper olhou, nos últimos 3 dias.
  let especies = readJson('especies.json', null);
  if (!especies || !Array.isArray(especies.lista) || especies.lista.length < 100) especies = { em: 0, lista: require('./especies.json') };
  if (!dados.noMercado || typeof dados.noMercado !== 'object') dados.noMercado = {};
  function verNoMercado(res) {
    const t = Date.now();
    for (const sp of [...(res.vistos || []), ...(res.rows || []).map((x) => x.sp)]) if (sp) dados.noMercado[String(sp).slice(0, 40)] = t;
    for (const [sp, em] of Object.entries(dados.noMercado)) if (t - em > 3 * 86400000) delete dados.noMercado[sp];
  }
  let pedindoLista = false;
  async function atualizarLista() {
    if (pedindoLista || Date.now() - especies.em < 86400000) return;
    const id = [...leituras.keys()].find((k) => (leituras.get(k) || {}).logado && wcDe(k));
    if (!id) return;
    pedindoLista = true;
    try {
      const r = await pedir(wcDe(id), 'sniper:especies', {}, 60000);
      if (r && Array.isArray(r.lista) && r.lista.length >= 100) { especies = { em: Date.now(), lista: r.lista }; writeJson('especies.json', especies); }
      else especies.em = Date.now() - 86400000 + 3600000; // não deu: tenta de novo daqui 1 h
    } finally { pedindoLista = false; }
  }
  setTimeout(atualizarLista, 5 * 60000);
  setInterval(atualizarLista, 60 * 60000);
  ipcMain.handle('deck:sniper:especies', () => ({ lista: especies.lista, noMercado: Object.keys(dados.noMercado) }));
  const wcDe = (id) => { const v = views.get(id); return v && !v.webContents.isDestroyed() ? v.webContents : null; };

  function snapshot() {
    const contas = {};
    for (const [id, c] of Object.entries(dados.contas)) { if (!account(id)) continue; virarDia(c); const r = run(id); contas[id] = { ...c, status: r.status, proximaEm: r.proximaEm }; }
    return { contas, hist: dados.hist.slice(0, 100), tiers: TIERS, padrao: CONTA_PADRAO(), algumLigado: Object.values(dados.contas).some((c) => c.ligado) };
  }
  const mudar = (id, st) => { const r = run(id); if (r.status !== st) { r.status = st; pushState(); } };

  function agendar(id) {
    const c = conf(id), r = run(id);
    clearTimeout(r.timer);
    if (!c.ligado || !account(id)) { r.proximaEm = 0; return mudar(id, 'desligado'); }
    const espera = Math.max(4000, Math.max(5, c.intervaloS) * 1000 * (0.85 + Math.random() * 0.3)); // ±15%, nunca menos de 5 s
    r.proximaEm = Date.now() + espera;
    r.timer = setTimeout(() => rodada(id), espera);
    pushState();
  }

  // Uma rodada da conta: um alvo por vez (revezando), pra consultar pouco o Mercado.
  async function rodada(id) {
    const c = conf(id), r = run(id);
    if (!c.ligado || r.ocupado) return agendar(id);
    const a = account(id), l = leituras.get(id), wc = wcDe(id);
    if (!a || !wc) return agendar(id);
    if (!l || !l.logado) { mudar(id, 'pausado: a conta não está no jogo'); return agendar(id); }
    const alvos = c.alvos.filter((x) => x.on && x.sp);
    if (!alvos.length) { mudar(id, 'sem alvos ligados'); return agendar(id); }
    virarDia(c);
    const alvo = alvos[r.vez++ % alvos.length];
    r.ocupado = true; mudar(id, `olhando ${alvo.nome || alvo.sp}...`);
    try {
      const res = await pedir(wc, 'sniper:buscar', { sp: alvo.sp, nome: alvo.nome || alvo.sp, shiny: alvo.shiny, tierMin: alvo.tierMin, telaOk: !!c.telaOk }, 120000);
      const vistoEm = Date.now();
      if (res) verNoMercado(res);
      if (!res || res.erro) { mudar(id, `não deu pra ler o Mercado: ${(res && res.erro) || 'sem resposta'}`); return; }
      const saldo = Number(res.saldo);
      const qualquer = alvo.sp === '*';
      const bons = (res.rows || []).filter((x) => !x.mine && (qualquer || normSp(x.sp) === normSp(alvo.sp))
        && (alvo.shiny === 'tanto' || (alvo.shiny === 'sim') === !!x.shiny)
        && tierOk(x.tier, alvo.tierMin) && Number(x.price) > 0 && Number(x.price) <= alvo.precoMax && !jaVisto(x.id))
        .sort((p, q) => p.price - q.price);
      if (!bons.length) { mudar(id, `nada de ${alvo.nome || alvo.sp} até ${nf(alvo.precoMax)}`); return; }
      const x = bons[0];
      const feitas = c.dia.porAlvo[alvo.id] || 0;
      const nomeSp = qualquer ? ((especies.lista.find((e) => e[0] === x.sp) || [])[2] || x.sp) : (alvo.nome || x.sp);
      const desc = `${nomeSp}${x.shiny ? ' ✦' : ''} tier ${x.tier || '?'}${x.lv ? ` Nv ${x.lv}` : ''} por ${nf(x.price)}`;
      const motivoNao = alvo.maxDia > 0 && feitas >= alvo.maxDia ? `já comprou ${feitas} hoje (o máximo que você pôs nesse alvo)`
        : !Number.isFinite(saldo) ? 'não consegui ler o saldo'
        : saldo - x.price < c.reserva ? `o saldo ficaria abaixo da reserva (${nf(c.reserva)})` : null;
      if (motivoNao) { anotar(id, { tipo: 'pulou', anuncio: x.id, alvo: alvo.id, desc, motivo: motivoNao }); mudar(id, `achou ${desc}, mas ${motivoNao}`); return; }
      if (c.simular) {
        anotar(id, { tipo: 'simulou', anuncio: x.id, alvo: alvo.id, desc, preco: x.price });
        notify(`🎯 ${a.name} (simulação)`, `Compraria ${desc}.`);
        mudar(id, `simulação: compraria ${desc}`);
        return;
      }
      if (comprando) { mudar(id, 'esperando outra compra terminar'); return; }
      comprando = true;
      try {
        mudar(id, `comprando ${desc}...`);
        const cp = await pedir(wc, 'sniper:comprar', { id: x.id, sp: x.sp, tier: x.tier, shiny: !!x.shiny, price: x.price, modo: res.modo, soShiny: alvo.shiny === 'sim', alvoSp: alvo.sp, reserva: c.reserva }, 150000);
        if (cp && cp.ok) {
          c.dia.gasto += x.price; c.dia.porAlvo[alvo.id] = feitas + 1;
          const tempo = Date.now() - vistoEm;
          anotar(id, { tipo: 'comprou', anuncio: x.id, alvo: alvo.id, desc, preco: x.price, tempo, motivo: `${(tempo / 1000).toFixed(1).replace('.', ',')} s do anúncio visto até comprado${cp.conferiu ? ' (com reconsulta)' : ''}` });
          if (ctx.onCompra) ctx.onCompra(a, x);
          notify(`🎯 ${a.name} comprou`, `${desc}. Hoje: ${nf(c.dia.gasto)} gastos.`);
          mudar(id, `comprou ${desc}`);
        } else if (cp && cp.repetir) {
          anotar(id, { tipo: 'adiou', anuncio: x.id, alvo: alvo.id, desc, motivo: cp.motivo + '. Não comprei; tento de novo na próxima olhada.' });
          mudar(id, `vai tentar de novo: ${desc}`);
        } else if (!cp || String(cp.motivo || '').startsWith('o jogo não confirmou a compra')) {
          // Não dá pra saber se comprou: conta o gasto por segurança e desliga o Sniper desta conta.
          c.dia.gasto += x.price; c.dia.porAlvo[alvo.id] = feitas + 1;
          anotar(id, { tipo: 'falhou', anuncio: x.id, alvo: alvo.id, desc, motivo: 'sem confirmação do jogo: confira no Histórico de compras' });
          ligar(id, false);
          notify(`🎯 Sniper de ${a.name} desligou`, `Não tive confirmação da compra de ${desc}. Confira no Histórico de compras do Mercado.`);
          mudar(id, 'desligado: compra sem confirmação, confira no jogo');
        } else {
          anotar(id, { tipo: 'falhou', anuncio: x.id, alvo: alvo.id, desc, motivo: (cp && cp.motivo) || 'sem resposta' });
          mudar(id, `não comprou ${desc}: ${(cp && cp.motivo) || 'sem resposta'}`);
        }
      } finally { comprando = false; }
    } catch (e) {
      mudar(id, 'erro: ' + ((e && e.message) || e));
    } finally { r.ocupado = false; agendar(id); }
  }

  // Pergunta à página da conta e espera a resposta (game:sniper:resposta com o mesmo número e da mesma conta).
  let seq = 0; const esperando = new Map();
  function pedir(wc, canal, d, ms) {
    return new Promise((ok) => {
      const n = ++seq;
      const t = setTimeout(() => { esperando.delete(n); ok(null); }, ms);
      esperando.set(n, { wc, f: (res) => { clearTimeout(t); esperando.delete(n); ok(res); } });
      wc.send(canal, { n, ...d });
    });
  }
  ipcMain.on('game:sniper:resposta', (e, res) => {
    const w = res && esperando.get(res.n);
    if (w && w.wc === e.sender) w.f(res); // só vale a resposta da página que recebeu o pedido
  });

  function ligar(id, on) {
    if (!account(id)) return;
    const c = conf(id), r = run(id);
    c.ligado = !!on; salvar();
    if (c.ligado) { r.status = 'ligado'; clearTimeout(r.timer); r.proximaEm = Date.now() + 3000; r.timer = setTimeout(() => rodada(id), 3000); pushState(); }
    else agendar(id);
  }
  function desligarTodos() { for (const id of Object.keys(dados.contas)) if (dados.contas[id].ligado) ligar(id, false); }
  function salvarConta(id, s) {
    if (!account(id) || !s || typeof s !== 'object') return;
    const c = conf(id);
    if ('simular' in s) c.simular = !!s.simular;
    if ('intervaloS' in s) c.intervaloS = num(s.intervaloS, 5, 3600, 15);
    if ('reserva' in s) c.reserva = num(s.reserva, 0, 1e9, 100000);
    if (Array.isArray(s.alvos)) {
      c.alvos = s.alvos.slice(0, 30).map((x, i) => ({
        id: String(x.id || `t${Date.now()}${i}`).slice(0, 40),
        on: !!x.on,
        sp: String(x.sp || '').trim().slice(0, 40),
        nome: String(x.nome || x.sp || '').trim().slice(0, 40),
        tierMin: TIERS.includes(x.tierMin) ? x.tierMin : '',
        shiny: ['sim', 'nao', 'tanto'].includes(x.shiny) ? x.shiny : 'tanto',
        precoMax: num(x.precoMax, 1, 1e9, 150000),
        maxDia: x.maxDia === '' || x.maxDia == null || !(Number(x.maxDia) > 0) ? 0 : num(x.maxDia, 1, 999, 0), // 0 = sem limite
      })).filter((x) => x.sp);
    }
    salvar(); pushState();
  }
  function contaSaiu(id) { const r = rt.get(id); if (r) clearTimeout(r.timer); rt.delete(id); delete dados.contas[id]; salvar(); }

  ipcMain.handle('deck:sniper:salvar', (_e, id, s) => { salvarConta(id, s); return snapshotGeral(); });
  ipcMain.handle('deck:sniper:ligar', (_e, id, on) => { ligar(id, on); return snapshotGeral(); });
  ipcMain.handle('deck:sniper:desligarTodos', () => { desligarTodos(); return snapshotGeral(); });
  ipcMain.handle('deck:sniper:limpar', () => { dados.hist = []; salvar(); return snapshotGeral(); });

  return { snapshot, ligar, desligarTodos, contaSaiu, get algumLigado() { return Object.values(dados.contas).some((c) => c.ligado); } };
}

module.exports = { criarSniper, TIERS, tierOk };
