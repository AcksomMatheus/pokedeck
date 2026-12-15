// PokeDeck — a tela do app.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '—' : Math.round(n).toLocaleString('pt-BR'));
const imgOk = (u) => /^(https?:|data:image\/)/.test(u || '');
const chave = (nome) => (nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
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
function syncView() {
  const area = $('#game-area');
  const r = area.getBoundingClientRect();
  window.deck.invoke('deck:view', page === 'jogo', { x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(syncView).observe($('#game-area'));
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
      <div class="grow"><div class="acc-name">${esc(a.name)}</div><div class="acc-sub">${l.nivel ? `Nível ${esc(l.nivel)}` : 'Nível —'}</div></div>
      <span class="pill ${cls}">${esc(txt)}</span>
    </div>
    <div class="acc-eta"><b>${l.eta ? `${l.etaAprox ? '~' : ''}${esc(l.eta)}` : '—'}</b><span class="dim">${l.etaHora ? `pro próximo nível · ${esc(l.etaHora)}` : l.logado ? 'medindo o ritmo...' : ''}</span></div>
    <div class="acc-grid">
      <div><small>XP/h</small>${nf(xph)}${l.xphMedido ? '' : l.xphPainel ? ' <span class="dim">(painel)</span>' : ''}</div>
      <div><small>Faltam</small>${nf(l.xpFaltam)} XP</div>
      <div><small>Local</small>${esc(l.local || '—')}</div>
      <div><small>Em campo</small>${l.pokemon ? `<span class="acc-poke">${imgOk(l.pokemon.img) ? `<img src="${esc(l.pokemon.img)}" alt="">` : ''}${l.pokemon.shiny ? '✦ ' : ''}${esc(l.pokemon.nome)} ${esc(l.pokemon.nivel || '')}</span>` : '—'}</div>
    </div>
    ${recHtml}
  </div>`;
}
function renderHome() {
  const box = $('#home-cards');
  box.innerHTML = state.accounts.map(cardConta).join('') || '<div class="empty">Nenhuma conta. Clique em + Conta.</div>';
  box.querySelectorAll('.acc').forEach((el) => el.addEventListener('click', async () => { await act('deck:select', el.dataset.id); irPara('jogo'); }));
  $('#home-add').disabled = state.accounts.length >= state.max;
  const top = Object.values(recordes).sort((a, b) => b.xph - a.xph).slice(0, 5);
  $('#home-top').innerHTML = top.length
    ? top.map((r, i) => `<div class="item"><span class="rank">${i + 1}</span>${imgOk(r.img) ? `<img src="${esc(r.img)}" alt="">` : ''}<div class="grow"><b>${esc(r.local)}</b><small>${r.shiny ? '✦ ' : ''}${esc(r.pokemon)} ${esc(r.nivel || '')}${nomeConta(r) ? ` · ${esc(nomeConta(r))}` : ''}</small></div><b style="color:var(--brand-2)">${nf(r.xph)} XP/h</b></div>`).join('')
    : '<div class="empty">Ainda sem recordes. Cace 5 min num local que ele aparece aqui.</div>';
}
$('#home-add').addEventListener('click', async () => { await act('deck:add'); irPara('jogo'); });

// ---------- Jogar ----------
function renderTabs() {
  const tabs = state.accounts.map((a) => {
    const l = a.leitura;
    const [cls] = statusConta(l);
    return `<button class="tab${a.id === state.selected ? ' on' : ''}" data-id="${esc(a.id)}" title="${esc(a.name)}"><i class="dot ${cls === 'ok' ? 'ok' : cls === 'bad' ? 'bad' : ''}"></i><span>${esc(a.name)}</span>${l && l.eta ? `<span class="t-eta">⏱${l.etaAprox ? '~' : ''}${esc(l.eta)}</span>` : ''}</button>`;
  }).join('');
  const add = state.accounts.length < state.max ? '<button class="tab tab-add" id="tab-add" title="Adicionar conta">+ Conta</button>' : '';
  $('#tabs').innerHTML = tabs + add;
  $('#tabs').querySelectorAll('.tab[data-id]').forEach((b) => b.addEventListener('click', () => act('deck:select', b.dataset.id)));
  const ad = $('#tab-add');
  if (ad) ad.addEventListener('click', () => act('deck:add'));
}
function renderToolbar() {
  const a = state.accounts.find((x) => x.id === state.selected);
  if (!a) { $('#toolbar').innerHTML = '<span class="grow">Nenhuma conta.</span>'; return; }
  const l = a.leitura || {};
  const info = l.logado ? `${l.nivel ? `Nível ${l.nivel} · ` : ''}${l.local ? `${l.local} · ` : ''}${nf(l.xphMedido || l.xphPainel)} XP/h${l.eta ? ` · próximo nível em ${l.etaAprox ? '~' : ''}${l.eta}` : ''}` : 'Entre na sua conta do Pokehunt nesta aba.';
  const zooms = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25];
  $('#toolbar').innerHTML = `
    <span class="grow" id="tb-info">${esc(info)}</span>
    <button class="icon-btn" id="tb-left" title="Mover para a esquerda">‹</button>
    <button class="icon-btn" id="tb-right" title="Mover para a direita">›</button>
    <select id="tb-zoom" title="Zoom da página">${zooms.map((z) => `<option value="${z}"${Math.abs((a.zoom || 1) - z) < 0.01 ? ' selected' : ''}>${Math.round(z * 100)}%</option>`).join('')}</select>
    <button class="icon-btn" id="tb-mute" title="${a.muted ? 'Ligar o som' : 'Tirar o som'}">${a.muted ? '🔇' : '🔊'}</button>
    <button class="icon-btn" id="tb-reload" title="Recarregar a conta">⟳</button>
    <button class="btn ghost sm" id="tb-rename">Renomear</button>
    <button class="btn ghost sm" id="tb-remove">Remover</button>`;
  $('#tb-left').onclick = () => act('deck:move', a.id, -1);
  $('#tb-right').onclick = () => act('deck:move', a.id, 1);
  $('#tb-zoom').onchange = (e) => act('deck:zoom', a.id, Number(e.target.value));
  $('#tb-mute').onclick = () => act('deck:mute', a.id, !a.muted);
  $('#tb-reload').onclick = () => { act('deck:reload', a.id); toast('Recarregando...'); };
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

// ---------- Ajustes ----------
function renderAjustes() {
  const sw = (id, on, t, d) => `<div class="item"><div class="grow"><b>${t}</b><small>${d}</small></div><label class="switch"><input type="checkbox" id="${id}"${on ? ' checked' : ''}><span></span></label></div>`;
  $('#ajustes').innerHTML = [
    sw('aj-bandeja', state.bandeja, 'Fechar vai para a bandeja', 'O X esconde a janela e as contas continuam caçando. Para sair de vez, use o ícone na bandeja.'),
    sw('aj-pc', state.iniciarComPC, 'Abrir junto com o Windows', 'Abre escondido na bandeja, já com as contas caçando.'),
    sw('aj-nivel', state.avisos.nivel, 'Avisar quando subir de nível', 'Uma notificação do Windows com o nível novo.'),
    sw('aj-shiny', state.avisos.shiny, 'Avisar quando capturar um shiny', 'Só os shinys que as suas contas pegam, não os que outras pessoas do servidor pegam.'),
    sw('aj-caiu', state.avisos.caiu, 'Avisar se uma conta sair do jogo', 'Se a página da conta ficar 2 min sem mostrar o jogo.'),
    `<div class="item"><div class="grow"><b>Apagar todos os recordes</b><small>Não dá para desfazer. Exporte antes se quiser guardar.</small></div><button class="btn ghost sm" id="aj-zerar">Apagar</button></div>`,
    `<div class="item"><div class="grow"><b>PokeDeck ${esc(state.versao)}</b><small>Até ${state.max} contas. Os logins ficam só neste PC.</small></div></div>`,
  ].join('');
  const on = (id, fn) => $(id).addEventListener('change', (e) => fn(e.target.checked));
  on('#aj-bandeja', (v) => act('deck:settings', { bandeja: v }));
  on('#aj-pc', (v) => act('deck:settings', { iniciarComPC: v }));
  on('#aj-nivel', (v) => act('deck:settings', { avisos: { nivel: v } }));
  on('#aj-shiny', (v) => act('deck:settings', { avisos: { shiny: v } }));
  on('#aj-caiu', (v) => act('deck:settings', { avisos: { caiu: v } }));
  $('#aj-zerar').addEventListener('click', async () => {
    const b = $('#aj-zerar');
    if (b.dataset.conf) { recordes = await window.deck.invoke('deck:recorde:apagar', '*'); toast('Recordes apagados.'); renderAjustes(); }
    else { b.dataset.conf = '1'; b.textContent = 'Confirmar'; setTimeout(() => { if (b.isConnected) { delete b.dataset.conf; b.textContent = 'Apagar'; } }, 4000); }
  });
}

// ---------- Desenho ----------
function render() {
  if (!state) return;
  if (page === 'home') renderHome();
  if (page === 'jogo') { renderTabs(); renderToolbar(); requestAnimationFrame(syncView); }
  if (page === 'recordes') renderRecordes();
  if (page === 'ajustes') renderAjustes();
}
// Leituras chegam a cada 5 s: redesenha só o que mostra números (sem mexer em campo sendo editado).
function renderVivo() {
  if (!state) return;
  if (page === 'home') renderHome();
  if (page === 'jogo') { renderTabs(); if (!$('#tb-nome')) renderToolbar(); }
}
setInterval(renderVivo, 15000);

(async () => {
  recordes = await window.deck.invoke('deck:recordes');
  await refresh();
  syncView();
})();
