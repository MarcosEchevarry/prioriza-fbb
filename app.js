// Prioriza FBB-100: lógica do app (dados ficam só no aparelho)
{
const F = window.FBB || {disciplinas: [], questoes: []};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const L = 'ABCD';
const MIN = 60e3, DAY = 864e5;
const STEPS = [10*MIN, DAY, 3*DAY, 7*DAY, 21*DAY, 45*DAY, 90*DAY, 180*DAY];
const DS = F.disciplinas, AS = {}, DBY = {};
for (const d of DS) { DBY[d.id] = d; for (const a of d.assuntos) { a.d = d; a.peso = d.peso / d.assuntos.length; AS[a.id] = a; } }

// ---------- estado
const LK = 'pfbb.v1';
let S = {q: {}, u: {}, cfg: {meta: 20, t: 0}, dias: {}, sims: [], pend: {}, sim: null};
try { const raw = localStorage.getItem(LK); if (raw) Object.assign(S, JSON.parse(raw)); } catch (e) {}
S.q ||= {}; S.u ||= {}; S.pend ||= {}; S.dias ||= {}; S.sims ||= []; S.cfg ||= {meta: 20, t: 0};

function allQ() { return F.questoes.concat(Object.values(S.u).filter(x => x && !x.del && AS[x.a])); }
let QBY = {};
function reindex() { QBY = {}; for (const q of allQ()) QBY[q.id] = q; }
reindex();
const rec = id => S.q[id] || (S.q[id] = {h: [], s: -1, d: 0, c: '', ct: 0, t: 0});
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };

function saveLocal() { try { localStorage.setItem(LK, JSON.stringify(S)); } catch (e) {} }
function touch(doc) { S.pend[doc] = 1; saveLocal(); queueSync(); }

// ---------- sincronização com a conta (db por pessoa)
let DB = null, BASE = '', syncT = 0, busy = false, online = false;
function badge(t) { $('#badge').textContent = t; }
function docData(k) {
  if (k === 'cfg') return {k, cfg: S.cfg, dias: S.dias, sims: S.sims.slice(-30), t: Date.now()};
  if (k.startsWith('q-')) { const r = S.q[k.slice(2)]; return r && {k, h: r.h.slice(-60), s: r.s, d: r.d, c: r.c, ct: r.ct, t: r.t}; }
  if (k.startsWith('u-')) { const u = S.u[k.slice(2)]; return u && Object.assign({k}, u); }
}
function queueSync() { if (!DB) return; clearTimeout(syncT); syncT = setTimeout(flush, 900); }
async function flush() {
  if (!DB || busy) return;
  const keys = Object.keys(S.pend); if (!keys.length) { badge('✓ Salvo na sua conta'); return; }
  busy = true; badge('Salvando…');
  let fail = 0;
  for (const k of keys) {
    const data = docData(k); if (!data) { delete S.pend[k]; continue; }
    try { await DB.doc(BASE + '/' + k).set(JSON.parse(JSON.stringify(data))); delete S.pend[k]; }
    catch (e) { fail++; }
  }
  saveLocal(); busy = false;
  badge(fail ? 'Sem conexão: salvo neste aparelho' : '✓ Salvo na sua conta');
  if (fail) setTimeout(flush, 15000); else if (Object.keys(S.pend).length) queueSync();
}
function mergeH(a, b) {
  const m = new Map(); for (const x of (a || []).concat(b || [])) m.set(x[0] + ':' + x[1], x);
  return [...m.values()].sort((x, y) => x[0] - y[0]);
}
function mergeDoc(k, v) {
  if (!v || typeof v !== 'object') return;
  if (k === 'cfg') {
    if ((v.cfg?.t || 0) > (S.cfg.t || 0)) S.cfg = Object.assign({meta: 20}, v.cfg);
    for (const [d, n] of Object.entries(v.dias || {})) S.dias[d] = Math.max(S.dias[d] || 0, +n || 0);
    const seen = new Set(S.sims.map(s => s.t));
    for (const s of (v.sims || [])) if (!seen.has(s.t)) S.sims.push(s);
    S.sims.sort((a, b) => a.t - b.t);
  } else if (k.startsWith('q-')) {
    const id = k.slice(2), r = rec(id);
    r.h = mergeH(r.h, v.h);
    if ((v.t || 0) > (r.t || 0)) { r.s = v.s; r.d = v.d; r.t = v.t; }
    if ((v.ct || 0) > (r.ct || 0)) { r.c = String(v.c || ''); r.ct = v.ct; }
  } else if (k.startsWith('u-')) {
    const id = k.slice(2), cur = S.u[id];
    if (!cur || (v.t || 0) > (cur.t || 0)) { const {k: _, ...rest} = v; S.u[id] = rest; }
  }
}
async function initSync() {
  if (!window.claude || !claude.use) { badge('Salvo neste aparelho'); return; }
  badge('Conectando…');
  const tm = setTimeout(() => { if (!online) badge('Salvo neste aparelho'); }, 10000);
  try {
    const db = await claude.use('db'), user = await claude.use('user');
    if (!db || !user) { clearTimeout(tm); badge('Salvo neste aparelho'); return; }
    const id = await user.id();
    BASE = 'data/users/' + id;
    const snap = await db.collection(BASE).get();
    clearTimeout(tm);
    for (const d of (snap.docs || [])) { const v = d.data(); mergeDoc(d.id || v.k, v); }
    DB = db; online = true; reindex(); saveLocal();
    badge('✓ Salvo na sua conta'); render(); flush();
  } catch (e) { clearTimeout(tm); badge('Salvo neste aparelho'); }
}

// ---------- domínio e prioridade
function score(x) { return x[1] ? (x[2] ? .5 : 1) : 0; }
function domOf(ids) {
  const at = []; for (const id of ids) { const r = S.q[id]; if (r) for (const x of r.h) at.push(x); }
  at.sort((a, b) => b[0] - a[0]);
  let sw = 0, ss = 0; at.slice(0, 24).forEach((x, i) => { const w = .88 ** i; sw += w; ss += w * score(x); });
  return {dom: sw ? ss / (sw + 1.5) : 0, n: at.length};
}
const qsOf = aid => allQ().filter(q => q.a === aid);
function stats() {
  const A = {};
  for (const a of Object.values(AS)) {
    const ids = qsOf(a.id).map(q => q.id), dm = domOf(ids);
    const seen = ids.filter(id => S.q[id]?.h.length).length;
    A[a.id] = {dom: dm.dom, n: dm.n, tot: ids.length, seen, prio: a.peso * (1 - dm.dom)};
  }
  const D = {}; let nota = 0;
  for (const d of DS) { const v = d.assuntos.reduce((s, a) => s + A[a.id].dom, 0) / d.assuntos.length; D[d.id] = v; nota += d.peso * v; }
  return {A, D, nota};
}
const lv = dm => dm.n === 0 ? 0 : dm.dom < .5 ? 1 : dm.dom < .75 ? 2 : 3;
const pct = v => Math.round(v * 100) + '%';

function lastAt(id) { const h = S.q[id]?.h; return h && h.length ? h[h.length - 1] : null; }
function inScope(q, sc) {
  if (!sc || sc === 'auto') return true;
  if (sc === 'rev') { const r = S.q[q.id]; return r && r.d && r.d <= Date.now(); }
  if (sc === 'err') { const l = lastAt(q.id); return l && (!l[1] || l[2]); }
  if (sc.startsWith('d:')) return AS[q.a].d.id === sc.slice(2);
  if (sc.startsWith('a:')) return q.a === sc.slice(2);
  return true;
}
function pickNext(sc, avoid) {
  const now = Date.now(), pool = allQ().filter(q => inScope(q, sc) && q.id !== avoid);
  if (!pool.length) return null;
  const due = pool.filter(q => { const r = S.q[q.id]; return r && r.d && r.d <= now; }).sort((a, b) => S.q[a.id].d - S.q[b.id].d);
  if (due.length && sc !== 'err') {
    const q = due[0], l = lastAt(q.id);
    return {q, why: `Revisão programada: você ${l && !l[1] ? 'errou' : l && l[2] ? 'chutou' : 'acertou'} esta questão ${ago(l ? l[0] : now)}. ${due.length > 1 ? due.length + ' revisões vencidas.' : ''}`};
  }
  const st = stats(), recent = q => { const l = lastAt(q.id); return l && now - l[0] < 20 * MIN; };
  const byA = {}; for (const q of pool) (byA[q.a] ||= []).push(q);
  const ranked = Object.keys(byA).sort((a, b) => st.A[b].prio - st.A[a].prio);
  const r = Math.random(), k = ranked.length > 2 && r > .9 ? 2 : ranked.length > 1 && r > .7 ? 1 : 0;
  for (let j = 0; j < ranked.length; j++) {
    const aid = ranked[(k + j) % ranked.length];
    let c = byA[aid].filter(q => !recent(q)); if (!c.length) continue;
    const un = c.filter(q => !S.q[q.id]?.h.length);
    const wr = c.filter(q => { const l = lastAt(q.id); return l && (!l[1] || l[2]); });
    const pickFrom = un.length ? un : wr.length ? wr : c.sort((a, b) => lastAt(a.id)[0] - lastAt(b.id)[0]).slice(0, 3);
    const q = pickFrom[Math.floor(Math.random() * pickFrom.length)];
    const a = AS[aid], s = st.A[aid], pos = Object.keys(st.A).sort((x, y) => st.A[y].prio - st.A[x].prio).indexOf(aid) + 1;
    const why = sc && sc !== 'auto' ? `Treino filtrado. Domínio atual em “${a.nome}”: ${s.n ? pct(s.dom) : 'sem respostas ainda'}.`
      : `Prioridade nº ${pos}: ${s.n ? 'domínio de ' + pct(s.dom) : 'assunto ainda não treinado'} em “${a.nome}”, que vale cerca de ${a.peso.toFixed(1).replace('.', ',')} questões na prova.`;
    return {q, why};
  }
  const q = pool[Math.floor(Math.random() * pool.length)];
  return {q, why: 'Todas as questões deste filtro foram respondidas há pouco. Revendo uma aleatória.'};
}
function ago(t) { const s = (Date.now() - t) / 1000; if (s < 3600) return 'há ' + Math.max(1, Math.round(s / 60)) + ' min'; if (s < 86400) return 'há ' + Math.round(s / 3600) + ' h'; const d = Math.round(s / 86400); return 'há ' + d + (d > 1 ? ' dias' : ' dia'); }
function until(t) { const s = (t - Date.now()) / 1000; if (s < 3600) return 'em ' + Math.max(1, Math.round(s / 60)) + ' min'; if (s < 86400) return 'em ' + Math.round(s / 3600) + ' h'; const d = Math.round(s / 86400); return 'em ' + d + (d > 1 ? ' dias' : ' dia'); }

function record(id, ok, ch, mode) {
  const r = rec(id), now = Date.now();
  r.h.push([now, ok ? 1 : 0, ch ? 1 : 0, mode]);
  if (!ok) r.s = 0; else if (ch) r.s = Math.max(1, Math.min(r.s, 1)); else r.s = r.s < 0 ? 3 : Math.min(r.s + 1, STEPS.length - 1);
  r.d = now + STEPS[r.s]; r.t = now;
  const td = today(); S.dias[td] = (S.dias[td] || 0) + 1; S.cfg.t ||= 0;
  touch('q-' + id); touch('cfg');
}
function streak() {
  let n = 0; const d = new Date(), meta = S.cfg.meta || 20;
  const key = x => x.getFullYear() + '-' + String(x.getMonth()+1).padStart(2,'0') + '-' + String(x.getDate()).padStart(2,'0');
  if ((S.dias[key(d)] || 0) < meta) d.setDate(d.getDate() - 1);
  while ((S.dias[key(d)] || 0) >= meta) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function theoryHtml(a, open) {
  return `<details class="theory"${open ? ' open' : ''}><summary>Resumo: ${esc(a.nome)}</summary><ul>${a.teoria.map(t => '<li>' + t + '</li>').join('')}</ul></details>`;
}

// ---------- abas
let TAB = 'treinar';
const tabs = ['treinar', 'painel', 'simulado', 'teoria', 'banco', 'fontes'];
function go(t) { TAB = tabs.includes(t) ? t : 'treinar'; if (location.hash.slice(1) !== TAB) history.replaceState(null, '', '#' + TAB); render(); scrollTo(0, 0); }
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== TAB && tabs.includes(h)) { TAB = h; render(); } });
function render() {
  document.querySelectorAll('#tabs button').forEach(b => { if (b.dataset.tab === TAB) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  ({treinar: rTreinar, painel: rPainel, simulado: rSimulado, teoria: rTeoria, banco: rBanco, fontes: rFontes})[TAB]();
  document.querySelector('#tabs [aria-current]')?.scrollIntoView({inline: 'nearest', block: 'nearest'});
}

// ---------- TREINAR
let T = {sc: 'auto', cur: null, sel: -1, cut: new Set(), ch: false, done: false, ok: false, round: [], t0: 0};
function scopeOptions(v) {
  let h = `<option value="auto">Prioridade automática</option><option value="rev">Só revisões vencidas</option><option value="err">Só as que errei ou chutei</option>`;
  for (const d of DS) { h += `<optgroup label="${esc(d.nome)}"><option value="d:${d.id}">Toda a disciplina</option>`; for (const a of d.assuntos) h += `<option value="a:${a.id}">${esc(a.nome)}</option>`; h += '</optgroup>'; }
  return h.replace(`value="${v}"`, `value="${v}" selected`);
}
function newQ() {
  const n = pickNext(T.sc, T.cur?.q.id);
  T.cur = n; T.sel = -1; T.cut = new Set(); T.ch = false; T.done = false; T.t0 = Date.now();
}
function rTreinar() {
  if (T.round.length >= 10 && T.done === 'sum') return rSummary();
  if (!T.cur) newQ();
  const v = $('#view');
  if (!T.cur) { v.innerHTML = `<div class="card"><div class="row"><select id="sc">${scopeOptions(T.sc)}</select></div><div class="empty">Nenhuma questão neste filtro agora.${T.sc === 'rev' ? ' Não há revisões vencidas.' : ''}</div></div>`; bindScope(); return; }
  const {q, why} = T.cur, a = AS[q.a], r = S.q[q.id];
  const dots = Array.from({length: 10}, (_, i) => `<i class="${i < T.round.length ? (T.round[i].ok ? 'ok' : 'bad') : i === T.round.length ? 'cur' : ''}"></i>`).join('');
  let fb = '';
  if (T.done) {
    const okTxt = T.ok ? (T.ch ? 'Acertou, mas no chute' : 'Acertou') : 'Errou';
    fb = `<div class="fb ${T.ok ? 'ok' : 'bad'}"><b class="t">${okTxt}${T.ok ? '' : ': a resposta é ' + L[q.c]}</b>${esc(q.x)}${q.f ? `<div class="xs mut" style="margin-top:6px">Fonte: ${esc(q.f)}</div>` : ''}<div class="xs mut" style="margin-top:6px">Próxima revisão desta questão ${until(r.d)}.</div></div>
    ${theoryHtml(a, !T.ok)}
    <h3>Meu comentário</h3><textarea id="com" placeholder="Anote aqui o que te confundiu ou um macete…">${esc(r.c)}</textarea><div class="saved" id="csv"></div>`;
  }
  v.innerHTML = `<div class="card">
   <div class="row" style="justify-content:space-between;margin-bottom:10px"><select id="sc" aria-label="O que treinar">${scopeOptions(T.sc)}</select><span class="sm mut">Rodada: ${Math.min(T.round.length + (T.done ? 0 : 1), 10)} de 10</span></div>
   <div class="round">${dots}</div>
   <div class="qhead"><span class="chip">${esc(a.d.nome)}</span><span class="chip">${esc(a.nome)}</span>${q.u ? '<span class="chip">Minha questão</span>' : ''}</div>
   <p class="why">${esc(why)}</p>
   <p class="enun">${esc(q.e)}</p>
   <div class="alts">${q.o.map((o, i) => {
     let c = 'alt'; if (T.done) { c += ' done'; if (i === q.c) c += ' ok'; else if (i === T.sel) c += ' bad'; } else { if (i === T.sel) c += ' sel'; if (T.cut.has(i)) c += ' cut'; }
     return `<div class="${c}"><button class="pick" data-i="${i}"${T.done ? ' tabindex="-1"' : ''}><span class="let">${L[i]}</span><span>${esc(o)}</span></button>${T.done ? '' : `<button class="x" data-x="${i}" aria-label="Riscar alternativa ${L[i]}" title="Riscar">×</button>`}</div>`;
   }).join('')}</div>
   ${T.done ? fb + `<div class="acts"><button class="btn" id="nx">Próxima questão →</button><span class="xs mut kb">Atalho: <kbd>Enter</kbd></span></div>`
     : `<div class="acts"><label class="chk"><input type="checkbox" id="ch"${T.ch ? ' checked' : ''}> Estou chutando</label><button class="btn" id="ok"${T.sel < 0 ? ' disabled' : ''}>Responder</button><span class="xs mut kb">Atalhos: <kbd>A</kbd>–<kbd>D</kbd> escolhe, <kbd>C</kbd> chute, <kbd>Enter</kbd> responde</span></div>`}
  </div>`;
  bindScope();
  v.querySelectorAll('.pick').forEach(b => b.onclick = () => { if (T.done) return; const i = +b.dataset.i; T.sel = i; T.cut.delete(i); rTreinar(); });
  v.querySelectorAll('.x').forEach(b => b.onclick = () => { const i = +b.dataset.x; T.cut.has(i) ? T.cut.delete(i) : T.cut.add(i); if (T.sel === i) T.sel = -1; rTreinar(); });
  const ch = $('#ch'); if (ch) ch.onchange = () => T.ch = ch.checked;
  const ok = $('#ok'); if (ok) ok.onclick = answer;
  const nx = $('#nx'); if (nx) nx.onclick = next;
  const com = $('#com'); if (com) { let tt; com.oninput = () => { clearTimeout(tt); tt = setTimeout(() => { const rr = rec(q.id); rr.c = com.value; rr.ct = Date.now(); rr.t = Math.max(rr.t, 1); touch('q-' + q.id); $('#csv').textContent = 'Comentário salvo'; }, 600); }; }
}
function bindScope() { const s = $('#sc'); if (s) s.onchange = () => { T.sc = s.value; T.round = []; newQ(); rTreinar(); }; }
function answer() {
  if (T.done || T.sel < 0) return;
  const q = T.cur.q; T.ok = T.sel === q.c; T.done = true;
  record(q.id, T.ok, T.ch, 't');
  T.round.push({id: q.id, ok: T.ok, ch: T.ch});
  rTreinar();
}
function next() { if (T.round.length >= 10) { T.done = 'sum'; rTreinar(); return; } newQ(); rTreinar(); }
function rSummary() {
  const n = T.round.length, ok = T.round.filter(x => x.ok && !x.ch).length, ch = T.round.filter(x => x.ch).length;
  const bad = T.round.filter(x => !x.ok).map(x => QBY[x.id]).filter(Boolean);
  const as = [...new Set(bad.map(q => q.a))].map(id => AS[id]);
  $('#view').innerHTML = `<div class="card"><h2>Fim da rodada</h2>
   <p class="big">${ok + T.round.filter(x => x.ok && x.ch).length}/${n}</p><p class="mut">${ok} certas com segurança, ${ch} no chute, ${n - T.round.filter(x => x.ok).length} erradas. As erradas voltam em 10 minutos.</p>
   ${as.length ? `<h3>Vale reler agora</h3>${as.map(a => theoryHtml(a, false)).join('')}` : '<p>Nenhum erro nesta rodada.</p>'}
   <div class="acts"><button class="btn" id="nr">Nova rodada</button><button class="btn sec" id="gp">Ver painel</button></div></div>`;
  $('#nr').onclick = () => { T.round = []; T.done = false; newQ(); rTreinar(); };
  $('#gp').onclick = () => { T.round = []; T.done = false; T.cur = null; go('painel'); };
}
document.addEventListener('keydown', e => {
  if (TAB !== 'treinar' || !T.cur || e.target.closest('textarea,input,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (!T.done) {
    const i = 'abcd'.indexOf(k) >= 0 ? 'abcd'.indexOf(k) : '1234'.indexOf(k);
    if (i >= 0 && e.key.length === 1) { T.sel = i; T.cut.delete(i); rTreinar(); }
    else if (k === 'c') { T.ch = !T.ch; rTreinar(); }
    else if (k === 'enter' && T.sel >= 0) { e.preventDefault(); answer(); }
  } else if (k === 'enter' && T.done !== 'sum') { e.preventDefault(); next(); }
});

// ---------- PAINEL
function rPainel() {
  const st = stats(), total = allQ().length, seenAll = allQ().filter(q => S.q[q.id]?.h.length).length;
  let at = 0, ac = 0; for (const r of Object.values(S.q)) for (const x of r.h) { at++; ac += x[1] && !x[2] ? 1 : 0; }
  const due = allQ().filter(q => { const r = S.q[q.id]; return r && r.d && r.d <= Date.now(); }).length;
  const hoje = S.dias[today()] || 0, meta = S.cfg.meta || 20;
  const nota = st.nota, need = 42;
  const top = Object.entries(st.A).sort((a, b) => b[1].prio - a[1].prio).slice(0, 8);
  $('#view').innerHTML = `
  <div class="grid2">
   <div class="card"><h2>Rumo à aprovação</h2>
    <p class="sm mut" style="margin:0 0 6px">Nota estimada na prova de 60 questões, pelo seu domínio em cada assunto e pelo peso estimado de cada disciplina.</p>
    <div class="row" style="align-items:baseline"><span class="big">${Math.round(nota)}</span><span class="mut">de 60 · ${pct(nota / 60)}</span></div>
    <div class="meter"><i style="width:${Math.min(100, nota / 60 * 100)}%"></i><b style="left:70%" title="70% para aprovar"></b></div>
    <p class="sm" style="margin:4px 0 0">${nota >= need ? 'Você já está acima da linha de aprovação (42 de 60). Mantenha as revisões em dia.' : `Faltam cerca de <b>${Math.ceil(need - nota)}</b> acertos para a linha de aprovação (42 de 60, 70%).`}</p>
    <div class="kv"><div><b>${seenAll}/${total}</b><span class="xs mut">questões vistas</span></div><div><b>${at ? pct(ac / at) : '–'}</b><span class="xs mut">acerto geral</span></div><div><b>${at}</b><span class="xs mut">respostas</span></div></div>
   </div>
   <div class="card"><h2>Hoje</h2>
    <div class="row" style="align-items:baseline"><span class="big">${hoje}</span><span class="mut">de ${meta} questões da meta</span></div>
    <div class="meter"><i style="width:${Math.min(100, hoje / meta * 100)}%;background:var(--acc)"></i></div>
    <div class="kv"><div><b>${streak()}</b><span class="xs mut">dias seguidos na meta</span></div><div><b>${due}</b><span class="xs mut">revisões vencidas</span></div><div><b>${S.sims.length}</b><span class="xs mut">simulados feitos</span></div></div>
    <div class="acts"><button class="btn" id="tn">Treinar agora</button>${due ? '<button class="btn sec" id="tr">Fazer revisões</button>' : ''}</div>
   </div>
  </div>
  <div class="card"><h2>Onde focar agora</h2><p class="sm mut" style="margin-top:-4px">Ordem = peso do assunto na prova × o quanto falta dominar.</p>
   ${top.map(([id, s], i) => `<div class="foc"><span class="n">${i + 1}</span><div><div class="sm"><b>${esc(AS[id].nome)}</b> <span class="mut">· ${esc(AS[id].d.nome)}</span></div><div class="xs mut">${s.n ? 'Domínio ' + pct(s.dom) : 'Ainda não treinado'} · ${s.seen}/${s.tot} questões vistas</div></div><button class="btn sm sec" data-a="${id}">Treinar</button><div class="bar"><i style="width:${Math.round(s.dom * 100)}%"></i></div></div>`).join('')}
  </div>
  <div class="card map"><h2>Mapa do edital</h2>
   <div class="legend"><span style="--c:var(--chip)">não treinado</span><span style="--c:var(--badb)">abaixo de 50%</span><span style="--c:var(--ambb)">50–74%</span><span style="--c:var(--okb)">75% ou mais</span></div>
   ${DS.map(d => `<div class="d"><div class="row" style="justify-content:space-between"><b class="sm">${esc(d.nome)}</b><span class="xs mut">~${d.peso} questões · domínio ${pct(st.D[d.id])}</span></div><div class="ch">${d.assuntos.map(a => `<button class="lv${lv(st.A[a.id])}" data-a="${a.id}">${esc(a.nome)}${st.A[a.id].n ? ' · ' + pct(st.A[a.id].dom) : ''}</button>`).join('')}</div></div>`).join('')}
   <p class="xs mut" style="margin:10px 0 0">A Febraban não divulga quantas questões cada tema tem. Os pesos são estimativas a partir do conteúdo oficial e de versões anteriores da prova.</p>
  </div>
  <div class="card"><h2>Ajustes e backup</h2>
   <div class="row"><label for="mt" class="sm">Meta diária de questões</label><input type="number" id="mt" min="5" max="200" step="5" value="${meta}" style="width:100px"></div>
   <div class="acts"><button class="btn ghost sm" id="bk">Copiar backup</button><button class="btn ghost sm" id="rs">Restaurar backup</button><button class="btn ghost sm" id="nq">+ Cadastrar questão minha</button></div>
   <p class="xs mut" style="margin:8px 0 0">${online ? 'Seu progresso fica salvo na sua conta Claude e acompanha você no celular e no PC.' : 'Seu progresso fica salvo neste aparelho. Para levar a outro aparelho, use Copiar backup aqui e Restaurar backup lá.'}</p>
  </div>`;
  $('#tn').onclick = () => { T.sc = 'auto'; T.round = []; newQ(); go('treinar'); };
  const tr = $('#tr'); if (tr) tr.onclick = () => { T.sc = 'rev'; T.round = []; newQ(); go('treinar'); };
  $('#view').querySelectorAll('[data-a]').forEach(b => b.onclick = () => { T.sc = 'a:' + b.dataset.a; T.round = []; newQ(); go('treinar'); });
  $('#mt').onchange = e => { const n = Math.max(5, Math.min(200, +e.target.value || 20)); S.cfg.meta = n; S.cfg.t = Date.now(); touch('cfg'); rPainel(); };
  $('#bk').onclick = copyBackup; $('#rs').onclick = restoreBackup; $('#nq').onclick = () => openForm();
}
function modal(html) { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div role="dialog" aria-modal="true">${html}</div>`; m.onclick = e => { if (e.target === m) m.remove(); }; document.body.append(m); return m; }
function copyBackup() {
  const txt = JSON.stringify({app: 'prioriza-fbb', v: 1, q: S.q, u: S.u, cfg: S.cfg, dias: S.dias, sims: S.sims});
  const m = modal(`<h2 style="margin-top:0;font:600 19px var(--ser)">Backup</h2><p class="sm">Copie o texto abaixo e guarde (por exemplo, numa nota). Para restaurar, use “Restaurar backup”.</p><textarea readonly style="min-height:140px">${esc(txt)}</textarea><div class="acts"><button class="btn" id="cp">Copiar</button><button class="btn ghost" id="fc">Fechar</button><span class="saved" id="cps"></span></div>`);
  m.querySelector('#cp').onclick = async () => { try { await navigator.clipboard.writeText(txt); m.querySelector('#cps').textContent = 'Copiado'; } catch (e) { const ta = m.querySelector('textarea'); ta.select(); m.querySelector('#cps').textContent = 'Selecionado: use Ctrl+C'; } };
  m.querySelector('#fc').onclick = () => m.remove();
}
function restoreBackup() {
  const m = modal(`<h2 style="margin-top:0;font:600 19px var(--ser)">Restaurar backup</h2><p class="sm">Cole o texto do backup. Ele é <b>juntado</b> ao progresso atual; nada é apagado.</p><textarea id="bt" style="min-height:140px"></textarea><div class="acts"><button class="btn" id="go">Juntar</button><button class="btn ghost" id="fc">Cancelar</button><span class="saved" id="st"></span></div>`);
  m.querySelector('#fc').onclick = () => m.remove();
  m.querySelector('#go').onclick = () => {
    try {
      const b = JSON.parse(m.querySelector('#bt').value);
      for (const [id, v] of Object.entries(b.q || {})) { mergeDoc('q-' + id, v); touch('q-' + id); }
      for (const [id, v] of Object.entries(b.u || {})) { mergeDoc('u-' + id, v); touch('u-' + id); }
      mergeDoc('cfg', {cfg: b.cfg, dias: b.dias, sims: b.sims}); touch('cfg');
      reindex(); saveLocal(); m.remove(); render();
    } catch (e) { m.querySelector('#st').textContent = 'Texto inválido'; m.querySelector('#st').style.color = 'var(--bad)'; }
  };
}
function openForm(id) {
  const u = id ? S.u[id] : null;
  const opts = DS.map(d => `<optgroup label="${esc(d.nome)}">${d.assuntos.map(a => `<option value="${a.id}"${u && u.a === a.id ? ' selected' : ''}>${esc(a.nome)}</option>`).join('')}</optgroup>`).join('');
  const m = modal(`<h2 style="margin-top:0;font:600 19px var(--ser)">${u ? 'Editar' : 'Cadastrar'} questão minha</h2>
   <p class="xs mut">Para questões que você mesmo encontrar ou criar. Elas entram no treino e no mapa como as outras.</p>
   <label class="sm">Assunto<br><select id="fa" style="width:100%">${opts}</select></label>
   <p><label class="sm">Enunciado<br><textarea id="fe">${esc(u?.e)}</textarea></label></p>
   ${[0,1,2,3].map(i => `<p style="margin:6px 0"><label class="sm row" style="flex-wrap:nowrap"><input type="radio" name="fc" value="${i}"${(u ? u.c : 0) === i ? ' checked' : ''} aria-label="Correta ${L[i]}"> <b>${L[i]}</b> <input type="text" id="fo${i}" value="${esc(u?.o[i])}" style="flex:1"></label></p>`).join('')}
   <p class="xs mut" style="margin:0">Marque a bolinha da alternativa correta.</p>
   <p><label class="sm">Explicação (opcional)<br><textarea id="fx" style="min-height:60px">${esc(u?.x)}</textarea></label></p>
   <p><label class="sm">Fonte (opcional)<br><input type="text" id="ff" value="${esc(u?.f)}" style="width:100%"></label></p>
   <div class="acts"><button class="btn" id="sv">Salvar</button>${u ? '<button class="btn ghost" id="dl">Excluir</button>' : ''}<button class="btn ghost" id="fc">Cancelar</button><span class="saved" id="fs"></span></div>`);
  m.querySelector('#fc').onclick = () => m.remove();
  const dl = m.querySelector('#dl'); if (dl) dl.onclick = () => { S.u[id].del = 1; S.u[id].t = Date.now(); touch('u-' + id); reindex(); m.remove(); render(); };
  m.querySelector('#sv').onclick = () => {
    const o = [0,1,2,3].map(i => m.querySelector('#fo' + i).value.trim()), e = m.querySelector('#fe').value.trim();
    if (!e || o.some(x => !x)) { m.querySelector('#fs').textContent = 'Preencha o enunciado e as 4 alternativas'; m.querySelector('#fs').style.color = 'var(--bad)'; return; }
    const nid = id || 'u' + Date.now().toString(36);
    S.u[nid] = {id: nid, u: 1, a: m.querySelector('#fa').value, e, o, c: +m.querySelector('input[name=fc]:checked').value, x: m.querySelector('#fx').value.trim(), f: m.querySelector('#ff').value.trim(), t: Date.now()};
    touch('u-' + nid); reindex(); m.remove(); render();
  };
}

// ---------- SIMULADO
let simTick = 0;
function buildSim() {
  const used = new Set(), pick = [];
  const lastT = q => lastAt(q.id)?.[0] || 0;
  for (const d of DS) {
    const pool = allQ().filter(q => AS[q.a].d.id === d.id).sort((a, b) => lastT(a) - lastT(b) || Math.random() - .5);
    const per = {}; let n = 0;
    for (const q of pool) { if (n >= d.peso) break; if ((per[q.a] || 0) > Math.ceil(d.peso / d.assuntos.length)) continue; per[q.a] = (per[q.a] || 0) + 1; pick.push(q.id); used.add(q.id); n++; }
    for (const q of pool) { if (n >= d.peso) break; if (!used.has(q.id)) { pick.push(q.id); used.add(q.id); n++; } }
  }
  const order = pick.map(id => [id, Math.random()]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
  S.sim = {ids: order, ans: {}, i: 0, t0: Date.now(), dur: 2 * 3600e3, fim: 0}; saveLocal();
}
function finishSim() {
  const s = S.sim; if (!s || s.fim) return;
  s.fim = Date.now(); const by = {}; let ok = 0;
  for (const id of s.ids) {
    const q = QBY[id]; if (!q) continue; const a = s.ans[id], hit = a === q.c; if (hit) ok++;
    const d = AS[q.a].d.id; by[d] ||= [0, 0]; by[d][1]++; if (hit) by[d][0]++;
    if (a !== undefined) record(id, hit, false, 's');
  }
  S.sims.push({t: s.t0, ok, n: s.ids.length, min: Math.round((s.fim - s.t0) / 60000), by});
  touch('cfg'); saveLocal();
}
function fmt(ms) { ms = Math.max(0, ms); const h = Math.floor(ms / 3600e3), m = Math.floor(ms % 3600e3 / 60e3), s = Math.floor(ms % 60e3 / 1e3); return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); }
function rSimulado() {
  clearInterval(simTick);
  const v = $('#view'), s = S.sim;
  if (!s) {
    v.innerHTML = `<div class="card"><h2>Simulado no formato da prova</h2>
     <p>60 questões, 2 horas, aprovação com 70% (42 acertos). Na prova real você pode usar calculadora comum ou HP12C. As questões seguem os pesos estimados de cada disciplina e priorizam as que você viu há mais tempo. O gabarito só aparece no fim, como na prova.</p>
     <div class="acts"><button class="btn" id="st">Começar simulado</button></div></div>
     <div class="card"><h2>Histórico</h2>${S.sims.length ? `<table><thead><tr><th>Data</th><th>Acertos</th><th>Resultado</th><th>Tempo</th></tr></thead><tbody>${S.sims.slice().reverse().map(x => `<tr><td>${new Date(x.t).toLocaleDateString('pt-BR')}</td><td class="n">${x.ok}/${x.n} · ${pct(x.ok / x.n)}</td><td>${x.ok / x.n >= .7 ? '<span class="st ok">aprovado</span>' : '<span class="st bad">abaixo de 70%</span>'}</td><td class="n">${x.min} min</td></tr>`).join('')}</tbody></table>` : '<p class="mut">Nenhum simulado feito ainda.</p>'}</div>`;
    $('#st').onclick = () => { buildSim(); rSimulado(); };
    return;
  }
  if (s.fim) return rSimResult();
  const left = () => s.t0 + s.dur - Date.now();
  if (left() <= 0) { finishSim(); return rSimResult(); }
  const id = s.ids[s.i], q = QBY[id], a = AS[q.a], nAns = Object.keys(s.ans).length;
  v.innerHTML = `<div class="card">
   <div class="row" style="justify-content:space-between"><span class="timer" id="tm">${fmt(left())}</span><span class="sm mut">${nAns} de ${s.ids.length} respondidas</span></div>
   <div class="qhead" style="margin-top:12px"><span class="chip">Questão ${s.i + 1} de ${s.ids.length}</span><span class="chip">${esc(a.d.nome)}</span></div>
   <p class="enun">${esc(q.e)}</p>
   <div class="alts">${q.o.map((o, i) => `<div class="alt${s.ans[id] === i ? ' sel' : ''}"><button class="pick" data-i="${i}"><span class="let">${L[i]}</span><span>${esc(o)}</span></button></div>`).join('')}</div>
   <div class="acts"><button class="btn ghost" id="pv"${s.i ? '' : ' disabled'}>← Anterior</button><button class="btn" id="nx">${s.i < s.ids.length - 1 ? 'Próxima →' : 'Revisar respostas'}</button></div>
   <div class="nums">${s.ids.map((x, i) => `<button class="${s.ans[x] !== undefined ? 'a' : ''}${i === s.i ? ' cur' : ''}" data-j="${i}" aria-label="Questão ${i + 1}">${i + 1}</button>`).join('')}</div>
   <div class="acts"><button class="btn sec" id="end">Encerrar e corrigir</button><button class="btn ghost sm" id="ab">Abandonar</button></div>
  </div>`;
  v.querySelectorAll('.pick').forEach(b => b.onclick = () => { s.ans[id] = +b.dataset.i; saveLocal(); if (s.i < s.ids.length - 1) s.i++; rSimulado(); });
  $('#pv').onclick = () => { s.i--; saveLocal(); rSimulado(); };
  $('#nx').onclick = () => { if (s.i < s.ids.length - 1) { s.i++; saveLocal(); rSimulado(); } else { const j = s.ids.findIndex(x => s.ans[x] === undefined); if (j >= 0) { s.i = j; rSimulado(); } } };
  v.querySelectorAll('[data-j]').forEach(b => b.onclick = () => { s.i = +b.dataset.j; saveLocal(); rSimulado(); });
  $('#end').onclick = () => {
    const blank = s.ids.length - Object.keys(s.ans).length;
    const m = modal(`<h2 style="margin-top:0;font:600 19px var(--ser)">Encerrar o simulado?</h2><p>${blank ? `Você deixou <b>${blank}</b> em branco. Elas contam como erro.` : 'Todas as questões foram respondidas.'}</p><div class="acts"><button class="btn" id="y">Encerrar e corrigir</button><button class="btn ghost" id="n">Continuar</button></div>`);
    m.querySelector('#y').onclick = () => { m.remove(); finishSim(); rSimulado(); };
    m.querySelector('#n').onclick = () => m.remove();
  };
  $('#ab').onclick = () => {
    const m = modal(`<h2 style="margin-top:0;font:600 19px var(--ser)">Abandonar o simulado?</h2><p>As respostas deste simulado não serão contadas.</p><div class="acts"><button class="btn" id="y">Abandonar</button><button class="btn ghost" id="n">Continuar</button></div>`);
    m.querySelector('#y').onclick = () => { m.remove(); S.sim = null; saveLocal(); rSimulado(); };
    m.querySelector('#n').onclick = () => m.remove();
  };
  simTick = setInterval(() => { const tm = $('#tm'); if (!tm || TAB !== 'simulado') return clearInterval(simTick); const l = left(); tm.textContent = fmt(l); if (l <= 0) { clearInterval(simTick); finishSim(); rSimulado(); } }, 1000);
}
function rSimResult() {
  const s = S.sim, res = S.sims[S.sims.length - 1];
  const wrong = s.ids.filter(id => s.ans[id] !== QBY[id]?.c);
  $('#view').innerHTML = `<div class="card"><h2>Resultado do simulado</h2>
   <div class="row" style="align-items:baseline"><span class="big">${res.ok}</span><span class="mut">de ${res.n} · ${pct(res.ok / res.n)} · ${res.min} min</span></div>
   <div class="meter"><i style="width:${res.ok / res.n * 100}%"></i><b style="left:70%"></b></div>
   <p>${res.ok / res.n >= .7 ? '<b>Aprovado</b> neste simulado.' : `<b>Abaixo dos 70%.</b> Faltaram ${Math.max(0, 42 - res.ok)} acertos.`} Os erros entraram na revisão espaçada; as em branco contam como erro só na nota.</p>
   <table><thead><tr><th>Disciplina</th><th>Acertos</th></tr></thead><tbody>${DS.filter(d => res.by[d.id]).map(d => `<tr><td>${esc(d.nome)}</td><td class="n">${res.by[d.id][0]}/${res.by[d.id][1]}</td></tr>`).join('')}</tbody></table>
   <div class="acts"><button class="btn" id="ok">Fechar</button></div></div>
   <div class="card"><h2>Questões que você errou (${wrong.length})</h2>${wrong.map(id => { const q = QBY[id]; if (!q) return ''; const a = s.ans[id];
     return `<div class="qi"><p class="sm" style="margin:0 0 4px"><b>${s.ids.indexOf(id) + 1}.</b> ${esc(q.e)}</p><p class="sm" style="margin:0">${a === undefined ? '<span class="st nv">em branco</span>' : `<span class="st bad">sua: ${L[a]}</span>`}<span class="st ok">certa: ${L[q.c]}) ${esc(q.o[q.c])}</span></p><p class="xs mut" style="margin:4px 0 0">${esc(q.x)}</p></div>`; }).join('') || '<p>Nenhum erro.</p>'}</div>`;
  $('#ok').onclick = () => { S.sim = null; saveLocal(); rSimulado(); };
}

// ---------- TEORIA
function rTeoria() {
  const st = stats();
  $('#view').innerHTML = `<div class="card"><p class="sm mut" style="margin:0">Resumos escritos a partir das normas oficiais. Toque num assunto para abrir e use “Treinar” para praticar só ele.</p></div>` +
  DS.map(d => `<div class="card"><h2>${esc(d.nome)} <span class="xs mut" style="font-family:Inter">~${d.peso} questões</span></h2>${d.assuntos.map(a => { const s = st.A[a.id];
    return `<details class="theory"><summary>${esc(a.nome)}&nbsp;<span class="xs mut" style="font-weight:400">· ${s.n ? pct(s.dom) : 'não treinado'}</span></summary><ul>${a.teoria.map(t => '<li>' + t + '</li>').join('')}</ul><div class="acts" style="margin:8px 0 6px"><button class="btn sm sec" data-a="${a.id}">Treinar este assunto (${s.tot})</button></div></details>`; }).join('')}</div>`).join('');
  $('#view').querySelectorAll('[data-a]').forEach(b => b.onclick = () => { T.sc = 'a:' + b.dataset.a; T.round = []; newQ(); go('treinar'); });
}

// ---------- BANCO
let B = {f: 'todas', d: '', s: '', open: null};
function stOf(id) { const l = lastAt(id); if (!l) return ['nv', 'nunca vista']; if (!l[1]) return ['bad', 'errou']; if (l[2]) return ['ch', 'chute']; return ['ok', 'acertou']; }
function rBanco() {
  const v = $('#view');
  v.innerHTML = `<div class="card"><div class="row"><input type="search" id="bs" placeholder="Buscar no enunciado ou nas alternativas" value="${esc(B.s)}" style="flex:1 1 220px">
   <select id="bf"><option value="todas">Todas</option><option value="err">Errei na última</option><option value="ch">Chutei na última</option><option value="nv">Nunca vistas</option><option value="com">Com meu comentário</option><option value="mine">Minhas questões</option></select>
   <select id="bd"><option value="">Todas as disciplinas</option>${DS.map(d => `<option value="${d.id}">${esc(d.nome)}</option>`).join('')}</select></div>
   <div class="acts" style="margin-top:8px"><button class="btn ghost sm" id="nq">+ Cadastrar questão minha</button><span class="xs mut" id="bc"></span></div>
   <div id="bl"></div></div>`;
  $('#bf').value = B.f; $('#bd').value = B.d;
  const list = () => {
    const s = B.s.trim().toLowerCase();
    const qs = allQ().filter(q => {
      if (B.d && AS[q.a].d.id !== B.d) return false;
      const k = stOf(q.id)[0];
      if (B.f === 'err' && k !== 'bad' || B.f === 'ch' && k !== 'ch' || B.f === 'nv' && k !== 'nv' || B.f === 'com' && !S.q[q.id]?.c || B.f === 'mine' && !q.u) return false;
      return !s || (q.e + ' ' + q.o.join(' ')).toLowerCase().includes(s);
    });
    $('#bc').textContent = qs.length + ' questões';
    $('#bl').innerHTML = qs.slice(0, 200).map(q => { const [k, t] = stOf(q.id), r = S.q[q.id];
      return `<div class="qi"><button data-q="${q.id}"><span class="st ${k}">${t}</span><span class="xs mut">${esc(AS[q.a].nome)}</span><div class="sm" style="margin-top:3px">${esc(q.e)}</div></button>${B.open === q.id ? `
       <ol type="A" class="sm" style="margin:8px 0;padding-left:22px">${q.o.map((o, i) => `<li style="margin:3px 0${i === q.c ? ';color:var(--ok);font-weight:600' : ''}">${esc(o)}${i === q.c ? ' ✓' : ''}</li>`).join('')}</ol>
       <p class="xs" style="margin:0">${esc(q.x)}${q.f ? ' <span class="mut">Fonte: ' + esc(q.f) + '</span>' : ''}</p>
       <p class="xs mut" style="margin:4px 0">${r?.h.length ? `Respondida ${r.h.length}× · última ${ago(r.h[r.h.length - 1][0])}${r.d ? ' · revisão ' + (r.d <= Date.now() ? 'vencida' : until(r.d)) : ''}` : 'Ainda não respondida.'}</p>
       <textarea data-c="${q.id}" placeholder="Meu comentário">${esc(r?.c)}</textarea>
       <div class="acts" style="margin-top:6px"><button class="btn sm sec" data-tq="${q.id}">Treinar esta agora</button>${q.u ? `<button class="btn sm ghost" data-ed="${q.id}">Editar</button>` : ''}<span class="saved" data-cs="${q.id}"></span></div>` : ''}</div>`; }).join('') + (qs.length > 200 ? '<p class="xs mut">Mostrando 200. Use a busca para refinar.</p>' : '');
    $('#bl').querySelectorAll('[data-q]').forEach(b => b.onclick = () => { B.open = B.open === b.dataset.q ? null : b.dataset.q; list(); });
    $('#bl').querySelectorAll('[data-c]').forEach(ta => { let tt; ta.oninput = () => { clearTimeout(tt); tt = setTimeout(() => { const r = rec(ta.dataset.c); r.c = ta.value; r.ct = Date.now(); touch('q-' + ta.dataset.c); const sv = $('#bl').querySelector(`[data-cs="${ta.dataset.c}"]`); if (sv) sv.textContent = 'Comentário salvo'; }, 600); }; });
    $('#bl').querySelectorAll('[data-tq]').forEach(b => b.onclick = () => { const q = QBY[b.dataset.tq]; T.sc = 'auto'; T.round = []; T.cur = {q, why: 'Escolhida por você no banco de questões.'}; T.sel = -1; T.cut = new Set(); T.ch = false; T.done = false; go('treinar'); });
    $('#bl').querySelectorAll('[data-ed]').forEach(b => b.onclick = () => openForm(b.dataset.ed));
  };
  let st; $('#bs').oninput = e => { clearTimeout(st); st = setTimeout(() => { B.s = e.target.value; list(); }, 200); };
  $('#bf').onchange = e => { B.f = e.target.value; list(); };
  $('#bd').onchange = e => { B.d = e.target.value; list(); };
  $('#nq').onclick = () => openForm();
  list();
}

// ---------- FONTES
function rFontes() {
  const lk = (u, t) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
  $('#view').innerHTML = `<div class="card"><h2>Sobre a prova</h2><p>FBB-100 (Correspondente Completo + LGPD), da Febraban: questões de múltipla escolha com <b>4 alternativas</b>, <b>2 horas</b>, aprovação com <b>pelo menos 70%</b>, 2 tentativas em até 90 dias, certificado válido por <b>3 anos</b> e publicado na CRCP. A página da Febraban informa <b>60 questões</b>; o conteúdo programático (versão de março/2024) ainda fala em 50. O simulado do app usa 60.</p>
   <h3>Regras do regulamento (versão 03/2025)</h3><ul class="tlist sm">
    <li>Só pode ser feita em <b>computador ou notebook</b>, com câmera e microfone. Celular ou tablet bloqueiam a prova.</li>
    <li>Pode usar <b>calculadora comum ou HP12C</b>, mostrada à câmera na identificação. Calculadora científica e aplicativo de celular não são permitidos.</li>
    <li>Sem consulta a materiais ou pessoas, sem fone de ouvido, sem ler as questões em voz alta, sem sair da tela da prova e sem desviar o olhar ou mudar de lugar.</li>
    <li>Tenha em mãos documento oficial com foto. Queda de energia ou de internet <b>conta como tentativa</b>.</li>
    <li>Aprovações passam por auditoria em até 3 dias úteis. No fim, você vê o percentual de acerto por tema, mas não o gabarito.</li>
    <li>Recurso de questão por e-mail (contato@febrabaneducacao.com), respondido em até 7 dias úteis.</li>
    <li>Desistência com reembolso em até 7 dias da inscrição, se a prova não tiver sido iniciada.</li>
   </ul>
   <p class="note">As questões e os resumos deste app foram escritos a partir do conteúdo programático oficial e das normas listadas abaixo, conferidas em dezembro de 2026. Não são questões reais da prova. As regras do consignado do INSS e dos servidores federais (margem, prazo máximo, cartões) mudaram várias vezes em 2025 e 2026: confira a regra vigente antes de operar.</p></div>
  <div class="card"><h2>Material oficial e gratuito</h2>
   <table><thead><tr><th>Fonte</th><th>Login?</th><th>Para quê</th></tr></thead><tbody>
    <tr><td>${lk('https://febrabaneducacao.com.br/certificacoes/correspondentes/fbb100-correspondente-completo-lgpd', 'Página da FBB100 (Febraban Educação)')}</td><td>Não</td><td>Inscrição, PDF “Conteúdo da prova” e regulamento</td></tr>
    <tr><td>${lk('https://www.traderbrasil.com/blog/downloads/resumo-fbb100-febraban.pdf', 'Resumo FBB-100 em PDF (TraderBrasil)')}</td><td>Não</td><td>Revisão rápida, 10 páginas</td></tr>
    <tr><td>${lk('https://simulados.topinvest.com.br/simulados/febraban-fbb100', 'Simulado FBB100 (TopInvest)')}</td><td>Sim, conta grátis</td><td>~300 questões no site deles</td></tr>
    <tr><td>${lk('https://www.harioncamargo.com/pdf/apostila_fbb100_porHarionCamargo.pdf', 'Apostila de Harion Camargo (PDF)')}</td><td>Não</td><td>Antiga (2016–17); cite normas novas</td></tr>
   </tbody></table></div>
  <div class="card"><h2>Normas usadas no app</h2><ul class="src sm">
   <li>${lk('https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20CMN&numero=4935', 'Res. CMN 4.935/2021')} — correspondentes no País</li>
   <li>${lk('https://planalto.gov.br/ccivil_03/leis/2003/l10.820compilado.htm', 'Lei 10.820/2003 (compilada)')} — crédito consignado</li>
   <li>${lk('https://www.gov.br/inss/pt-br/centrais-de-conteudo/legislacao/instrucao-normativa/2022/in138pres-inss-alterada19-5-2026.pdf/@@download/file', 'IN PRES/INSS 138/2022')} — consignado no benefício</li>
   <li>${lk('https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm', 'Lei 8.078/1990 (CDC)')} e Lei 14.181/2021 (superendividamento)</li>
   <li>${lk('https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm', 'Lei 13.709/2018 (LGPD)')}</li>
   <li>${lk('https://www.planalto.gov.br/ccivil_03/leis/l9613compilado.htm', 'Lei 9.613/1998')} e ${lk('https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Circular&numero=3978', 'Circular BCB 3.978/2020')} — lavagem de dinheiro</li>
   <li>${lk('https://www.bcb.gov.br/content/estabilidadefinanceira/especialnor/Resolu%C3%A7%C3%A3o4881.pdf', 'Res. CMN 4.881/2020')} (CET), Res. CMN 3.919/2010 (tarifas), Res. CMN 3.516/2007 e 5.004/2022 (liquidação antecipada), Res. CMN 5.057/2022 (portabilidade)</li>
   <li>${lk('https://planalto.gov.br/ccivil_03/_ato2019-2022/2022/decreto/d11034.htm', 'Decreto 11.034/2022')} (SAC) e Res. CMN 4.860/2020 (Ouvidoria)</li>
   <li>Decreto-Lei 911/1969 (alienação fiduciária); Lei 6.099/1974, Res. CMN 4.977/2021, Lei 11.649/2008 e Carta-Circular 3.248/2006 (leasing)</li>
   <li>${lk('https://planalto.gov.br/ccivil_03/leis/LCP/Lcp105.htm', 'LC 105/2001')} (sigilo bancário), Lei 4.595/1964, Lei 6.385/1976 e LC 179/2021 (SFN)</li>
   <li>Decreto 4.840/2003 (consignado CLT), Lei 8.112/1990 e Decreto 8.690/2016 (servidores federais), Lei 8.213/1991 (benefícios do INSS)</li>
   <li>Decretos 6.306/2007 e 6.339/2008 (IOF), LC 116/2003 (ISS), Circular BCB 2.905/1999 (prazos mínimos)</li>
   <li>Lei 12.414/2011 e LC 166/2019 (Cadastro Positivo), Lei 13.853/2019 (ANPD), Normativo SARB 27/2023</li>
  </ul></div>`;
}

// ---------- início
const h0 = location.hash.slice(1); if (tabs.includes(h0)) TAB = h0;
render();
initSync();
}
