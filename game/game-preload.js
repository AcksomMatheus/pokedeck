// PokeDeck — roda dentro de cada conta do Pokehunt (mundo isolado, como uma extensão).
// 1) Tempo pro próximo nível no HUD do treinador (o content.js da extensão).
// 2) Recorde de XP/h por local com o pokémon em campo (o recordes.js da extensão); os recordes ficam
//    no app, e cada conta tem os seus. Também avisa o app quando esta conta captura um shiny.
// 3) Uma leitura a cada poucos segundos para o Início do app (nível, XP/h, local, tempo pro nível...).
// Só lê a tela e acrescenta etiquetas. O único clique é para voltar pro jogo quando a conexão cai
// ("Jogar grátis" → "Continuar"), e pode ser desligado em Ajustes.
const { ipcRenderer, webFrame } = require('electron');

(() => {
  'use strict';
  const host = location.hostname.replace(/^www\./, '');
  if (!/(^|\.)pokehunt\.com\.br$/.test(host) && !/^(localhost|127\.0\.0\.1)$/.test(host)) return;

  // ---------- Utilitários ----------
  const fmtNum = (n) => Math.round(n).toLocaleString('pt-BR');
  const isVisible = (el) => el && el.getClientRects().length > 0;
  const chave = (nome) => (nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  function parseFull(text) {
    const digits = (text || '').replace(/\D/g, '');
    return digits ? Number(digits) : null;
  }
  // "850", "12,3 mil", "1,2 mi", "12.3K"
  function parseCompact(text) {
    const m = (text || '').replace(/ /g, ' ').match(/([\d.,]+)\s*([a-zA-Z]+)?/);
    if (!m) return null;
    const suffix = (m[2] || '').toLowerCase();
    const mult = { mil: 1e3, k: 1e3, mi: 1e6, m: 1e6, mn: 1e6, bi: 1e9, b: 1e9, bn: 1e9 }[suffix];
    if (mult) { const n = parseFloat(m[1].replace(',', '.')); return Number.isFinite(n) ? n * mult : null; }
    const digits = m[1].replace(/\D/g, '');
    return digits ? Number(digits) : null;
  }
  function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '?';
    const totalMin = Math.ceil(ms / 60000);
    if (totalMin < 1) return '< 1 min';
    const d = Math.floor(totalMin / 1440), h = Math.floor((totalMin % 1440) / 60), min = totalMin % 60;
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${String(min).padStart(2, '0')}min`;
    return `${min} min`;
  }
  function fmtShort(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '?';
    const totalMin = Math.ceil(ms / 60000);
    if (totalMin < 1) return '<1m';
    const d = Math.floor(totalMin / 1440), h = Math.floor((totalMin % 1440) / 60), min = totalMin % 60;
    if (d > 0) return `${d}d${h}h`;
    if (h > 0) return `${h}h${String(min).padStart(2, '0')}`;
    return `${min}m`;
  }
  function fmtClock(ms) {
    const at = new Date(Date.now() + ms);
    const sameDay = at.toDateString() === new Date().toDateString();
    const hm = at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return sameDay ? hm : `${at.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hm}`;
  }
  const fmtData = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  // ---------- Leitura da tela do jogo ----------
  function findChip() {
    const chips = [...document.querySelectorAll('.pm-chip-xp')];
    return chips.find(isVisible) || chips[0] || null;
  }
  function lerSessao() {
    const run = document.querySelector('.pm-run');
    const stat = run && run.querySelector('.pm-stat.xp');
    const valor = stat && stat.querySelector('b');
    if (!valor || valor.querySelector('.pm-wait')) return null;
    const xph = parseCompact(valor.textContent);
    if (!xph) return null;
    const minutos = parseInt((run.querySelector('.pm-run-time') || {}).textContent?.replace(/\D/g, '') || '', 10);
    return { xph, minutos: Number.isFinite(minutos) ? minutos : null, rotulo: ((stat.querySelector('small') || {}).textContent || 'XP/h').trim() };
  }
  // <span> = caçando nesse local; <b> = saindo/trocando de caçada
  function localAtual() {
    const now = document.querySelector('.pm-now .pm-now-line');
    if (now) {
      const span = now.querySelector(':scope > span');
      if (span && span.textContent.trim()) return span.textContent.trim();
      if (now.querySelector(':scope > b')) return null;
    }
    const lista = document.querySelector('.poke-hunts:not([hidden])');
    const card = lista && lista.querySelector('.ph-card.here:not(.city) .ph-pick strong');
    return card && card.textContent.trim() ? card.textContent.trim() : null;
  }
  function pokemonEmCampo() {
    const head = document.querySelector('.poke-field-head');
    const nomeEl = head && head.querySelector('strong');
    if (!nomeEl) return null;
    const nome = [...nomeEl.childNodes].filter((n) => !(n.nodeType === 1 && n.classList.contains('poke-shiny'))).map((n) => n.textContent).join('').trim();
    if (!nome) return null;
    const art = document.querySelector('.poke-field-art');
    return {
      nome,
      nivel: ((head.querySelector(':scope > span') || {}).textContent || '').trim(),
      shiny: !!nomeEl.querySelector('.poke-shiny'),
      img: art ? new URL(art.getAttribute('src') || '', location.href).href : '',
    };
  }
  function lerTreinador(chip) {
    const box = chip && (chip.closest('.header-character') || chip.closest('.header-character-id'));
    const nomeEl = (box || document).querySelector('.header-character-name');
    const nick = nomeEl ? nomeEl.textContent.trim().replace(/\s+/g, ' ') : null;
    // O nível do treinador fica no <em> do lado da vocação ("Sem vocação <em>3</em>").
    const em = (box || document).querySelector('.header-character-vocation em');
    const txt = box ? box.textContent.replace(/\s+/g, ' ') : '';
    const m = (em && em.textContent.match(/(\d+)/)) || txt.match(/n[ií]vel\s*(\d+)/i) || txt.match(/\b(?:lv|lvl)\.?\s*(\d+)/i);
    const retrato = box && box.querySelector('img');
    return { nick, nivel: m ? Number(m[1]) : null, retrato: retrato ? retrato.src : '' };
  }

  // ---------- 1) Tempo pro próximo nível ----------
  const WINDOW_MS = 15 * 60 * 1000, MIN_SPAN_MS = 60 * 1000, STORE_KEY = 'pokedeck-eta-samples';
  let samples = (() => { try { const s = JSON.parse(sessionStorage.getItem(STORE_KEY) || '[]'); return Array.isArray(s) ? s.filter((x) => Date.now() - x.t < WINDOW_MS) : []; } catch { return []; } })();
  let badge = null;
  const eta = { faltam: null, medido: null, painel: null, ms: null, aprox: false };

  function record(left) {
    const now = Date.now();
    const last = samples[samples.length - 1];
    if (last && left > last.left) samples = []; // subiu de nível: recomeça
    const prev = samples[samples.length - 1];
    if (!prev || prev.left !== left || now - prev.t > 10000) samples.push({ t: now, left });
    samples = samples.filter((s) => now - s.t < WINDOW_MS);
    if (samples.length > 400) samples.splice(1, samples.length - 400);
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(samples)); } catch {}
  }
  function measuredRate() {
    if (samples.length < 2) return null;
    const first = samples[0], last = samples[samples.length - 1];
    const span = last.t - first.t, gained = first.left - last.left;
    if (span < MIN_SPAN_MS || gained <= 0) return null;
    return { perHour: (gained / span) * 3600000, spanMin: Math.round(span / 60000) };
  }
  function ensureBadge(chip) {
    if (!badge) { badge = document.createElement('span'); badge.className = 'phx-eta'; }
    const hostEl = chip.closest('.header-character') || chip.closest('.header-character-id');
    const name = hostEl && hostEl.querySelector('.header-character-name');
    if (hostEl && name && isVisible(name)) {
      hostEl.classList.add('phx-host');
      badge.classList.add('phx-hud');
      if (badge.parentElement !== hostEl) hostEl.appendChild(badge);
      const hostBox = hostEl.getBoundingClientRect(), nameBox = name.getBoundingClientRect();
      const column = chip.closest('.header-character-id') || chip.parentElement;
      let rightEdge = chip.getBoundingClientRect().right;
      for (const child of column.querySelectorAll('*')) {
        if (child === badge || badge.contains(child) || !isVisible(child)) continue;
        rightEdge = Math.max(rightEdge, child.getBoundingClientRect().right);
      }
      badge.style.top = `${Math.round(nameBox.top - hostBox.top)}px`;
      badge.style.height = `${Math.round(nameBox.height)}px`;
      badge.style.right = `${Math.max(0, Math.round(hostBox.right - rightEdge))}px`;
      const room = rightEdge - nameBox.left - badge.offsetWidth - 8;
      name.style.maxWidth = room > 40 ? `${Math.floor(room)}px` : '';
    } else {
      badge.classList.remove('phx-hud');
      badge.style.top = badge.style.height = badge.style.right = '';
      if (chip.nextElementSibling !== badge) chip.insertAdjacentElement('afterend', badge);
    }
    return badge;
  }
  function tickEta() {
    const chip = findChip();
    if (!chip) { if (badge) badge.remove(); eta.faltam = null; return; }
    const left = parseFull(chip.getAttribute('title'));
    if (left === null) return;
    record(left);
    const sessao = lerSessao(), measured = measuredRate(), el = ensureBadge(chip);
    eta.faltam = left; eta.medido = measured ? measured.perHour : null; eta.painel = sessao ? sessao.xph : null;
    const lines = [`Faltam ${fmtNum(left)} XP para o próximo nível do treinador.`];
    lines.push(measured ? `Ritmo medido: ${fmtNum(measured.perHour)} XP/h (últimos ${measured.spanMin} min).` : 'Ritmo medido: ainda medindo (precisa de ~1 min de XP entrando).');
    if (sessao) lines.push(`Painel da sessão: ${sessao.rotulo} ${fmtNum(sessao.xph)}.`);
    const rate = measured ? measured.perHour : sessao ? sessao.xph : null;
    eta.aprox = !measured && !!sessao;
    if (left === 0) { el.textContent = '⏱0m'; el.classList.remove('phx-wait'); eta.ms = 0; }
    else if (rate) {
      const ms = (left / rate) * 3600000;
      eta.ms = ms;
      el.textContent = `⏱${eta.aprox ? '~' : ''}${el.classList.contains('phx-hud') ? fmtShort(ms) : fmtDuration(ms)}`;
      el.classList.remove('phx-wait');
      lines.push(`Faltam ${fmtDuration(ms)}: próximo nível por volta de ${fmtClock(ms)}.`);
      if (eta.aprox) lines.push('(~ = estimativa pelo XP/h do painel até a medição ficar pronta)');
    } else { el.textContent = '⏱…'; el.classList.add('phx-wait'); eta.ms = null; }
    el.title = lines.join('\n');
  }

  // ---------- 2) Recordes de XP/h por local ----------
  const MIN_SESSION_MIN = 5;
  let recordes = {}, carregado = false;
  ipcRenderer.invoke('game:recordes').then((r) => { recordes = r || {}; carregado = true; }).catch(() => { carregado = true; });
  ipcRenderer.on('deck:recordes', (_e, r) => { recordes = r || {}; });

  let ultimoLocal = null, trocouEm = null;
  function sessaoEhDoLocal(local, minutos) {
    if (local !== ultimoLocal) { if (ultimoLocal !== null) trocouEm = Date.now(); ultimoLocal = local; }
    if (trocouEm === null) return true;
    return minutos <= (Date.now() - trocouEm) / 60000 + 1;
  }
  function registrar() {
    const local = localAtual(), sessao = lerSessao();
    if (!local || !sessao || sessao.minutos === null) return;
    if (!sessaoEhDoLocal(local, sessao.minutos) || sessao.minutos < MIN_SESSION_MIN) return;
    const k = chave(local), atual = recordes[k];
    if (atual && atual.xph >= sessao.xph) return;
    const poke = pokemonEmCampo();
    const r = { chave: k, local, xph: Math.round(sessao.xph), rotulo: sessao.rotulo, minutos: sessao.minutos, pokemon: poke ? poke.nome : '?', nivel: poke ? poke.nivel : '', shiny: !!(poke && poke.shiny), img: poke ? poke.img : '', quando: Date.now() };
    recordes[k] = r; // já vale aqui; o app confirma e manda a todas as contas
    ipcRenderer.send('game:recorde', r);
  }
  const textoRecorde = (r) => `${fmtNum(r.xph)} XP/h · ${r.shiny ? '✦' : ''}${r.pokemon}${r.nivel ? ' ' + r.nivel : ''}`;
  const dicaRecorde = (r) => [
    `Seu recorde em ${r.local}: ${fmtNum(r.xph)} ${r.rotulo || 'XP/h'}`,
    `Pokémon em campo: ${r.shiny ? '✦ ' : ''}${r.pokemon}${r.nivel ? ' ' + r.nivel : ''}`,
    `Medido com ${r.minutos} min de sessão, em ${fmtData(r.quando)}${r.conta ? ` (${r.conta})` : ''}`,
  ].join('\n');
  const sig = (r) => `${r.xph}|${r.pokemon}|${r.nivel}`;
  function montarSelo(r, classe) {
    const el = document.createElement('span');
    el.className = `phx-rec ${classe}`;
    el.title = dicaRecorde(r);
    if (r.img) { const img = document.createElement('img'); img.src = r.img; img.alt = ''; el.appendChild(img); }
    const txt = document.createElement('span');
    txt.textContent = `🏆 ${textoRecorde(r)}`;
    el.appendChild(txt);
    el.dataset.sig = sig(r);
    return el;
  }
  function mostrarNosCartoes() {
    for (const card of document.querySelectorAll('.poke-hunts .ph-card[data-id]:not(.city)')) {
      const nome = (card.querySelector('.ph-pick strong') || {}).textContent;
      const r = recordes[chave(nome)], velho = card.querySelector('.phx-rec');
      if (!r) { if (velho) velho.remove(); continue; }
      if (velho && velho.dataset.sig === sig(r)) continue;
      if (velho) velho.remove();
      const selo = montarSelo(r, 'phx-rec-card'), go = card.querySelector('.ph-go');
      if (go) card.insertBefore(selo, go); else card.appendChild(selo);
    }
  }
  function mostrarNaSessao() {
    const run = document.querySelector('.pm-run:not([hidden])');
    if (!run) return;
    const local = localAtual(), r = local ? recordes[chave(local)] : null;
    let linha = run.querySelector('.phx-rec-run');
    if (!r) { if (linha) linha.remove(); return; }
    if (linha && linha.dataset.sig === sig(r) && linha.parentElement === run) return;
    if (linha) linha.remove();
    run.appendChild(montarSelo(r, 'phx-rec-run'));
  }

  // ---------- 2b) Shiny capturado por esta conta ----------
  // O painel da sessão mostra as capturas como "12" ou "12 · ✦1" (.pm-stat.dex): o ✦ conta os shinys desta sessão.
  // Quando ele sobe, a conta pegou um shiny. O nome vem do cartão que o jogo mostra na hora (.pm-fanfare.rare,
  // "Shiny! Squirtle"). O cartão dourado de quando OUTRA pessoa do servidor pega um shiny é outro e não conta.
  let shinyBase = null, ultimoCartao = null;
  function shinysDaSessao() {
    const b = document.querySelector('.pm-run .pm-stat.dex b');
    if (!b) return null;
    const m = b.textContent.match(/✦\s*(\d+)/);
    return m ? Number(m[1]) : 0;
  }
  function olharCartoes() {
    for (const c of document.querySelectorAll('.pm-fanfare.rare:not([data-phx]), .pm-fanfare.gold:not([data-phx])')) {
      c.dataset.phx = '1';
      const t = ((c.querySelector('.pm-fanfare-text strong') || {}).textContent || '').trim();
      if (!/shiny/i.test(t)) continue;
      const art = c.querySelector('.pm-fanfare-art, img.to');
      ultimoCartao = { nome: t.replace(/^[^!]*!\s*/, '').trim(), img: art ? art.src : '', t: Date.now() };
    }
  }
  // A aba "Sistema" do chat mostra os shinys do servidor todo ("00:24 Fulano capturou um Paras SHINY!"):
  // só vale a linha em que o jogador é o nick desta conta. As linhas que já estavam lá ao abrir não avisam.
  const RE_CHAT = [/^(.+?) capturou um[a]? (.+?) SHINY\b/i, /^(.+?) caught a SHINY (.+?)(?: with the .+)?!?$/i];
  // "Um Paras SHINY apareceu pro Fulano!": o shiny que apareceu (visto) pra esse jogador. Aqui o nick vem no fim.
  const RE_VISTO = [/^uma? (.+?) SHINY apareceu (?:pro|pra|para o|para a|para) (.+?)!?$/i, /^an? (?:wild )?SHINY (.+?) appeared (?:for|to) (.+?)!?$/i, /^an? (?:wild )?(.+?) SHINY appeared (?:for|to) (.+?)!?$/i];
  let ultimoVisto = { nome: '', t: 0 };
  function avisarVisto(nome) {
    if (chave(nome) === chave(ultimoVisto.nome) && Date.now() - ultimoVisto.t < 10000) return;
    ultimoVisto = { nome, t: Date.now() };
    ipcRenderer.send('game:shinyVisto', { nome: String(nome).slice(0, 40), local: localAtual() });
  }
  let chatPronto = false, ultimoAviso = 0;
  function linhasNovasDoChat() {
    const log = document.querySelector('.chat-system-log');
    if (!log) return [];
    const novas = [];
    for (const el of log.children) {
      if (el.dataset.phx) continue;
      el.dataset.phx = '1';
      if (chatPronto) novas.push(el.textContent.replace(/\s+/g, ' ').trim().replace(/^\d{1,2}:\d{2}(:\d{2})?\s*/, ''));
    }
    chatPronto = true;
    return novas;
  }
  const mesmoNick = (a, b) => chave(a) === chave(b);
  function avisarShiny(dados) {
    if (Date.now() - ultimoAviso < 30000) return; // o chat e o contador ✦ contam o mesmo shiny
    ultimoAviso = Date.now();
    ipcRenderer.send('game:shiny', { local: localAtual(), ...dados });
  }
  function vigiarShiny() {
    olharCartoes();
    const nick = lerTreinador(findChip()).nick;
    for (const t of linhasNovasDoChat()) {
      if (!nick) continue;
      let achou = false;
      for (const re of RE_CHAT) {
        const m = t.match(re);
        if (m) { achou = true; if (mesmoNick(m[1], nick)) avisarShiny({ qtd: 1, nome: m[2].trim(), img: '' }); break; }
      }
      if (achou) continue;
      for (const re of RE_VISTO) {
        const m = t.match(re);
        if (m) { if (mesmoNick(m[2], nick)) avisarVisto(m[1].trim()); break; }
      }
    }
    const n = shinysDaSessao();
    if (n === null) return;
    if (shinyBase === null || n < shinyBase) { shinyBase = n; return; } // primeira leitura ou sessão nova
    if (n === shinyBase) return;
    const qtd = n - shinyBase;
    shinyBase = n;
    const c = ultimoCartao && Date.now() - ultimoCartao.t < 15000 ? ultimoCartao : null;
    ultimoCartao = null;
    avisarShiny({ qtd, nome: c ? c.nome : '', img: c ? c.img : '' });
  }

  // ---------- 2b') Economia de energia: encaixe dos painéis ----------
  // O PokeDeck liga a classe phx-eco (e o CSS game/eco.css). Aqui medimos os painéis (os tamanhos mudam de conta
  // pra conta e com o tamanho do quadro) e escolhemos o arranjo que preenche melhor o quadro: a caçada em cima
  // e, embaixo, Equipe e Esta Sessão lado a lado (quadro largo) ou uma embaixo da outra (quadro alto e estreito).
  function encaixarEco() {
    const html = document.documentElement;
    if (!html.classList.contains('phx-eco')) return;
    const caca = document.querySelector('.pm-now'), equipe = document.querySelector('.pm-team'), sessao = document.querySelector('.pm-run');
    const cab = document.querySelector('.header-character');
    if (cab && !cab.classList.contains('phx-eco-treinador')) cab.classList.add('phx-eco-treinador');
    const W = innerWidth, H = innerHeight, GAP = 12, BORDA = 10, SELO = 18;
    // tamanhos naturais (sem a escala): offsetWidth/offsetHeight não contam o transform
    const tam = (el) => (el && el.offsetWidth ? { w: el.offsetWidth, h: el.offsetHeight } : { w: 0, h: 0 });
    const c = tam(caca), e = tam(equipe), r = tam(sessao);
    const topo = cab ? Math.round(cab.getBoundingClientRect().bottom + 8) : BORDA;
    const livreW = W - 2 * BORDA, livreH = H - topo - BORDA - SELO;
    const temC = c.h > 0, temE = e.h > 0, temR = r.h > 0;
    const baixo = [temE && e, temR && r].filter(Boolean);
    // arranjo lado a lado
    const ladoW = Math.max(c.w, baixo.reduce((t, p) => t + p.w, 0) + GAP * Math.max(0, baixo.length - 1));
    const ladoH = (temC ? c.h + GAP : 0) + Math.max(0, ...baixo.map((p) => p.h));
    // arranjo em coluna
    const colW = Math.max(c.w, ...baixo.map((p) => p.w), 1);
    const colH = (temC ? c.h + GAP : 0) + baixo.reduce((t, p) => t + p.h, 0) + GAP * Math.max(0, baixo.length - 1);
    const escala = (w, h) => Math.min(livreW / Math.max(w, 1), livreH / Math.max(h, 1));
    const sLado = escala(ladoW, ladoH), sCol = escala(colW, colH);
    const lado = sLado >= sCol;
    // teto: o tamanho escolhido em Ajustes, na tela (a página pode estar com zoom, então dividimos por ele)
    const zoom = (webFrame.getZoomFactor && webFrame.getZoomFactor()) || 1;
    const teto = (Number(html.dataset.phxEcoMax) || 0.9) / zoom;
    const s = Math.max(0.35, Math.min(teto, lado ? sLado : sCol));
    const bw = (lado ? ladoW : colW) * s, bh = (lado ? ladoH : colH) * s;
    const x0 = Math.round((W - bw) / 2), y0 = Math.round(topo + Math.max(0, (livreH - bh) / 2));
    const px = (n) => Math.round(n) + 'px';
    const vars = { '--eco-s': String(Math.round(s * 1000) / 1000), '--eco-st': String(Math.min(1, Math.max(0.6, s))) };
    let y = y0;
    if (temC) { vars['--eco-now-x'] = px((W - c.w * s) / 2); vars['--eco-now-y'] = px(y); y += (c.h + GAP) * s; }
    if (lado) {
      const larg = (baixo.reduce((t, p) => t + p.w, 0) + GAP * Math.max(0, baixo.length - 1)) * s;
      let x = (W - larg) / 2;
      if (temE) { vars['--eco-team-x'] = px(x); vars['--eco-team-y'] = px(y); x += (e.w + GAP) * s; }
      if (temR) { vars['--eco-run-x'] = px(x); vars['--eco-run-y'] = px(y); }
    } else {
      if (temE) { vars['--eco-team-x'] = px((W - e.w * s) / 2); vars['--eco-team-y'] = px(y); y += (e.h + GAP) * s; }
      if (temR) { vars['--eco-run-x'] = px((W - r.w * s) / 2); vars['--eco-run-y'] = px(y); }
    }
    for (const [k, v] of Object.entries(vars)) if (html.style.getPropertyValue(k) !== v) html.style.setProperty(k, v);
  }

  // ---------- 2b'') 🎯 Sniper: leitura e compra pelo painel do Mercado do jogo ----------
  // O PokeDeck pede (sniper:buscar / sniper:comprar) e a página responde em game:sniper:resposta.
  // Tudo é feito pelo painel do Mercado do próprio jogo, com os mesmos passos de uma pessoa:
  //   buscar: abre o Mercado (botão "Mercado"), escreve o pokémon na busca, clica em "Ver ofertas" (ou em
  //           "Atualizar" se já estiver nele) e lê os anúncios na tela (.mk-offer: tier, shiny, nível, preço).
  //   comprar: acha o anúncio pelo id, confere de novo pokémon, tier, shiny e preço, clica em "Comprar", confere
  //           o texto da confirmação e clica em "Confirmar". Deu certo se o saldo caiu o preço do anúncio.
  // Só anúncios em PokeGold. A página nunca compra sozinha: só quando o PokeDeck pede, depois das travas dele.
  const sn = {
    norm: (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''),
    dorme: (ms) => new Promise((r) => setTimeout(r, ms)),
    async ate(fn, ms, passo = 250) { const fim = Date.now() + ms; while (Date.now() < fim) { const v = fn(); if (v) return v; await sn.dorme(passo); } return fn(); },
    saldo() {
      // O número que o próprio jogo atualiza no cabeçalho. (O saldo da janela do Mercado fica parado quando ela
      // está fechada, e o .pm-gold-count é só a animação por cima.)
      const el = document.querySelector('#header-gold .header-gold-count:not(.pm-gold-count)') || document.querySelector('.header-gold-count:not(.pm-gold-count)') || document.querySelector('.header-gold-count');
      const n = el ? Number(String(el.textContent).replace(/\D/g, '')) : NaN;
      return Number.isFinite(n) && el && /\d/.test(el.textContent) ? n : NaN;
    },
    // A janela do Mercado fica no DOM mesmo fechada: só conta se estiver na tela.
    painel: () => [...document.querySelectorAll('.mk-top')].find((e) => e.offsetParent),
    janela: () => { const p = sn.painel(); return p && p.closest('.poke-window'); },
    fecharTimer: null,
    // Fecha o Mercado depois de olhar, pra não ficar cobrindo a caçada (só se fui eu que abri).
    fecharDepois(ms) {
      clearTimeout(sn.fecharTimer);
      sn.fecharTimer = setTimeout(() => {
        if (snOcupado || !sn.abriEu) return;
        const x = sn.janela() && sn.janela().querySelector('.poke-close'); if (x) x.click();
        sn.abriEu = false;
      }, ms);
    },
    abriEu: false,
    async abrirMercado() {
      if (sn.painel()) return true;
      const b = [...document.querySelectorAll('button, a')].find((x) => /^mercado$/i.test((x.innerText || '').trim()));
      if (!b) return false;
      b.click();
      sn.abriEu = true;
      return !!(await sn.ate(() => sn.painel() && document.querySelector('[data-op="mk-search"]'), 8000));
    },
    linhas(sp) {
      return [...document.querySelectorAll('.mk-offer')].map((row) => {
        const b = row.querySelector('[data-op="mk-buy"]');
        const d = b ? b.dataset : {};
        const t = row.querySelector('.poke-tier');
        return { row, b, id: d.id ? Number(d.id) : null, sp: d.sp || '', price: Number(d.price), cur: d.cur || '', lv: d.lv ? Number(d.lv) : null,
          tier: t ? t.textContent.trim().toUpperCase() : '', shiny: row.classList.contains('shiny'), mine: !b };
      }).filter((x) => !sp || sn.norm(x.sp) === sn.norm(sp) || x.mine);
    },
    // Espécies que aparecem na vitrine do Mercado agora (o seletor do PokeDeck mostra primeiro).
    vitrine: () => [...new Set([...document.querySelectorAll('[data-op="mk-offers"]')].map((x) => x.dataset.sp).filter(Boolean))],
    async verOfertas(sp, nome) {
      const alvo = sn.norm(sp);
      const jaNele = sn.linhas(sp).some((x) => x.b);
      if (jaNele) { // já está nas ofertas deste pokémon: só atualiza
        const r = document.querySelector('[data-op="mk-refresh"]'); if (r && !r.disabled) r.click();
        await sn.dorme(2500);
        return true;
      }
      const busca = document.querySelector('[data-op="mk-search"]');
      if (busca) { busca.focus(); busca.value = nome || sp; busca.dispatchEvent(new Event('input', { bubbles: true })); }
      const card = await sn.ate(() => [...document.querySelectorAll('[data-op="mk-offers"]')].find((x) => sn.norm(x.dataset.sp) === alvo), 8000);
      if (!card) return false; // ninguém anunciando esse pokémon agora
      card.click();
      await sn.ate(() => sn.linhas(sp).some((x) => x.b), 8000);
      await sn.dorme(800); // o jogo pede as duas moedas: espera chegar tudo
      return true;
    },
  };
  var snOcupado = false;

  // ---- Por trás da tela: a conexão do próprio jogo ----
  // Este trecho roda no mundo da página. Ele acha, nos arquivos que o jogo já carregou, o serviço da conexão
  // (a classe com resolveServerUrl/send) e a função de tier do jogo. Guarda a instância na próxima mensagem
  // que o jogo mandar (o ping) e devolve o send original. Depois pede a lista com a mesma mensagem que a tela
  // do Mercado manda ({type:"poke-action", action:{op:"mk-list", sp, shiny, sort:"price", page:0}}), codificada
  // pelo próprio jogo, e lê a resposta já decodificada (poke-event com q e rows). Nada aparece na tela.
  // Compra: a mesma mensagem do botão Confirmar ({op:"mk-buy", id, price}).
  function snGancho() {
    const MARCA = Symbol.for('pokedeck.sniper.gancho');
    if (window[MARCA]) return;
    window[MARCA] = true;
    let inst = null, tierFn = null, achando = null, erro = '';
    const esperas = new Map(); // chave da consulta -> [resolve]
    const eventos = []; // poke-event recentes (pra ver o resultado da compra)
    const chave = (q) => `${q.sp}|${q.shiny ? 1 : 0}|${q.sort}|${q.page}|${q.tier ?? ''}|${q.cur ?? ''}`;
    const responder = (d) => document.dispatchEvent(new CustomEvent('pokedeck:sn:r', { detail: JSON.stringify(d) }));
    function escutar(o) {
      o.messages$.subscribe((m) => {
        if (!m || m.type !== 'poke-event' || !m.event) return;
        const ev = m.event;
        if (ev.q && Array.isArray(ev.rows)) { const k = chave(ev.q), fs = esperas.get(k); if (fs) { esperas.delete(k); fs.forEach((fn) => fn(ev)); } return; }
        eventos.push({ em: Date.now(), kind: String(ev.kind || ''), txt: JSON.stringify(ev).slice(0, 300) });
        if (eventos.length > 30) eventos.shift();
      });
    }
    function achar() {
      if (achando) return achando;
      achando = (async () => {
        const urls = [...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin) && /\.js(\?|$)/.test(u)))];
        let cls = null;
        for (const u of urls) {
          if (cls && tierFn) break;
          let txt = ''; try { txt = await (await fetch(u, { cache: 'force-cache' })).text(); } catch { continue; }
          const ehSocket = !cls && txt.includes('resolveServerUrl') && txt.includes('messages$');
          const ehDados = !tierFn && txt.includes('dex:1,name:"Bulbasaur"');
          if (!ehSocket && !ehDados) continue;
          const mod = await import(u);
          for (const v of Object.values(mod)) {
            if (typeof v !== 'function') continue;
            if (ehSocket && v.prototype && typeof v.prototype.resolveServerUrl === 'function' && typeof v.prototype.send === 'function') cls = v;
            if (ehDados && /^function \w+\((\w)\)\{return \1\?\.iv\?\w+\(\1\)\.tier:null\}$/.test(String(v))) tierFn = v;
          }
        }
        if (!cls || !tierFn) { erro = !cls ? 'não achei a conexão do jogo' : 'não achei o tier do jogo'; achando = null; return; }
        if (inst) return;
        const original = cls.prototype.send;
        await new Promise((ok) => {
          cls.prototype.send = function (m) { if (!inst) { inst = this; cls.prototype.send = original; escutar(this); ok(); } return original.apply(this, arguments); };
          setTimeout(() => { if (!inst) { cls.prototype.send = original; erro = 'o jogo não mandou nada pela conexão'; achando = null; } ok(); }, 90000);
        });
      })();
      return achando;
    }
    // Uma consulta. O jogo espera pelo menos 330 ms entre consultas e, sem resposta em 5 s, tenta de novo (até 2
    // vezes): aqui é igual, com 0,4 s entre consultas e 6 s de espera.
    let ultimaQ = 0;
    const ESPACO_MS = 400, ESPERA_MS = 6000, TENTATIVAS = 3;
    async function listar1(q) {
      const falta = ultimaQ + ESPACO_MS - Date.now();
      if (falta > 0) await new Promise((r) => setTimeout(r, falta));
      ultimaQ = Date.now();
      return new Promise((ok) => {
        const k = chave(q);
        const fim = (ev) => { clearTimeout(t); ok(ev); };
        const t = setTimeout(() => { esperas.set(k, (esperas.get(k) || []).filter((fn) => fn !== fim)); ok(null); }, ESPERA_MS);
        esperas.set(k, [...(esperas.get(k) || []), fim]);
        inst.send({ type: 'poke-action', action: { op: 'mk-list', ...q } });
      });
    }
    async function listar(q) {
      for (let i = 1; i <= TENTATIVAS; i++) {
        if (!inst.connected) return { erro: 'a conexão do jogo caiu' };
        const ev = await listar1(q);
        if (ev) return { ev, tentativas: i };
      }
      return { erro: `o jogo não respondeu a lista (${TENTATIVAS} tentativas, ${ESPERA_MS / 1000} s cada)` };
    }
    const linha = (r) => ({ id: Number(r.id), sp: String(r.sp || ''), price: Number(r.price), cur: r.cur ? String(r.cur) : '', lv: r.lv ? Number(r.lv) : null, tier: tierFn(r) || '', shiny: !!r.sh, mine: !!r.mine });
    document.addEventListener('pokedeck:sn:q', async (e) => {
      let p; try { p = JSON.parse(e.detail); } catch { return; }
      try {
        if (p.op === 'pronto') { await achar(); return responder({ n: p.n, ok: !!(inst && tierFn), erro }); }
        if (!inst || !tierFn || !inst.connected) return responder({ n: p.n, repetir: true, erro: !inst ? (erro || 'ainda ligando') : !inst.connected ? 'a conexão do jogo caiu' : erro });
        if (p.op === 'listar') {
          const r = await listar({ sp: p.sp, shiny: !!p.shiny, sort: p.sort === 'new' ? 'new' : 'price', page: 0 });
          if (r.erro) return responder({ n: p.n, erro: r.erro, repetir: true });
          return responder({ n: p.n, rows: r.ev.rows.filter((x) => !x.good).map(linha), tentativas: r.tentativas });
        }
        if (p.op === 'comprar') {
          const desde = Date.now();
          inst.send({ type: 'poke-action', action: { op: 'mk-buy', id: Number(p.id), price: Number(p.price) } });
          return responder({ n: p.n, desde });
        }
        if (p.op === 'eventos') return responder({ n: p.n, eventos: eventos.filter((x) => x.em >= Number(p.desde || 0)) });
      } catch (err) { responder({ n: p.n, erro: String((err && err.message) || err).slice(0, 120) }); }
    });
  }
  let snGanchoPosto = false, snSeq = 0, snUltima = null;
  // Alvo "✱ Qualquer pokémon" (sp "*"): a mesma consulta que a vitrine do Mercado faz ao abrir, sem espécie e com
  // os anúncios mais novos primeiro ({sp:"", shiny:false, sort:"new", page:0}). Uma consulta só pra todas as espécies.
  const snConsulta = (sp, soShiny) => (sp === '*' ? { sp: '', shiny: false, sort: 'new' } : { sp, shiny: !!soShiny });
  function snFundo(op, d, ms = 15000) {
    if (!snGanchoPosto) { snGanchoPosto = true; webFrame.executeJavaScript('(' + snGancho.toString() + ')()').catch(() => { snGanchoPosto = false; }); }
    return new Promise((ok) => {
      const n = ++snSeq;
      const h = (e) => { let r; try { r = JSON.parse(e.detail); } catch { return; } if (r.n !== n) return; document.removeEventListener('pokedeck:sn:r', h); clearTimeout(t); ok(r); };
      const t = setTimeout(() => { document.removeEventListener('pokedeck:sn:r', h); ok({ erro: 'sem resposta da página' }); }, ms);
      document.addEventListener('pokedeck:sn:r', h);
      setTimeout(() => document.dispatchEvent(new CustomEvent('pokedeck:sn:q', { detail: JSON.stringify({ n, op, ...d }) })), 50);
    });
  }
  // O Mercado aberto na tela: não consulta por trás pra não bagunçar o que você está vendo.
  const snMercadoNaTela = () => !!sn.painel();
  async function snFundoPronto() { const r = await snFundo('pronto', {}, 100000); return r && r.ok ? '' : (r && r.erro) || 'sem resposta'; }
  const snResponder = (n, r) => ipcRenderer.send('game:sniper:resposta', { n, ...r });
  ipcRenderer.on('sniper:buscar', async (_e, q) => {
    if (snOcupado) return snResponder(q.n, { erro: 'ocupado' });
    snOcupado = true;
    try {
      if (snMercadoNaTela()) return snResponder(q.n, { erro: 'o Mercado está aberto na tela: olho na próxima' });
      const falta = await snFundoPronto();
      if (!falta) {
        const r = await snFundo('listar', snConsulta(q.sp, q.shiny === 'sim'), 40000);
        if (r.erro) return snResponder(q.n, { erro: r.erro });
        snUltima = { em: Date.now(), rows: r.rows };
        return snResponder(q.n, { rows: r.rows.filter((x) => x.cur === ''), saldo: sn.saldo(), modo: 'fundo' });
      }
      if (!q.telaOk) return snResponder(q.n, { erro: 'não consegui ler o Mercado por trás (' + falta + ')' });
      if (!(await sn.abrirMercado())) return snResponder(q.n, { erro: 'não achei o botão do Mercado' });
      await sn.ate(() => sn.vitrine().length, 3000);
      const vistos = sn.vitrine();
      const tem = await sn.verOfertas(q.sp, q.nome);
      const rows = tem ? sn.linhas(q.sp).filter((x) => x.cur === '').map(({ row, b, ...x }) => x) : [];
      snResponder(q.n, { rows, vistos, saldo: sn.saldo() });
    } catch (e) { snResponder(q.n, { erro: String((e && e.message) || e).slice(0, 120) }); }
    finally { snOcupado = false; sn.fecharDepois(8000); }
  });
  // Lista de pokémon do jogo, lida dos arquivos que esta página já carregou (vêm do cache, sem falar com o Mercado).
  ipcRenderer.on('sniper:especies', async (_e, q) => {
    try {
      const urls = [...new Set(performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin) && /\.js(\?|$)/.test(u)))];
      const re = /\{id:"([a-z0-9_]+)",dex:(\d+),name:"((?:[^"\\]|\\.)+)"/g;
      for (const u of urls) {
        const txt = await (await fetch(u, { cache: 'force-cache' })).text();
        if (!txt.includes('dex:1,name:"Bulbasaur"')) continue;
        const lista = []; let m;
        while ((m = re.exec(txt))) { try { lista.push([m[1], Number(m[2]), JSON.parse('"' + m[3] + '"')]); } catch {} }
        return snResponder(q.n, { lista });
      }
      snResponder(q.n, { lista: null });
    } catch (e) { snResponder(q.n, { lista: null, erro: String((e && e.message) || e).slice(0, 120) }); }
  });
  ipcRenderer.on('sniper:comprar', async (_e, q) => {
    if (snOcupado) return snResponder(q.n, { ok: false, repetir: true, motivo: 'a página estava ocupada' });
    snOcupado = true;
    try {
      if (q.modo === 'fundo') {
        // Lista com menos de 3 s: compra direto (o pedido de compra leva o preço, e o jogo recusa se mudou).
        // Mais velha que isso: pede a lista de novo e confere. Sem conferência não compra.
        let r, conferiu = false;
        if (snUltima && Date.now() - snUltima.em < 3000 && snUltima.rows.some((l) => l.id === Number(q.id))) r = { rows: snUltima.rows };
        else {
          r = await snFundo('listar', snConsulta(q.alvoSp || q.sp, q.soShiny), 40000); conferiu = true;
          if (r.erro) return snResponder(q.n, { ok: false, repetir: true, motivo: 'não deu pra conferir o anúncio antes de comprar: ' + r.erro });
        }
        snUltima = null;
        const x = (r.rows || []).find((l) => l.id === Number(q.id));
        if (!x) return snResponder(q.n, { ok: false, motivo: 'o anúncio sumiu' });
        if (x.price !== Number(q.price) || x.cur !== '' || x.mine || x.tier !== String(q.tier || '').toUpperCase() || x.shiny !== !!q.shiny || sn.norm(x.sp) !== sn.norm(q.sp)) {
          return snResponder(q.n, { ok: false, motivo: 'o anúncio mudou (preço, tier ou shiny)' });
        }
        const antes = sn.saldo();
        if (!Number.isFinite(antes)) return snResponder(q.n, { ok: false, motivo: 'não consegui ler o saldo' });
        if (antes - x.price < Number(q.reserva || 0)) return snResponder(q.n, { ok: false, motivo: 'o saldo ficaria abaixo da reserva' });
        const c = await snFundo('comprar', { id: x.id, price: x.price });
        const depois = await sn.ate(() => { const v = sn.saldo(); return Number.isFinite(v) && antes - v >= x.price * 0.99 ? v : 0; }, 8000, 150);
        if (depois) return snResponder(q.n, { ok: true, saldo: depois, conferiu });
        const de = await snFundo('listar', snConsulta(q.alvoSp || q.sp, q.soShiny), 40000);
        const aindaLa = !de.erro && (de.rows || []).some((l) => l.id === x.id);
        const evs = await snFundo('eventos', { desde: c && c.desde });
        const ev = ((evs && evs.eventos) || []).map((e) => e.kind).filter(Boolean).join(', ');
        return snResponder(q.n, { ok: false, motivo: aindaLa ? 'o jogo não confirmou a compra' + (ev ? ' (' + ev + ')' : '') : 'alguém comprou antes' });
      }
      const x = sn.linhas(q.sp).find((l) => l.id === Number(q.id));
      if (!x || !x.b) return snResponder(q.n, { ok: false, motivo: 'o anúncio sumiu' });
      if (x.price !== Number(q.price) || x.cur !== '' || x.tier !== String(q.tier || '').toUpperCase() || x.shiny !== !!q.shiny || sn.norm(x.sp) !== sn.norm(q.sp)) {
        return snResponder(q.n, { ok: false, motivo: 'o anúncio mudou (preço, tier ou shiny)' });
      }
      const antes = sn.saldo();
      if (!Number.isFinite(antes)) return snResponder(q.n, { ok: false, motivo: 'não consegui ler o saldo' });
      x.b.click();
      const ask = await sn.ate(() => document.querySelector('.pm-ask'), 4000);
      const texto = ask ? (ask.querySelector('.pm-ask-text') || ask).textContent : '';
      const precoTxt = Number(String(texto).replace(/\D/g, '').slice(-String(q.price).length));
      const sim = ask && ask.querySelector('[data-ask="yes"]');
      if (!sim || precoTxt !== Number(q.price)) { // a confirmação não bate: cancela e não compra
        const nao = ask && ask.querySelector('[data-ask="no"], .poke-close'); if (nao) nao.click();
        return snResponder(q.n, { ok: false, motivo: 'a confirmação do jogo não bateu com o anúncio' });
      }
      sim.click();
      const depois = await sn.ate(() => { const v = sn.saldo(); return Number.isFinite(v) && antes - v >= Number(q.price) * 0.99 ? v : 0; }, 10000, 400);
      if (depois) return snResponder(q.n, { ok: true, saldo: depois });
      const aindaLa = sn.linhas(q.sp).some((l) => l.id === Number(q.id) && l.b);
      snResponder(q.n, { ok: false, motivo: aindaLa ? 'o jogo não confirmou a compra' : 'alguém comprou antes' });
    } catch (e) { snResponder(q.n, { ok: false, motivo: String((e && e.message) || e).slice(0, 120) }); }
    finally { snOcupado = false; sn.fecharDepois(3000); }
  });

  // ---------- 2c) Voltar pro jogo sozinho ----------
  // Quando a conexão cai, o Pokehunt volta para a página inicial; para entrar de novo basta clicar em
  // "Jogar grátis" (lá em cima) e depois em "Continuar". O PokeDeck faz esses dois cliques, e só eles:
  // só fora do jogo, só numa conta que já jogou aqui, e nunca digita nada. Se aparecer a tela de login
  // (o login venceu de verdade), ele avisa e para.
  const textoDe = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const botao = (...textos) => [...document.querySelectorAll('a, button, [role=button]')]
    .find((el) => isVisible(el) && !el.disabled && textos.includes(textoDe(el)));
  const jaJogou = () => { try { return Object.keys(localStorage).some((k) => k.startsWith('pokemu-liberados:')); } catch { return false; } };
  let foraDesde = null, etapa = null, tentativas = 0, avisouLogin = false;
  async function voltarProJogo() {
    if (findChip()) { foraDesde = null; etapa = null; tentativas = 0; avisouLogin = false; return; } // no jogo
    if (!jaJogou()) return;
    const ops = await ipcRenderer.invoke('game:opcoes').catch(() => null);
    if (!ops || !ops.reconectar) return;
    if (foraDesde === null) { foraDesde = Date.now(); return; }
    if (Date.now() - foraDesde < 8000) return; // dá um tempo para o próprio jogo se reconectar
    if (etapa === null) {
      if (tentativas >= 5) return; // 5 tentativas sem sucesso: deixa como está (o aviso de conta fora do jogo cuida)
      const jogar = botao('jogar grátis', 'play free', 'jogar agora, é grátis', "play now, it's free");
      if (!jogar) return;
      tentativas++; etapa = { em: Date.now() };
      jogar.click();
      return;
    }
    // O "Continuar" é um cartão com o treinador: "CONTINUAR · TREINADOR <nick> · NÍVEL 3 · JOGAR".
    // Só clica se o treinador do cartão é o desta conta (o nick que o jogo guardou aqui).
    const nicks = (() => { try { return Object.keys(localStorage).filter((k) => k.startsWith('pokemu-liberados:')).map((k) => chave(k.slice(17))); } catch { return []; } })();
    const continuar = [...document.querySelectorAll('.pt-continue, .pt-menu-item, a, button, [role=button]')]
      .find((el) => isVisible(el) && !el.disabled && /^(continuar|continue)/.test(textoDe(el)) && (!nicks.length || nicks.some((n) => chave(el.textContent).includes(n))));
    if (continuar) { continuar.click(); etapa = null; foraDesde = Date.now(); ipcRenderer.send('game:reconectou', { tentativa: tentativas }); return; }
    const pedeLogin = document.querySelector('input[type=password]');
    if (pedeLogin && !avisouLogin) { avisouLogin = true; tentativas = 5; ipcRenderer.send('game:precisaLogin'); }
    if (Date.now() - etapa.em > 20000) etapa = null; // o "Continuar" não apareceu: tenta de novo depois
  }

  // ---------- 3) Leitura para o app ----------
  function enviarLeitura() {
    const chip = findChip(), tr = lerTreinador(chip), sessao = lerSessao(), poke = pokemonEmCampo(), local = localAtual();
    ipcRenderer.send('game:leitura', {
      logado: !!chip,
      nick: tr.nick, nivel: tr.nivel, retrato: tr.retrato,
      xpFaltam: eta.faltam, xphMedido: eta.medido ? Math.round(eta.medido) : null, xphPainel: sessao ? Math.round(sessao.xph) : null,
      sessaoMin: sessao ? sessao.minutos : null, etaMs: eta.ms !== null ? Math.round(eta.ms) : null, etaAprox: eta.aprox,
      eta: eta.ms !== null ? fmtDuration(eta.ms) : null, etaHora: eta.ms ? fmtClock(eta.ms) : null,
      local, pokemon: poke, url: location.pathname,
    });
  }

  // ---------- Laços ----------
  function iniciar() {
    let agendado = false;
    new MutationObserver(() => {
      if (!carregado || agendado) return;
      agendado = true;
      queueMicrotask(() => { agendado = false; mostrarNaSessao(); mostrarNosCartoes(); });
    }).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(() => { try { tickEta(); } catch {} }, 1000);
    setInterval(() => { try { vigiarShiny(); } catch {} }, 1000);
    setInterval(() => { voltarProJogo().catch(() => {}); }, 2000);
    setInterval(() => { if (!carregado) return; try { registrar(); mostrarNosCartoes(); mostrarNaSessao(); } catch {} }, 2000);
    setInterval(() => { try { enviarLeitura(); } catch {} }, 5000);
    setInterval(() => { try { encaixarEco(); } catch {} }, 1000);
    setTimeout(() => { try { enviarLeitura(); } catch {} }, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
})();
