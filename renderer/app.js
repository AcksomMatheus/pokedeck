// PokeDeck — a tela do app.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : Math.round(n).toLocaleString('pt-BR'));
const imgOk = (u) => /^(https?:|data:image\/)/.test(u || '');
const chave = (nome) => (nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function fmtHoras(ms) {
  const min = Math.floor((ms || 0) / 60000);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}min`;
}
const fmtData = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

let state = null;
let recordes = {};
let page = 'home';
let ordem = { col: 'xph', dir: -1 };

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ---------- Navegação ----------
function irPara(p) {
  page = p;
  document.querySelectorAll('.nav').forEach((b) => b.classList.toggle('on', b.dataset.page === p));
  document.querySelectorAll('.page').forEach((s) => s.classList.toggle('on', s.id === `page-${p}`));
  render();
  syncView();
}
document.querySelectorAll('.nav[data-page]').forEach((b) => b.addEventListener('click', () => irPara(b.dataset.page)));

// A página do jogo é desenhada pelo app por cima da área #game-area.
// Na tela dividida, cada conta ganha uma célula: uma faixa com o nome (desenhada aqui) e o jogo logo abaixo.
const CAB = 30, GAP = 6;
const emGrade = () => !!(state && state.grade && state.accounts.length > 1);
const emDestaque = () => emGrade() && state.gradeModo === 'destaque';
function celulas(r) {
  const n = state.accounts.length;
  if (emDestaque()) {
    // A conta em destaque ocupa ~75% da largura e a altura toda; as outras ficam empilhadas na coluna da direita.
    const grande = state.accounts.find((a) => a.id === state.destaque) || state.accounts[0];
    const outras = state.accounts.filter((a) => a !== grande);
    const wG = Math.round((r.width - GAP) * 0.75), wP = r.width - GAP - wG;
    const hP = (r.height - GAP * (outras.length - 1)) / outras.length;
    return [{ a: grande, x: 0, y: 0, w: wG, h: r.height, grande: true }, ...outras.map((a, i) => ({ a, x: wG + GAP, y: i * (hP + GAP), w: wP, h: hP }))];
  }
  const cols = n <= 2 ? n : n === 3 ? (r.width >= 1500 ? 3 : 2) : 2;
  const rows = Math.ceil(n / cols);
  const w = (r.width - GAP * (cols - 1)) / cols, h = (r.height - GAP * (rows - 1)) / rows;
  return state.accounts.map((a, i) => {
    const x = (i % cols) * (w + GAP), y = Math.floor(i / cols) * (h + GAP);
    return { a, x, y, w, h };
  });
}
function syncView() {
  const area = $('#game-area');
  const r = area.getBoundingClientRect();
  const cells = page === 'jogo' && emGrade()
    ? celulas(r).map((c) => ({ id: c.a.id, rect: { x: r.left + c.x, y: r.top + c.y + CAB, width: c.w, height: c.h - CAB } }))
    : null;
  window.deck.invoke('deck:view', page === 'jogo', { x: r.left, y: r.top, width: r.width, height: r.height }, cells);
}
function renderGrade() {
  const area = $('#game-area');
  area.classList.toggle('grade', emGrade());
  if (!emGrade()) { if (area.dataset.modo !== 'uma') { area.dataset.modo = 'uma'; area.innerHTML = '<p class="dim">Carregando o jogo...</p>'; } return; }
  area.dataset.modo = 'grade';
  const r = area.getBoundingClientRect();
  area.innerHTML = celulas(r).map(({ a, x, y, w, h, grande }) => {
    const l = a.leitura || {};
    const [cls] = statusConta(a.leitura);
    return `<div class="cel${emDestaque() && !grande ? ' pequena' : ''}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">
      <div class="cel-cab"><i class="dot ${cls === 'ok' ? 'ok' : cls === 'bad' ? 'bad' : ''}"></i>${state.principal === a.id ? '<span class="estrela on">★</span>' : ''}
        <b>${esc(a.name)}</b><span class="dim">${l.nivel ? `Nv ${esc(l.nivel)}` : ''}${l.local ? ` · ${esc(l.local)}` : ''}</span>
        ${memTag(a)}<span class="t-eta">${avisoCarga(a) ? avisoCarga(a) : l.eta ? `⏱${l.etaAprox ? '~' : ''}${esc(l.eta)}` : ''}</span>
        <button class="icon-btn mini" data-limpar="${esc(a.id)}" title="🧹 Limpar memória: limpa o cache e recarrega esta conta. O login continua e ela volta a caçar sozinha.">🧹</button>
        <button class="icon-btn mini" data-reload="${esc(a.id)}" title="Recarregar a página desta conta (o login continua salvo). F5 ou Ctrl+R também recarregam a conta clicada.">⟳</button>
        <button class="icon-btn mini${a.eco ? ' on' : ''}" data-eco="${esc(a.id)}" title="${a.eco ? 'Desligar a Economia de energia' : 'Economia de energia: só Equipe, Esta Sessão e a caçada'}">🔋</button>
        <button class="icon-btn mini" data-mute="${esc(a.id)}" title="${a.muted ? 'Ligar o som' : 'Tirar o som'}">${a.muted ? '🔇' : '🔊'}</button>
        ${emDestaque() && !grande ? `<button class="icon-btn mini" data-grande="${esc(a.id)}" title="Pôr esta conta no lugar grande">⇱</button>` : ''}<button class="icon-btn mini" data-so="${esc(a.id)}" title="Ver só esta conta">⤢</button></div>
    </div>`;
  }).join('');
  area.querySelectorAll('[data-so]').forEach((b) => b.addEventListener('click', async () => { await window.deck.invoke('deck:select', b.dataset.so); act('deck:settings', { grade: false }); }));
  area.querySelectorAll('[data-grande]').forEach((b) => b.addEventListener('click', () => act('deck:destaque', b.dataset.grande)));
  area.querySelectorAll('[data-limpar]').forEach((b) => b.addEventListener('click', () => act('deck:limpar', b.dataset.limpar)));
  area.querySelectorAll('[data-reload]').forEach((b) => b.addEventListener('click', () => act('deck:reload', b.dataset.reload)));
  area.querySelectorAll('[data-eco]').forEach((b) => b.addEventListener('click', () => { const a = state.accounts.find((x) => x.id === b.dataset.eco); if (a) act('deck:eco', a.id, !a.eco); }));
  area.querySelectorAll('[data-mute]').forEach((b) => b.addEventListener('click', () => { const a = state.accounts.find((x) => x.id === b.dataset.mute); if (a) act('deck:mute', a.id, !a.muted); }));
}
new ResizeObserver(() => { if (page === 'jogo') renderGrade(); syncView(); }).observe($('#game-area'));
window.addEventListener('resize', syncView);

// ---------- Estado ----------
async function refresh(s) { state = s || (await window.deck.invoke('deck:state')); render(); }
window.deck.on('deck:state', (s) => refresh(s));
window.deck.on('deck:leitura', ({ id, leitura }) => {
  const a = state && state.accounts.find((x) => x.id === id);
  if (!a) return;
  a.leitura = leitura;
  if (/^Conta \d+$/.test(a.name) && leitura.nick) a.name = leitura.nick;
  renderVivo();
});
window.deck.on('deck:recordes', (r) => { recordes = r || {}; renderVivo(); if (page === 'recordes') renderRecordes(); });

const act = async (ch, ...args) => { state = await window.deck.invoke(ch, ...args); render(); };

// ---------- Início ----------
function statusConta(l) {
  if (!l) return ['', 'abrindo...'];
  if (Date.now() - (l.em || 0) > 60000) return ['bad', 'sem resposta'];
  if (!l.logado) return ['warn', 'fora do jogo'];
  if (l.local) return ['ok', 'caçando'];
  return ['ok', 'no jogo'];
}
const taxa = (pegos, vistos) => vistos ? ` · ${Math.round((pegos / vistos) * 100)}%` : '';
const vistoPego = (v, p) => `${nf(v)} visto${v === 1 ? '' : 's'} · ${nf(p)} pego${p === 1 ? '' : 's'}`;
function linhaShiny(a) {
  const s = a.shinys || {};
  const tem = s.hojeVistos || s.hojePegos;
  const dica = `Shinys que apareceram pra esta conta (pela aba Sistema do chat) e os que ela capturou.\nHoje: ${vistoPego(s.hojeVistos || 0, s.hojePegos || 0)}${taxa(s.hojePegos, s.hojeVistos)}\nEsta semana: ${vistoPego(s.semanaVistos || 0, s.semanaPegos || 0)}${taxa(s.semanaPegos, s.semanaVistos)}`;
  return `<div class="shiny-line${s.hojePegos ? ' pegou' : ''}" title="${esc(dica)}">✦ hoje: ${vistoPego(s.hojeVistos || 0, s.hojePegos || 0)}<span class="dim"> · semana: ${nf(s.semanaPegos || 0)} de ${nf(s.semanaVistos || 0)}</span></div>`;
}
function cardConta(a) {
  const l = a.leitura || {};
  const [cls, txt] = statusConta(a.leitura);
  const rec = l.local ? recordes[`${a.id}|${chave(l.local)}`] : null;
  const xph = l.xphMedido || l.xphPainel;
  let recHtml = '';
  if (rec) {
    const bate = l.xphPainel && l.sessaoMin >= 5 && l.xphPainel >= rec.xph;
    recHtml = `<div class="rec-line${bate ? ' bate' : ''}">🏆 Recorde aqui: ${nf(rec.xph)} XP/h com ${esc(rec.pokemon)}${bate ? ' · você está no recorde!' : l.xphPainel ? ` · agora ${Math.round((l.xphPainel / rec.xph) * 100)}%` : ''}</div>`;
  }
  return `<div class="card acc" data-id="${esc(a.id)}">
    <div class="acc-head">
      ${imgOk(l.retrato) ? `<img src="${esc(l.retrato)}" alt="">` : '<span class="ph"></span>'}
      <div class="grow"><div class="acc-name">${esc(a.name)}</div><div class="acc-sub">${l.nivel ? `Nível ${esc(l.nivel)}` : 'Nível —'}${a.logadoDesde ? ` · logada há ${fmtHoras(Date.now() - a.logadoDesde)}` : ''}${a.memMb ? ` · <span class="mem${memAlta(a.memMb) ? ' alta' : ''}">${fmtMem(a.memMb)}</span>` : ''}${a.limpando ? ' · 🧹 limpando' : ''}</div></div>
      <button class="icon-btn estrela${state.principal === a.id ? ' on' : ''}" data-star="${esc(a.id)}" title="${state.principal === a.id ? 'Conta principal (clique para desmarcar)' : 'Marcar como conta principal'}">${state.principal === a.id ? '★' : '☆'}</button>
      <span class="pill ${cls}">${esc(txt)}</span>
    </div>
    <div class="acc-eta"><b>${l.eta ? `${l.etaAprox ? '~' : ''}${esc(l.eta)}` : '—'}</b><span class="dim">${l.etaHora ? `pro próximo nível · ${esc(l.etaHora)}` : l.logado ? 'medindo o ritmo...' : ''}</span></div>
    <div class="acc-grid">
      <div><small>XP/h</small>${nf(xph)}${l.xphMedido ? '' : l.xphPainel ? ' <span class="dim">(painel)</span>' : ''}</div>
      <div><small>Faltam</small>${nf(l.xpFaltam)} XP</div>
      <div><small>Local</small>${esc(l.local || '—')}</div>
      <div><small>Em campo</small>${l.pokemon ? `<span class="acc-poke">${imgOk(l.pokemon.img) ? `<img src="${esc(l.pokemon.img)}" alt="">` : ''}${l.pokemon.shiny ? '✦ ' : ''}${esc(l.pokemon.nome)} ${esc(l.pokemon.nivel || '')}</span>` : '—'}</div>
    </div>
    ${linhaShiny(a)}
    ${recHtml}
  </div>`;
}
function renderHome() {
  const box = $('#home-cards');
  box.innerHTML = state.accounts.map(cardConta).join('') || '<div class="empty">Nenhuma conta. Clique em + Conta.</div>';
  box.querySelectorAll('.acc').forEach((el) => el.addEventListener('click', async () => { await act('deck:select', el.dataset.id); irPara('jogo'); }));
  box.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); act('deck:principal', b.dataset.star); }));
  $('#home-add').disabled = state.accounts.length >= state.max;
  const top = Object.values(recordes).sort((a, b) => b.xph - a.xph).slice(0, 5);
  $('#home-top').innerHTML = top.length
    ? top.map((r, i) => `<div class="item"><span class="rank">${i + 1}</span>${imgOk(r.img) ? `<img src="${esc(r.img)}" alt="">` : ''}<div class="grow"><b>${esc(r.local)}</b><small>${r.shiny ? '✦ ' : ''}${esc(r.pokemon)} ${esc(r.nivel || '')}${nomeConta(r) ? ` · ${esc(nomeConta(r))}` : ''}</small></div><b style="color:var(--brand-2)">${nf(r.xph)} XP/h</b></div>`).join('')
    : '<div class="empty">Ainda sem recordes. Cace 5 min num local que ele aparece aqui.</div>';
}
$('#home-add').addEventListener('click', async () => { await act('deck:add'); irPara('jogo'); });

// ---------- Jogar ----------
let arrastando = null;
function renderTabs() {
  if (arrastando) return; // não redesenha no meio de um arraste
  const grade = emGrade();
  const tabs = state.accounts.map((a) => {
    const l = a.leitura;
    const [cls] = statusConta(l);
    const principal = state.principal === a.id;
    return `<button class="tab${(!grade && a.id === state.selected) || (emDestaque() && a.id === state.destaque) ? ' on' : ''}${principal ? ' principal' : ''}" data-id="${esc(a.id)}" draggable="${principal ? 'false' : 'true'}" title="${esc(a.name)}${principal ? ' (principal)' : ' · arraste para mudar a ordem'}"><i class="dot ${cls === 'ok' ? 'ok' : cls === 'bad' ? 'bad' : ''}"></i>${principal ? '<span class="estrela on">★</span>' : ''}<span>${esc(a.name)}</span>${l && l.eta ? `<span class="t-eta">⏱${l.etaAprox ? '~' : ''}${esc(l.eta)}</span>` : ''}</button>`;
  }).join('');
  const add = state.accounts.length < state.max ? '<button class="tab tab-add" id="tab-add" title="Adicionar conta">+ Conta</button>' : '';
  const modo = !grade ? 'uma' : emDestaque() ? 'destaque' : 'igual';
  const bm = (m, txt, dica) => `<button class="tab tab-modo${modo === m ? ' on' : ''}" data-modo="${m}" title="${dica}">${txt}</button>`;
  const div = state.accounts.length > 1 ? `<span class="tabs-fill"></span><span class="modos" id="tab-grade">${bm('uma', '▢ Uma conta', 'Uma conta por vez')}${bm('igual', '▦ Dividir tela', 'Todas as contas do mesmo tamanho')}${bm('destaque', '◧ Destaque', 'A conta principal (★) grande e as outras no canto. Clique numa conta pequena para pôr ela no lugar grande.')}</span>` : '';
  const todas = state.accounts.length > 1 ? '<button class="tab tab-modo" id="tab-limpar" title="🧹 Limpar a memória de todas: uma conta por vez, sem perder o login">🧹 Limpar todas</button><button class="tab tab-modo" id="tab-reload" title="Recarregar a página de todas as contas (os logins continuam salvos)">⟳ Recarregar todas</button>' : '';
  $('#tabs').innerHTML = tabs + add + (div ? div.replace('<span class="modos"', todas + '<span class="modos"') : '');
  const tl = $('#tab-limpar'); if (tl) tl.addEventListener('click', () => { act('deck:limpar:todas'); toast('Limpando a memória das contas, uma por vez...'); });
  const tr = $('#tab-reload'); if (tr) tr.addEventListener('click', () => { act('deck:reload:todas'); toast('Recarregando todas as contas...'); });
  $('#tabs').querySelectorAll('.tab[data-id]').forEach((b) => {
    b.addEventListener('click', async () => { if (emDestaque()) return act('deck:destaque', b.dataset.id); if (emGrade()) { await window.deck.invoke('deck:select', b.dataset.id); act('deck:settings', { grade: false }); } else act('deck:select', b.dataset.id); });
    // Arrastar para reordenar (a principal fica sempre em primeiro).
    b.addEventListener('dragstart', (e) => { arrastando = b.dataset.id; b.classList.add('arrastando'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.dataset.id); });
    b.addEventListener('dragend', () => { arrastando = null; b.classList.remove('arrastando'); $('#tabs').querySelectorAll('.alvo-antes,.alvo-depois').forEach((t) => t.classList.remove('alvo-antes', 'alvo-depois')); renderTabs(); });
    b.addEventListener('dragover', (e) => {
      if (!arrastando || arrastando === b.dataset.id) return;
      e.preventDefault();
      const r = b.getBoundingClientRect(), depois = e.clientX > r.left + r.width / 2;
      b.classList.toggle('alvo-antes', !depois); b.classList.toggle('alvo-depois', depois);
    });
    b.addEventListener('dragleave', () => b.classList.remove('alvo-antes', 'alvo-depois'));
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      const de = arrastando; if (!de || de === b.dataset.id) return;
      const r = b.getBoundingClientRect(), depois = e.clientX > r.left + r.width / 2;
      const ids = state.accounts.map((a) => a.id).filter((id) => id !== de);
      ids.splice(ids.indexOf(b.dataset.id) + (depois ? 1 : 0), 0, de);
      arrastando = null;
      act('deck:order', ids);
    });
  });
  const ad = $('#tab-add');
  if (ad) ad.addEventListener('click', async () => { await act('deck:add'); if (emGrade()) act('deck:settings', { grade: false }); });
  $('#tabs').querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => {
    const m = b.dataset.modo;
    act('deck:settings', m === 'uma' ? { grade: false } : { grade: true, gradeModo: m });
  }));
}
const ZOOMS = [0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25];
const opcoesZoom = (atual) => ZOOMS.map((z) => `<option value="${z}"${Math.abs((atual || 1) - z) < 0.01 ? ' selected' : ''}>${Math.round(z * 100)}%</option>`).join('');
// Memória da conta: "640 MB" ou "1,1 GB"; fica laranja quando passa do limite do 🧹 (Ajustes › Economia).
const fmtMem = (mb) => (mb >= 1000 ? (mb / 1024).toFixed(1).replace('.', ',') + ' GB' : Math.round(mb) + ' MB');
const memAlta = (mb) => { const lim = (state.economia && state.economia.otimizarMb) || 1200; return mb > lim; };
const memTag = (a) => (a.memMb ? `<span class="mem${memAlta(a.memMb) ? ' alta' : ''}" title="Memória que a página desta conta está usando. Acima do limite, o PokeDeck limpa sozinho (Ajustes › Economia).">${fmtMem(a.memMb)}</span>` : '');
const avisoCarga = (a) => (a.limpando === 'agora' ? '<span class="recarregando">🧹 Limpando...</span>' : a.limpando === 'fila' ? '<span class="dim">🧹 na fila</span>' : a.carregando ? '<span class="recarregando">⟳ Recarregando...</span>' : '');
function renderToolbar() {
  if (emGrade()) {
    const n = state.accounts.length;
    $('#toolbar').innerHTML = `<span class="grow" id="tb-info">${emDestaque() ? `Destaque: ${esc((state.accounts.find((a) => a.id === state.destaque) || {}).name || '')} grande e ${n - 1} no canto. ⇱ põe uma conta no lugar grande; ⤢ mostra só ela.` : `Tela dividida: ${n} contas ao mesmo tempo. Clique em ⤢ para ver só uma.`}</span>
      <label class="dim" for="tb-zoomg">Zoom</label><select id="tb-zoomg" title="${emDestaque() ? 'Zoom das contas pequenas (a grande usa o zoom dela)' : 'Zoom das contas na tela dividida'}">${opcoesZoom(state.zoomGrade)}</select>`;
    $('#tb-zoomg').onchange = (e) => act('deck:settings', { zoomGrade: Number(e.target.value) });
    return;
  }
  const a = state.accounts.find((x) => x.id === state.selected);
  if (!a) { $('#toolbar').innerHTML = '<span class="grow">Nenhuma conta.</span>'; return; }
  const l = a.leitura || {};
  const info = l.logado ? `${l.nivel ? `Nível ${l.nivel} · ` : ''}${l.local ? `${l.local} · ` : ''}${nf(l.xphMedido || l.xphPainel)} XP/h${l.eta ? ` · próximo nível em ${l.etaAprox ? '~' : ''}${l.eta}` : ''}` : 'Entre na sua conta do Pokehunt nesta aba.';
  const principal = state.principal === a.id;
  $('#toolbar').innerHTML = `
    <span class="grow" id="tb-info">${esc(info)}</span>
    <button class="icon-btn estrela${principal ? ' on' : ''}" id="tb-star" title="${principal ? 'Deixar de ser a conta principal' : 'Marcar como conta principal: fica em primeiro e abre selecionada'}">${principal ? '★' : '☆'}</button>
    <select id="tb-zoom" title="Zoom da página">${opcoesZoom(a.zoom)}</select>
    <button class="icon-btn${a.eco ? ' on' : ''}" id="tb-eco" title="${a.eco ? 'Desligar a Economia de energia (volta o jogo inteiro)' : 'Economia de energia: mostra só Equipe, Esta Sessão e a caçada, sem o mapa, e gasta menos o PC'}">🔋</button>
    <button class="icon-btn" id="tb-mute" title="${a.muted ? 'Ligar o som' : 'Tirar o som'}">${a.muted ? '🔇' : '🔊'}</button>
    <button class="btn ghost sm" id="tb-limpar" title="Limpa o cache e recarrega esta conta. O login continua e ela volta a caçar sozinha.">🧹 Limpar memória</button>
    <button class="btn ghost sm" id="tb-reload" title="Recarregar a página desta conta (o login continua salvo). Atalho: F5 ou Ctrl+R com a conta clicada.">${a.carregando ? '⟳ Recarregando...' : '⟳ Recarregar'}</button>
    <button class="btn ghost sm" id="tb-rename">Renomear</button>
    <button class="btn ghost sm" id="tb-remove">Remover</button>`;
  $('#tb-star').onclick = () => act('deck:principal', a.id);
  $('#tb-zoom').onchange = (e) => act('deck:zoom', a.id, Number(e.target.value));
  $('#tb-mute').onclick = () => act('deck:mute', a.id, !a.muted);
  $('#tb-eco').onclick = () => act('deck:eco', a.id, !a.eco);
  $('#tb-reload').onclick = () => act('deck:reload', a.id);
  $('#tb-limpar').onclick = () => act('deck:limpar', a.id);
  $('#tb-remove').onclick = () => act('deck:remove', a.id);
  $('#tb-rename').onclick = () => {
    const span = $('#tb-info');
    span.innerHTML = `<input type="text" id="tb-nome" maxlength="24" value="${esc(a.name)}">`;
    const inp = $('#tb-nome');
    inp.focus(); inp.select();
    const ok = () => act('deck:rename', a.id, inp.value);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') render(); });
    inp.addEventListener('blur', ok);
  };
}

// ---------- Recordes ----------
// Nome de agora da conta do recorde (o recorde guarda o nome da época, para conta já removida).
function nomeConta(r) {
  const a = state && state.accounts.find((x) => x.id === r.contaId);
  return a ? a.name : r.conta || '';
}
function renderRecordes() {
  const q = chave($('#rec-busca').value);
  const sel = $('#rec-conta'), filtro = sel.value;
  sel.innerHTML = `<option value="">Todas as contas</option>${state.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}`;
  sel.value = state.accounts.some((a) => a.id === filtro) ? filtro : '';
  let lista = Object.entries(recordes).map(([k, r]) => ({ k, ...r, conta: nomeConta(r) }));
  if (sel.value) lista = lista.filter((r) => r.contaId === sel.value);
  if (q) lista = lista.filter((r) => chave(`${r.local} ${r.pokemon}`).includes(q));
  const { col, dir } = ordem;
  lista.sort((a, b) => (typeof a[col] === 'number' ? (a[col] - b[col]) : String(a[col] || '').localeCompare(String(b[col] || ''), 'pt-BR')) * dir);
  const max = Math.max(1, ...lista.map((r) => r.xph));
  const th = (c, t) => `<th data-col="${c}">${t}${col === c ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
  $('#rec-tbl').innerHTML = `<thead><tr>${th('local', 'Local')}${th('xph', 'XP/h')}<th></th>${th('pokemon', 'Pokémon em campo')}${th('minutos', 'Sessão')}${th('conta', 'Conta')}${th('quando', 'Quando')}<th></th></tr></thead><tbody>${
    lista.length
      ? lista.map((r) => `<tr><td><b>${esc(r.local)}</b></td><td class="num">${nf(r.xph)}</td><td><div class="bar"><i style="width:${Math.round((r.xph / max) * 100)}%"></i></div></td>
        <td><span class="pk">${imgOk(r.img) ? `<img src="${esc(r.img)}" alt="">` : ''}${r.shiny ? '✦ ' : ''}${esc(r.pokemon)} <span class="dim">${esc(r.nivel || '')}</span></span></td>
        <td>${nf(r.minutos)} min</td><td>${esc(r.conta || '—')}</td><td class="dim">${r.quando ? fmtData(r.quando) : '—'}</td>
        <td><button class="icon-btn" data-del="${esc(r.k)}" title="Apagar este recorde">✕</button></td></tr>`).join('')
      : `<tr><td colspan="8" class="empty">${q ? 'Nada encontrado.' : 'Ainda sem recordes. Cace 5 min num local e ele aparece aqui.'}</td></tr>`
  }</tbody>`;
  $('#rec-tbl').querySelectorAll('th[data-col]').forEach((h) => h.addEventListener('click', () => {
    ordem = { col: h.dataset.col, dir: ordem.col === h.dataset.col ? -ordem.dir : (h.dataset.col === 'local' || h.dataset.col === 'pokemon' || h.dataset.col === 'conta' ? 1 : -1) };
    renderRecordes();
  }));
  $('#rec-tbl').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { recordes = await window.deck.invoke('deck:recorde:apagar', b.dataset.del); renderRecordes(); }));
}
$('#rec-busca').addEventListener('input', renderRecordes);
$('#rec-conta').addEventListener('change', renderRecordes);
$('#rec-exp').addEventListener('click', async () => { if (await window.deck.invoke('deck:recorde:exportar')) toast('Recordes salvos.'); });
$('#rec-imp').addEventListener('click', async () => {
  const r = await window.deck.invoke('deck:recorde:importar');
  if (r.erro) return toast(r.erro);
  recordes = r.recordes; renderRecordes(); toast(r.novos ? `${r.novos} recorde(s) importado(s).` : 'Nenhum recorde novo no arquivo.');
});

// ---------- Diário ----------
let diario = { dias: {} };
const diaDe = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDia = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }); };
async function carregarDiario() { diario = (await window.deck.invoke('deck:diario')) || { dias: {} }; if (page === 'diario') renderDiario(); if (page === 'wrapped') renderWrapped(); }
function somar(lista) {
  const t = { ms: 0, xp: 0, niveis: 0, locais: {} };
  for (const e of lista) { t.ms += e.ms || 0; t.xp += e.xp || 0; t.niveis += e.niveis || 0; for (const [l, ms] of Object.entries(e.locais || {})) t.locais[l] = (t.locais[l] || 0) + ms; }
  return t;
}
const topLocais = (locais, n = 3) => Object.entries(locais).sort((a, b) => b[1] - a[1]).slice(0, n);
function renderDiario() {
  const sel = $('#dia-conta'), filtro = sel.value;
  sel.innerHTML = `<option value="">Todas as contas</option>${state.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}`;
  sel.value = state.accounts.some((a) => a.id === filtro) ? filtro : '';
  const hoje = diaDe(Date.now());
  const semana = new Set([...Array(7)].map((_, i) => diaDe(Date.now() - i * 86400000)));
  const contas = state.accounts.filter((a) => !sel.value || a.id === sel.value);
  $('#dia-resumo').innerHTML = contas.map((a) => {
    const h = somar([(diario.dias[hoje] || {})[a.id]].filter(Boolean));
    const s = somar([...semana].map((d) => (diario.dias[d] || {})[a.id]).filter(Boolean));
    const loc = topLocais(s.locais, 1)[0];
    return `<div class="card">
      <div class="acc-head"><div class="grow"><div class="acc-name">${state.principal === a.id ? '<span class="estrela on">★</span> ' : ''}${esc(a.name)}</div>
        <div class="acc-sub">${a.logadoDesde ? `Logada agora há ${fmtHoras(Date.now() - a.logadoDesde)}` : 'Não está logada agora'}</div></div></div>
      <div class="acc-grid">
        <div><small>Hoje</small>${fmtHoras(h.ms)}</div><div><small>Na semana</small>${fmtHoras(s.ms)}</div>
        <div><small>XP hoje</small>${nf(h.xp)}</div><div><small>XP na semana</small>${nf(s.xp)}</div>
        <div><small>Níveis hoje</small>${nf(h.niveis)}</div><div><small>Níveis na semana</small>${nf(s.niveis)}</div>
      </div>
      ${loc ? `<div class="rec-line">Mais caçado na semana: ${esc(loc[0])} (${fmtHoras(loc[1])})</div>` : ''}
    </div>`;
  }).join('') || '<div class="empty">Nenhuma conta.</div>';
  const linhas = [];
  for (const d of Object.keys(diario.dias).sort().reverse().slice(0, 30)) {
    for (const [id, e] of Object.entries(diario.dias[d])) {
      if (sel.value && id !== sel.value) continue;
      const a = state.accounts.find((x) => x.id === id);
      linhas.push(`<tr><td>${esc(fmtDia(d))}</td><td>${esc(a ? a.name : e.conta || '—')}</td><td class="num">${fmtHoras(e.ms)}</td><td>${nf(e.xp)}</td><td>${nf(e.niveis)}</td><td title="vistos / pegos">${(e.shinysVistos || e.shinys) ? `✦ ${nf(e.shinys || 0)} / ${nf(Math.max(e.shinysVistos || 0, e.shinys || 0))}` : "0"}</td>
        <td class="dim">${topLocais(e.locais || {}).map(([l, ms]) => `${esc(l)} (${fmtHoras(ms)})`).join(' · ') || '—'}</td></tr>`);
    }
  }
  $('#dia-tbl').innerHTML = `<thead><tr><th>Dia</th><th>Conta</th><th>Logada</th><th>XP</th><th>Níveis</th><th title="pegos / vistos">Shinys</th><th>Locais caçados</th></tr></thead><tbody>${
    linhas.join('') || '<tr><td colspan="7" class="empty">Ainda sem dias guardados. O diário começa a contar quando uma conta está logada no jogo.</td></tr>'}</tbody>`;
}
$('#dia-conta').addEventListener('change', renderDiario);

// ---------- Bom dia ----------
let bomDia = null, bomDiaNovo = false;
const saudacao = (t) => { const h = new Date(t).getHours(); return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite'; };
const hora = (t) => { const d = new Date(t); const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); return diaDe(t) === diaDe(Date.now()) ? hm : `${d.toLocaleDateString('pt-BR', { weekday: 'short' })} ${hm}`; };
function renderBomDia() {
  const box = $('#bomdia');
  if (!bomDia) { box.hidden = true; return; }
  box.hidden = false;
  const r = bomDia, fora = r.ate - r.de;
  const contas = r.contas.filter((c) => c.ms > 0 || c.xp > 0 || c.shinysVistos > 0 || c.reconexoes > 0 || c.reaberturas > 0);
  const t = (k) => r.contas.reduce((s, c) => s + (c[k] || 0), 0);
  const problemas = (c) => [c.reconexoes ? `caiu e voltou ${c.reconexoes}×` : '', c.reaberturas ? `foi reaberta ${c.reaberturas}×` : ''].filter(Boolean).join(' · ');
  box.innerHTML = `
    <div class="bd-head"><div class="grow"><h2>☀ ${saudacao(r.ate)}!</h2>
      <p class="sub">Enquanto você esteve fora (${esc(hora(r.de))} até ${esc(hora(r.ate))}, ${fmtHoras(fora)}): ${nf(t('xp'))} XP, ${nf(t('niveis'))} ${t('niveis') === 1 ? 'nível' : 'níveis'}${t('shinysVistos') ? ` e ✦ ${vistoPego(t('shinysVistos'), t('shinys'))} shiny${t('shinysVistos') > 1 ? 's' : ''}` : ''}.</p></div>
      <button class="btn${bomDiaNovo ? '' : ' ghost'}" id="bd-ok">${bomDiaNovo ? 'Entendi' : 'Fechar'}</button></div>
    <div class="bd-contas">${contas.map((c) => `
      <div class="bd-conta">
        <b>${state.principal === c.id ? '<span class="estrela on">★</span> ' : ''}${esc(c.nome)}</b>${c.nivel ? `<span class="dim"> · nível ${esc(c.nivel)}</span>` : ''}
        <div class="bd-nums"><span><small>Caçando</small>${fmtHoras(c.ms)}</span><span><small>XP</small>${nf(c.xp)}</span><span><small>Níveis</small>${c.niveis ? `+${nf(c.niveis)}` : '0'}</span><span title="pegos / vistos"><small>Shinys</small>${c.shinysVistos ? `✦ ${nf(c.shinys)}/${nf(c.shinysVistos)}` : '0'}</span></div>
        ${c.locais.length ? `<small class="dim">${c.locais.map(([l, ms]) => `${esc(l)} (${fmtHoras(ms)})`).join(' · ')}</small>` : ''}
        ${problemas(c) ? `<small class="bd-alerta">⚠ ${esc(problemas(c))}</small>` : ''}
        ${!c.logado ? '<small class="bd-alerta">⚠ fora do jogo agora</small>' : ''}
      </div>`).join('') || '<div class="empty">Nenhuma conta caçou nesse tempo.</div>'}</div>`;
  $('#bd-ok').addEventListener('click', async () => { if (bomDiaNovo) await window.deck.invoke('deck:bomdia:visto'); bomDiaNovo = false; bomDia = null; renderBomDia(); });
}
window.deck.on('deck:bomdia', (r) => { bomDia = r; bomDiaNovo = true; irPara('home'); renderBomDia(); });
$('#home-bomdia').addEventListener('click', async () => {
  const r = await window.deck.invoke('deck:bomdia');
  if (!r) return toast('Ainda não tem Bom dia: ele aparece quando você volta depois de pelo menos 3 h longe.');
  bomDia = r; bomDiaNovo = false; renderBomDia();
});
$('#home-wrapped').addEventListener('click', () => irPara('wrapped'));

// ---------- Wrapped ----------
function periodo(tipo) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  if (tipo.startsWith('semana')) {
    const ini = new Date(hoje); ini.setDate(ini.getDate() - ((ini.getDay() + 6) % 7)); // segunda-feira
    if (tipo === 'semana-1') ini.setDate(ini.getDate() - 7);
    const fim = new Date(ini); fim.setDate(fim.getDate() + 6);
    return { ini, fim, nome: tipo === 'semana' ? 'Esta semana' : 'Semana passada' };
  }
  const ini = new Date(hoje.getFullYear(), hoje.getMonth() - (tipo === 'mes-1' ? 1 : 0), 1);
  const fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 0);
  return { ini, fim, nome: ((s) => s.charAt(0).toUpperCase() + s.slice(1))(ini.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })) };
}
function dadosWrapped(tipo, contaId) {
  const p = periodo(tipo), di = diaDe(p.ini), df = diaDe(p.fim);
  const dias = Object.keys(diario.dias).filter((d) => d >= di && d <= df).sort();
  const porConta = {}, porDia = {};
  for (const d of dias) for (const [id, e] of Object.entries(diario.dias[d])) {
    if (contaId && id !== contaId) continue;
    const c = (porConta[id] ||= { id, nome: (state.accounts.find((a) => a.id === id) || {}).name || e.conta || id, ms: 0, xp: 0, niveis: 0, shinys: 0, vistos: 0, locais: {} });
    c.ms += e.ms || 0; c.xp += e.xp || 0; c.niveis += e.niveis || 0; c.shinys += e.shinys || 0; c.vistos += Math.max(e.shinysVistos || 0, e.shinys || 0);
    for (const [l, ms] of Object.entries(e.locais || {})) c.locais[l] = (c.locais[l] || 0) + ms;
    porDia[d] = (porDia[d] || 0) + (e.xp || 0);
  }
  const contas = Object.values(porConta).sort((a, b) => b.xp - a.xp);
  const tot = somar(contas);
  tot.shinys = contas.reduce((s, c) => s + c.shinys, 0);
  tot.vistos = contas.reduce((s, c) => s + c.vistos, 0);
  const fav = topLocais(tot.locais, 1)[0] || null;
  const melhorDia = Object.entries(porDia).sort((a, b) => b[1] - a[1])[0] || null;
  const ini = p.ini.getTime(), fim = p.fim.getTime() + 86400000;
  const rec = Object.values(recordes).filter((r) => r.quando >= ini && r.quando < fim && (!contaId || r.contaId === contaId)).sort((a, b) => b.xph - a.xph)[0] || null;
  return { p, contas, tot, fav, melhorDia, rec, dias: dias.length };
}
function renderWrapped() {
  const sel = $('#wr-conta'), filtro = sel.value;
  sel.innerHTML = `<option value="">Todas as contas</option>${state.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}`;
  sel.value = state.accounts.some((a) => a.id === filtro) ? filtro : '';
  const w = dadosWrapped($('#wr-periodo').value, sel.value);
  const quem = sel.value ? esc((state.accounts.find((a) => a.id === sel.value) || {}).name) : `${w.contas.length || state.accounts.length} conta${(w.contas.length || state.accounts.length) > 1 ? 's' : ''}`;
  const faixa = `${w.p.ini.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} – ${w.p.fim.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
  const big = (rot, val, cls = '', pe = '') => `<div class="wr-big ${cls}"><small>${rot}</small><b>${val}</b>${pe ? `<em>${pe}</em>` : ''}</div>`;
  $('#wr-card').innerHTML = !w.dias ? `<div class="wr-top"><span class="ball"></span><div><b>PokeDeck Wrapped</b><small>${esc(w.p.nome)} · ${faixa}</small></div></div><div class="wr-vazio">Ainda não tem dias no diário nesse período. O diário começa a contar quando uma conta está logada no jogo.</div>` : `
    <div class="wr-top"><span class="ball"></span><div><b>PokeDeck Wrapped</b><small>${esc(w.p.nome)} · ${faixa} · ${quem}</small></div></div>
    <div class="wr-grid">
      ${big('Horas caçando', fmtHoras(w.tot.ms))}${big('XP ganho', nf(w.tot.xp), 'ouro')}${big('Níveis', `+${nf(w.tot.niveis)}`)}${big('Shinys pegos', w.tot.vistos ? `✦ ${nf(w.tot.shinys)}<i>/${nf(w.tot.vistos)}</i>` : '0', w.tot.shinys ? 'shiny' : '', w.tot.vistos ? `${nf(w.tot.vistos)} visto${w.tot.vistos > 1 ? 's' : ''}${taxa(w.tot.shinys, w.tot.vistos).replace(' · ', ' · captura ')}` : 'nenhum visto')}
    </div>
    <div class="wr-linhas">
      ${w.fav ? `<div><small>Local favorito</small><b>${esc(w.fav[0])}</b><span>${fmtHoras(w.fav[1])} caçando</span></div>` : ''}
      ${w.rec ? `<div><small>Melhor recorde</small><b>${nf(w.rec.xph)} XP/h</b><span>${w.rec.shiny ? '✦ ' : ''}${esc(w.rec.pokemon)} ${esc(w.rec.nivel || '')} em ${esc(w.rec.local)}${!sel.value && nomeConta(w.rec) ? ` · ${esc(nomeConta(w.rec))}` : ''}</span></div>` : ''}
      ${w.melhorDia && w.melhorDia[1] > 0 ? `<div><small>Dia mais forte</small><b>${esc(fmtDia(w.melhorDia[0]))}</b><span>${nf(w.melhorDia[1])} XP</span></div>` : ''}
    </div>
    ${!sel.value && w.contas.length > 1 ? `<table class="wr-tbl"><tr><th>Conta</th><th>Horas</th><th>XP</th><th>Níveis</th><th>Shinys (pegos/vistos)</th></tr>${w.contas.map((c) => `<tr><td>${state.principal === c.id ? '★ ' : ''}${esc(c.nome)}</td><td>${fmtHoras(c.ms)}</td><td>${nf(c.xp)}</td><td>+${nf(c.niveis)}</td><td>${c.vistos ? `✦ ${nf(c.shinys)}/${nf(c.vistos)}${taxa(c.shinys, c.vistos)}` : '0'}</td></tr>`).join('')}</table>` : ''}
    <div class="wr-pe">pokehunt.com.br · feito com o PokeDeck</div>`;
}
$('#wr-periodo').addEventListener('change', renderWrapped);
$('#wr-conta').addEventListener('change', renderWrapped);
async function imagemWrapped(modo) {
  const card = $('#wr-card');
  card.scrollIntoView({ block: 'nearest' });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = card.getBoundingClientRect();
  if (r.bottom > window.innerHeight || r.top < 0) toast('A janela está pequena para o cartão inteiro: aumente a janela para a imagem sair completa.');
  const nome = `pokedeck-wrapped-${$('#wr-periodo').value}-${diaDe(Date.now())}`;
  const ok = await window.deck.invoke('deck:imagem', { x: r.left, y: r.top, width: r.width, height: r.height }, modo, nome);
  if (ok) toast(modo === 'copiar' ? 'Imagem copiada. É só colar (Ctrl+V) no Discord ou no WhatsApp.' : 'Imagem salva.');
}
$('#wr-salvar').addEventListener('click', () => imagemWrapped('salvar'));
$('#wr-copiar').addEventListener('click', () => imagemWrapped('copiar'));

// ---------- Atualização ----------
let upd = { fase: 'parado' }, updDepois = null;
function renderUpd() {
  const box = $('#upd');
  const mostrar = (upd.fase === 'pronta' || upd.fase === 'disponivel') && updDepois !== upd.versao;
  box.hidden = !mostrar;
  document.body.classList.toggle('com-upd', mostrar);
  requestAnimationFrame(() => { if (page === 'jogo') renderGrade(); syncView(); }); // a faixa empurra a tela: reposiciona as contas
  if (mostrar) {
    box.innerHTML = upd.fase === 'pronta'
      ? `<span>🎉 <b>PokeDeck ${esc(upd.versao)}</b> está pronto. Ao atualizar, o app fecha e abre de novo já na versão nova (as contas continuam logadas).</span><button class="btn" id="upd-ok">Atualizar agora</button><button class="btn ghost" id="upd-depois">Depois</button>`
      : `<span>🎉 Tem versão nova: <b>PokeDeck ${esc(upd.versao)}</b>. O portátil não se atualiza sozinho: baixe a versão nova (ou use o PokeDeck instalado, que se atualiza sozinho).</span><button class="btn" id="upd-ok">Baixar</button><button class="btn ghost" id="upd-depois">Depois</button>`;
    $('#upd-ok').addEventListener('click', async () => { if (upd.fase === 'pronta') { $('#upd-ok').disabled = true; $('#upd-ok').textContent = 'Reiniciando...'; } await window.deck.invoke('deck:update:instalar'); });
    $('#upd-depois').addEventListener('click', () => { updDepois = upd.versao; renderUpd(); if (upd.fase === 'pronta') toast('Tudo bem: a versão nova instala sozinha quando você sair do PokeDeck.'); });
  }
  const linha = $('#aj-upd-txt');
  if (linha) linha.textContent = textoUpd();
}
function textoUpd() {
  const v = `Versão ${upd.versaoAtual || '?'}`;
  if (!upd.ativo) return `${v}. A atualização automática só funciona no app instalado ou no portátil, não rodando pelo código.`;
  return {
    procurando: `${v} · procurando versão nova...`,
    atual: `${v} · você está na versão mais nova.`,
    baixando: `${v} · baixando a ${upd.versao || 'nova'} (${upd.pct || 0}%)...`,
    pronta: `${v} · a ${upd.versao} está pronta para instalar.`,
    disponivel: `${v} · tem versão nova: ${upd.versao}.`,
    erro: `${v} · não deu para procurar agora (${upd.erro || 'sem conexão'}).`,
  }[upd.fase] || `${v}. Procura sozinho ao abrir e a cada 2 h.`;
}
window.deck.on('deck:update', (u) => { upd = u; renderUpd(); });
window.deck.invoke('deck:update').then((u) => { upd = u; renderUpd(); });

// ---------- Ajustes ----------
function renderAjustes() {
  const sw = (id, on, t, d) => `<div class="item"><div class="grow"><b>${t}</b><small>${d}</small></div><label class="switch"><input type="checkbox" id="${id}"${on ? ' checked' : ''}><span></span></label></div>`;
  const sel = (id, atual, opcoes, t, d) => `<div class="item"><div class="grow"><b>${t}</b><small>${d}</small></div><select id="${id}">${opcoes.map(([v, txt]) => `<option value="${v}"${String(atual) === String(v) ? ' selected' : ''}>${txt}</option>`).join('')}</select></div>`;
  $('#ajustes').innerHTML = [
    sw('aj-bandeja', state.bandeja, 'Fechar vai para a bandeja', 'O X esconde a janela e as contas continuam caçando. Para sair de vez, use o ícone na bandeja.'),
    sw('aj-pc', state.iniciarComPC, 'Abrir junto com o Windows', 'Abre escondido na bandeja, já com as contas caçando.'),
    sw('aj-nivel', state.avisos.nivel, 'Avisar quando subir de nível', 'Uma notificação do Windows com o nível novo.'),
    sw('aj-shiny', state.avisos.shiny, 'Avisar quando capturar um shiny', 'Só os shinys que as suas contas pegam, não os que outras pessoas do servidor pegam.'),
    sw('aj-caiu', state.avisos.caiu, 'Avisar se uma conta sair do jogo', 'Se a página da conta ficar 2 min sem mostrar o jogo.'),
    '<h2 class="sec">Vigia</h2>',
    sel('aj-semxp', state.vigia.semXpMin, [[0, 'Desligado'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [20, '20 min'], [30, '30 min'], [60, '1 hora']], 'Avisar conta caçando sem ganhar XP', 'Quando a conta está logada num local de caçada, mas o XP não sobe há esse tempo.'),
    sw('aj-recon', state.vigia.reconectar, 'Voltar pro jogo sozinho quando a conexão cair', 'O jogo cai para a página inicial; o PokeDeck clica em "Jogar grátis" e depois em "Continuar". Ele nunca digita senha: se o login vencer, só avisa.'),
    sw('aj-trava', state.vigia.reabrirTravada, 'Reabrir sozinho a conta que travar', 'Se a página parar de responder por 2 min ou fechar sozinha, o PokeDeck abre de novo (no máximo uma vez a cada 5 min).'),
    sw('aj-travou', state.avisos.travou, 'Avisar quando reabrir uma conta', 'Uma notificação dizendo qual conta foi reaberta e por quê.'),
    '<h2 class="sec">Economia</h2>',
    sw('aj-fsom', state.economia.fundoSemSom, 'Contas no fundo sem som', 'Só toca o som da conta que está na tela. As outras continuam caçando.'),
    sw('aj-ecofundo', state.economia.ecoFundo, '🔋 Economia de energia nas contas no fundo', 'As contas que não estão na tela ficam só com Equipe, Esta Sessão e a caçada, sem o mapa. A caçada continua normal. Em cada conta também dá pra ligar pelo botão 🔋.'),
    sel('aj-ecotam', state.economia.tamanho || 'medio', [['pequeno', 'Pequeno'], ['medio', 'Médio'], ['grande', 'Grande']], '🔋 Tamanho dos painéis', 'Até que tamanho a Equipe, a Esta Sessão e a caçada crescem na conta grande ou sozinha. Nos quadros pequenos eles só ocupam o quadro.'),
    sw('aj-fanim', state.economia.fundoSemAnimacao, 'Contas no fundo sem animações', 'Desliga as animações das páginas que não estão na tela, para gastar menos o PC.'),
    sel('aj-mb', state.economia.otimizarMb, [[0, 'Desligado'], [900, '900 MB'], [1200, '1,2 GB'], [1500, '1,5 GB'], [2000, '2 GB']], '🧹 Limpar a memória da conta que passar de', `Limpa o cache e recarrega a conta, uma por vez. O login continua e ela volta a caçar sozinha (e com a 🔋, se estava). Agora: ${state.accounts.map((a) => `${esc(a.name)} ${a.memMb ? fmtMem(a.memMb) : '—'}`).join(' · ')}.`),
    sel('aj-mbh', state.economia.otimizarHoras, [[0, 'Desligado'], [1, 'A cada 1 hora'], [2, 'A cada 2 horas'], [3, 'A cada 3 horas'], [6, 'A cada 6 horas']], '🧹 Limpar também de tempos em tempos', 'Mesmo sem passar do limite. As contas são limpas uma por vez, com alguns minutos entre uma e outra, e nunca a conta que você está olhando agora.'),
    `<div class="item"><div class="grow"><b>🧹 Limpar a memória de todas agora</b><small>Uma conta por vez; cada uma leva uns 30 segundos pra voltar a caçar.</small></div><button class="btn ghost sm" id="aj-limpar">Limpar</button></div>`,
    '<h2 class="sec">Outros</h2>',
    `<div class="item"><div class="grow"><b>Apagar todos os recordes</b><small>Não dá para desfazer. Exporte antes se quiser guardar.</small></div><button class="btn ghost sm" id="aj-zerar">Apagar</button></div>`,
    `<div class="item"><div class="grow"><b>PokeDeck ${esc(state.versao)}</b><small>Até ${state.max} contas. Os logins ficam só neste PC.</small></div></div>`,
    `<div class="item"><div class="grow"><b>Atualização</b><small id="aj-upd-txt">${esc(textoUpd())}</small></div><button class="btn ghost sm" id="aj-upd">Procurar atualização</button></div>`,
  ].join('');
  $('#aj-upd').addEventListener('click', async () => { const ok = await window.deck.invoke('deck:update:procurar'); if (!ok) toast('A atualização automática só funciona no app instalado ou no portátil.'); else if (upd.fase === 'pronta' || upd.fase === 'disponivel') { updDepois = null; renderUpd(); } });
  const on = (id, fn) => $(id).addEventListener('change', (e) => fn(e.target.checked));
  on('#aj-bandeja', (v) => act('deck:settings', { bandeja: v }));
  on('#aj-pc', (v) => act('deck:settings', { iniciarComPC: v }));
  on('#aj-nivel', (v) => act('deck:settings', { avisos: { nivel: v } }));
  on('#aj-shiny', (v) => act('deck:settings', { avisos: { shiny: v } }));
  on('#aj-caiu', (v) => act('deck:settings', { avisos: { caiu: v } }));
  on('#aj-recon', (v) => act('deck:settings', { vigia: { reconectar: v } }));
  on('#aj-trava', (v) => act('deck:settings', { vigia: { reabrirTravada: v } }));
  on('#aj-travou', (v) => act('deck:settings', { avisos: { travou: v } }));
  on('#aj-fsom', (v) => act('deck:settings', { economia: { fundoSemSom: v } }));
  on('#aj-ecofundo', (v) => act('deck:settings', { economia: { ecoFundo: v } }));
  on('#aj-fanim', (v) => act('deck:settings', { economia: { fundoSemAnimacao: v } }));
  $('#aj-semxp').addEventListener('change', (e) => act('deck:settings', { vigia: { semXpMin: Number(e.target.value) }, avisos: { semXp: Number(e.target.value) > 0 } }));
  $('#aj-ecotam').addEventListener('change', (e) => act('deck:settings', { economia: { tamanho: e.target.value } }));
  $('#aj-mb').addEventListener('change', (e) => act('deck:settings', { economia: { otimizarMb: Number(e.target.value) } }));
  $('#aj-mbh').addEventListener('change', (e) => act('deck:settings', { economia: { otimizarHoras: Number(e.target.value) } }));
  $('#aj-limpar').addEventListener('click', () => { act('deck:limpar:todas'); toast('Limpando a memória das contas, uma por vez...'); });
  $('#aj-zerar').addEventListener('click', async () => {
    const b = $('#aj-zerar');
    if (b.dataset.conf) { recordes = await window.deck.invoke('deck:recorde:apagar', '*'); toast('Recordes apagados.'); renderAjustes(); }
    else { b.dataset.conf = '1'; b.textContent = 'Confirmar'; setTimeout(() => { if (b.isConnected) { delete b.dataset.conf; b.textContent = 'Apagar'; } }, 4000); }
  });
}

// ---------- 🎯 Sniper ----------
// Configurado conta por conta (sniper.js no processo principal). Aqui: a conta escolhida, os alvos dela, as travas,
// o status e o histórico de todas.
let snConta = null;
const fmtGold = (n) => (Number(n) || 0).toLocaleString('pt-BR');
const quando = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const snDe = (id) => (state.sniper && state.sniper.contas[id]) || (state.sniper && state.sniper.padrao) || null;
// Seletor de pokémon: lista do jogo (com a imagem), os que estão no Mercado primeiro; digitar filtra sem ligar pra acento ou maiúscula.
let snEsp = { lista: [], noMercado: [] }, snEspEm = 0;
const snNorm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const snImg = (sp) => `https://pokehunt.com.br/assets/pokemon/gba/front/${encodeURIComponent(sp)}.png`;
async function carregarEspecies() { try { snEsp = await window.deck.invoke('deck:sniper:especies'); } catch {} }
// "✱ Qualquer pokémon": vale qualquer espécie que bata com o tier, o shiny e o preço do alvo.
const SN_QUALQUER = ['*', 0, 'Qualquer pokémon'];
function snAchar(texto) { const n = snNorm(texto); if (texto === '*' || (n && n === snNorm(SN_QUALQUER[2]))) return SN_QUALQUER; return n ? snEsp.lista.find(([id, , nome]) => snNorm(nome) === n || snNorm(id) === n) : null; }
function snFiltrar(q) {
  const n = snNorm(q);
  return (!n || snNorm(SN_QUALQUER[2]).includes(n) ? [SN_QUALQUER] : []).concat(snFiltrar1(q)).slice(0, 40);
}
function snFiltrar1(q) {
  const n = snNorm(q), noM = new Set(snEsp.noMercado);
  const r = snEsp.lista.filter(([id, dex, nome]) => !n || snNorm(nome).includes(n) || snNorm(id).includes(n) || String(dex) === n);
  const peso = ([id, dex, nome]) => (noM.has(id) ? 0 : 2) + (n && snNorm(nome).startsWith(n) ? 0 : 1);
  return r.sort((a, b) => peso(a) - peso(b) || a[1] - b[1]).slice(0, 40);
}
function snMontarSeletor(box) {
  const inp = box.querySelector('[data-f="nome"]'), sp = box.querySelector('[data-f="sp"]'), img = box.querySelector('img'), lst = box.querySelector('.sn-pick-lista');
  let marcado = 0;
  const escolher = ([id, , nome]) => { sp.value = id; inp.value = nome; img.hidden = id === '*'; if (id !== '*') img.src = snImg(id); lst.hidden = true; };
  const desenhar = () => {
    const noM = new Set(snEsp.noMercado), r = snFiltrar(sp.value && snAchar(inp.value) ? '' : inp.value);
    marcado = Math.min(marcado, Math.max(0, r.length - 1));
    lst.innerHTML = r.map(([id, dex, nome], i) => `<div class="sn-op${i === marcado ? ' on' : ''}" data-i="${i}">${id === '*' ? '<span class="sn-qualq">✱</span>' : `<img src="${snImg(id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`}<b>${esc(nome)}</b><small>${id === '*' ? 'todas as espécies, só pelo tier' : '#' + dex}</small>${noM.has(id) ? '<span class="sn-chip">no Mercado</span>' : ''}</div>`).join('') || '<div class="sn-op vazio">Nenhum pokémon com esse nome.</div>';
    lst.hidden = false; lst._r = r;
    const on = lst.querySelector('.sn-op.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  };
  inp.addEventListener('focus', () => { inp.select(); desenhar(); });
  inp.addEventListener('input', () => { sp.value = ''; img.hidden = true; marcado = 0; desenhar(); });
  inp.addEventListener('keydown', (e) => {
    const r = lst._r || [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); marcado = (marcado + (e.key === 'ArrowDown' ? 1 : -1) + r.length) % Math.max(1, r.length); desenhar(); }
    else if (e.key === 'Enter' && r[marcado]) { e.preventDefault(); escolher(r[marcado]); inp.blur(); }
    else if (e.key === 'Escape') { lst.hidden = true; }
  });
  lst.addEventListener('mousedown', (e) => { const o = e.target.closest('.sn-op[data-i]'); if (o) { e.preventDefault(); escolher(lst._r[Number(o.dataset.i)]); inp.blur(); } });
  inp.addEventListener('blur', () => { lst.hidden = true; if (!sp.value) { const a = snAchar(inp.value); if (a) escolher(a); } });
}
function linhaAlvo(x, tiers) {
  const a = snAchar(x.sp) || snAchar(x.nome);
  const sp = a ? a[0] : (x.sp || ''), nome = a ? a[2] : (x.nome || x.sp || '');
  return `<tr data-alvo="${esc(x.id)}">
    <td><label class="switch"><input type="checkbox" data-f="on"${x.on ? ' checked' : ''}><span></span></label></td>
    <td><div class="sn-pick"><img alt=""${sp && sp !== '*' ? ` src="${snImg(sp)}"` : ' hidden'} onerror="this.hidden=true"><input data-f="nome" value="${esc(nome)}" placeholder="procure o pokémon" maxlength="40" autocomplete="off" spellcheck="false"><input type="hidden" data-f="sp" value="${esc(sp)}"><div class="sn-pick-lista" hidden></div></div></td>
    <td><select data-f="tierMin"><option value="">qualquer</option>${[...tiers].reverse().map((t) => `<option value="${t}"${x.tierMin === t ? ' selected' : ''}>${t} ou melhor</option>`).join('')}</select></td>
    <td><select data-f="shiny">${[['tanto', 'tanto faz'], ['sim', 'só shiny'], ['nao', 'sem shiny']].map(([v, t]) => `<option value="${v}"${x.shiny === v ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
    <td><input data-f="precoMax" type="number" min="1" step="1000" value="${x.precoMax}"></td>
    <td><input data-f="maxDia" type="number" min="1" max="999" placeholder="sem limite" value="${x.maxDia > 0 ? x.maxDia : ''}"></td>
    <td><button class="icon-btn mini" data-tirar title="Tirar este alvo">✕</button></td></tr>`;
}
function lerAlvos() {
  return [...document.querySelectorAll('#sniper tr[data-alvo]')].map((tr) => {
    const v = (f) => tr.querySelector(`[data-f="${f}"]`);
    const a = v('sp').value ? null : snAchar(v('nome').value);
    return { id: tr.dataset.alvo, on: v('on').checked, sp: v('sp').value || (a ? a[0] : v('nome').value.trim()), nome: a ? a[2] : v('nome').value.trim(), tierMin: v('tierMin').value, shiny: v('shiny').value, precoMax: Number(v('precoMax').value), maxDia: v('maxDia').value === '' ? 0 : Number(v('maxDia').value) };
  });
}
function renderSniperVivo() {
  if (!state || !state.sniper || !snConta) return;
  const c = snDe(snConta);
  const b = $('#sn-ligar'); if (b) { b.textContent = c.ligado ? '⏹ Desligar o Sniper desta conta' : '▶ Ligar o Sniper desta conta'; b.classList.toggle('perigo', !!c.ligado); }
  const st = $('#sn-status'); if (st) st.textContent = (c.status || 'desligado') + (c.ligado && c.proximaEm ? ` · próxima olhada em ${Math.max(0, Math.round((c.proximaEm - Date.now()) / 1000))} s` : '');
  const g = $('#sn-gasto'); if (g) g.textContent = `Hoje: ${fmtGold(c.dia ? c.dia.gasto : 0)} PokeGold gastos · saldo mínimo ${fmtGold(c.reserva)}${c.simular ? ' · modo simular (não compra)' : ''}`;
  for (const p of document.querySelectorAll('#sn-contas [data-conta]')) { const x = snDe(p.dataset.conta); p.classList.toggle('ligado', !!(x && x.ligado)); }
  const t = $('#sn-todos'); if (t) t.hidden = !state.sniper.algumLigado;
}
function renderSniper() {
  const sn = state && state.sniper, el = $('#sniper'); if (!sn || !el) return;
  if (!state.accounts.some((a) => a.id === snConta)) snConta = (state.accounts[0] || {}).id || null;
  if (!snConta) { el.innerHTML = '<div class="card">Adicione uma conta primeiro.</div>'; return; }
  const c = snDe(snConta);
  const nomeTipo = { comprou: '✅ comprou', simulou: '🧪 compraria', pulou: '⏭ pulou', falhou: '⚠️ não comprou', adiou: '⏳ tenta de novo' };
  el.innerHTML = `
    <div class="sn-contas" id="sn-contas">${state.accounts.map((a) => `<button class="tab${a.id === snConta ? ' on' : ''}" data-conta="${esc(a.id)}"><i class="dot sn-dot"></i>${esc(a.name)}</button>`).join('')}
      <span class="tabs-fill"></span><button class="btn perigo sm" id="sn-todos" hidden>⏹ Desligar todos</button></div>
    <div class="card sn-topo">
      <div class="grow"><b id="sn-status"></b><small id="sn-gasto"></small></div>
      <button class="btn" id="sn-ligar"></button>
    </div>
    <div class="card">
      <div class="item"><div class="grow"><b>Modo simular</b><small>Acha o anúncio e anota "compraria", sem comprar. Use primeiro pra ver se os alvos estão certos.</small></div><label class="switch"><input type="checkbox" id="sn-simular"${c.simular ? ' checked' : ''}><span></span></label></div>
    </div>
    <div class="card">
      <h2 class="sec">Alvos desta conta</h2>
      <table class="sn-alvos"><thead><tr><th></th><th>Pokémon</th><th>Tier</th><th>Shiny</th><th>Preço máximo</th><th title="Opcional: vazio = sem limite">Máx. por dia</th><th></th></tr></thead>
        <tbody>${c.alvos.map((x) => linhaAlvo(x, sn.tiers)).join('') || '<tr class="vazio"><td colspan="7">Nenhum alvo ainda.</td></tr>'}</tbody></table>
      <button class="btn ghost sm" id="sn-novo">+ Alvo</button> <button class="btn sm" id="sn-salvar">Salvar alvos</button>
    </div>
    <div class="card sn-cfg">
      <h2 class="sec">Travas desta conta</h2>
      <label>Nunca deixar o saldo abaixo de <input id="sn-reserva" type="number" min="0" step="10000" value="${c.reserva}"> PokeGold</label>
      <label>Olhar o Mercado a cada <select id="sn-int">${[5, 10, 15, 30, 60].concat([5, 10, 15, 30, 60].includes(c.intervaloS) ? [] : [c.intervaloS]).map((v) => `<option value="${v}"${c.intervaloS === v ? ' selected' : ''}>${v} segundos</option>`).join('')}</select> <small>(com uma pequena variação; com vários alvos, um por vez)</small></label>
    </div>
    <div class="card">
      <h2 class="sec">Histórico (todas as contas) <button class="btn ghost sm" id="sn-limpar">Limpar</button></h2>
      <table class="sn-hist"><tbody>${sn.hist.map((h) => `<tr class="${h.tipo}"><td>${quando(h.em)}</td><td>${esc(h.nome || '')}</td><td>${nomeTipo[h.tipo] || h.tipo}</td><td>${esc(h.desc || '')}</td><td class="dim">${esc(h.motivo || '')}</td></tr>`).join('') || '<tr class="vazio"><td>Nada ainda.</td></tr>'}</tbody></table>
    </div>`;
  renderSniperVivo();
  el.querySelectorAll('.sn-pick').forEach(snMontarSeletor);
  if (Date.now() - snEspEm > 60000) { const primeira = !snEsp.lista.length; snEspEm = Date.now(); carregarEspecies().then(() => { if (primeira && !el.contains(document.activeElement)) renderSniper(); }); }
  const salvarC = (m) => act('deck:sniper:salvar', snConta, m);
  el.querySelectorAll('#sn-contas [data-conta]').forEach((b) => b.addEventListener('click', () => { snConta = b.dataset.conta; renderSniper(); }));
  $('#sn-todos').onclick = () => act('deck:sniper:desligarTodos');
  $('#sn-ligar').onclick = () => act('deck:sniper:ligar', snConta, !snDe(snConta).ligado);
  $('#sn-simular').onchange = (e) => salvarC({ simular: e.target.checked });
  $('#sn-reserva').onchange = (e) => salvarC({ reserva: Number(e.target.value) });
  $('#sn-int').onchange = (e) => salvarC({ intervaloS: Number(e.target.value) });
  $('#sn-novo').onclick = () => { const tb = el.querySelector('.sn-alvos tbody'); tb.querySelector('.vazio')?.remove(); tb.insertAdjacentHTML('beforeend', linhaAlvo({ id: 't' + Date.now(), on: true, sp: '', tierMin: '', shiny: 'tanto', precoMax: 150000, maxDia: 0 }, sn.tiers)); snMontarSeletor(tb.lastElementChild.querySelector('.sn-pick')); tb.lastElementChild.querySelector('[data-f=nome]').focus(); };
  el.querySelector('.sn-alvos').addEventListener('click', (e) => { if (e.target.closest('[data-tirar]')) e.target.closest('tr').remove(); });
  $('#sn-salvar').onclick = async () => { await salvarC({ alvos: lerAlvos() }); toast('Alvos salvos.'); renderSniper(); };
  $('#sn-limpar').onclick = () => act('deck:sniper:limpar');
}

// ---------- Desenho ----------
function render() {
  if (!state) return;
  if (page === 'home') renderHome();
  if (page === 'jogo') { renderTabs(); renderToolbar(); renderGrade(); requestAnimationFrame(syncView); }
  if (page === 'recordes') renderRecordes();
  if (page === 'diario') { renderDiario(); carregarDiario(); }
  if (page === 'wrapped') { renderWrapped(); carregarDiario(); }
  if (page === 'sniper' && !document.activeElement?.closest('#sniper')) renderSniper();
  if (page === 'home') renderBomDia();
  if (page === 'ajustes' && !document.activeElement?.matches('#ajustes select')) renderAjustes();
}
// Leituras chegam a cada 5 s: redesenha só o que mostra números (sem mexer em campo sendo editado).
function renderVivo() {
  if (!state) return;
  if (page === 'home') renderHome();
  if (page === 'jogo') { renderTabs(); if (!$('#tb-nome')) renderToolbar(); if (emGrade()) renderGrade(); }
  if (page === 'sniper') renderSniperVivo();
  { const b = $('#tb-reload'), a = state.accounts.find((x) => x.id === state.selected); if (b && a) b.textContent = a.carregando ? '⟳ Recarregando...' : '⟳ Recarregar'; const c = $('#tb-limpar'); if (c && a) c.textContent = a.limpando === 'agora' ? '🧹 Limpando...' : a.limpando === 'fila' ? '🧹 Na fila' : '🧹 Limpar memória' + (a.memMb ? ` (${fmtMem(a.memMb)})` : ''); if (c && a) c.classList.toggle('alta', !!(a.memMb && memAlta(a.memMb))); }
}
setInterval(renderVivo, 15000);
setInterval(() => { if (page === 'diario') carregarDiario(); }, 60000);

(async () => {
  recordes = await window.deck.invoke('deck:recordes');
  await refresh();
  syncView();
})();
