/* Page Bilans : lit window.RPOK_BILANS (js/bilans.js, généré par le skill pt4-session, ignoré par git) et affiche
   chiffres clés, objectifs, graphiques (SVG faits main, une seule infobulle) et journal des sessions. */
(function () {
  'use strict';

  const DATA = window.RPOK_BILANS;
  const $ = (s) => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const css = getComputedStyle(document.documentElement);
  const C = { s1: css.getPropertyValue('--series-1').trim(), s2: css.getPropertyValue('--series-2').trim(),
    surface: css.getPropertyValue('--surface').trim(), surface2: css.getPropertyValue('--surface-2').trim() };
  const PARTS = [['pre', 'Décisions préflop'], ['prestats', 'Stats préflop'], ['post', 'Postflop'], ['disc', 'Discipline'], ['ev', 'Résultat EV']];
  const COOL = [['jeu', 'Qualité de mon jeu'], ['concentration', 'Concentration'], ['emotions', 'Gestion des émotions'], ['variance', 'Intensité de la variance']];

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = (v, d = 1) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const signed = (v, d = 1) => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), d));
  const dayLong = (d) => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const dayShort = (d) => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  const status = (note) => (note >= 8 ? ['good', 'Bonne'] : note >= 6.5 ? ['warning', 'Correcte'] : ['critical', 'À travailler']);
  const statusHtml = (note) => { const [k, t] = status(note); return `<span class="bl-status ${k}"><span>${t}</span></span>`; };

  if (!DATA || !DATA.sessions || !Object.keys(DATA.sessions).some((d) => DATA.sessions[d].auto)) {
    $('#bl-empty').hidden = false;
    return;
  }
  $('#bl-content').hidden = false;
  const days = Object.keys(DATA.sessions).filter((d) => DATA.sessions[d].auto).sort();
  const S = days.map((d) => Object.assign({ date: d }, DATA.sessions[d]));
  const last = S[S.length - 1];
  const totalHands = S.reduce((a, s) => a + s.auto.mains, 0);
  $('#bl-sub').textContent = `${S.length} session${S.length > 1 ? 's' : ''} · ${totalHands.toLocaleString('fr-FR')} mains · dernière : ${dayLong(last.date)}`;

  /* ---------- Chiffres clés ---------- */
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const recent = S.slice(-5), before = S.slice(-10, -5);
  const avgNote = avg(recent.map((s) => s.auto.note)), avgPrev = avg(before.map((s) => s.auto.note));
  const avgErr = avg(recent.map((s) => s.auto.err.taux));
  const base = last.auto.base;
  $('#bl-kpis').innerHTML = [
    `<div class="bl-kpi hero"><div class="lbl">Dernière note</div><div class="val">${num(last.auto.note)}<small> / 10</small></div>
      <div class="sub">${statusHtml(last.auto.note)} · ${dayShort(last.date)}</div></div>`,
    `<div class="bl-kpi"><div class="lbl">Moyenne des ${recent.length} dernières</div><div class="val">${num(avgNote)}</div>
      <div class="sub">${avgPrev == null ? 'pas encore de point de comparaison' : signed(avgNote - avgPrev) + ' vs les 5 précédentes'}</div></div>`,
    `<div class="bl-kpi"><div class="lbl">Erreurs préflop (moy. ${recent.length} dernières)</div><div class="val">${num(avgErr)}<small> %</small></div>
      <div class="sub">dernière : ${num(last.auto.err.taux)} % (${last.auto.err.n} / ${last.auto.err.tot})</div></div>`,
    `<div class="bl-kpi"><div class="lbl">Winrate 90 jours</div><div class="val">${base ? signed(base.bb100) : '—'}<small> bb/100</small></div>
      <div class="sub">${base ? `EV ${signed(base.ev100)} bb/100 · ${base.mains.toLocaleString('fr-FR')} mains` : ''}</div></div>`,
  ].join('');

  /* ---------- Objectifs ---------- */
  const fmtGoal = (o) => {
    const parts = [];
    if (o.min != null) parts.push('≥ ' + num(o.min, 0)); if (o.max != null) parts.push('≤ ' + num(o.max, 0));
    return parts.length ? ` <span class="meta">(${parts.join(' et ')})</span>` : '';
  };
  const next = last.objectifs_session || [];
  $('#bl-next').innerHTML = next.length
    ? next.map((o) => `<li><span class="ico muted">○</span><span>${esc(o.texte)}${fmtGoal(o)}</span></li>`).join('')
    : '<li class="none">Fixés au prochain débrief.</li>';
  const ev = last.bilan_objectifs || [];
  const ICO = { atteint: ['good', '✓'], partiel: ['warning', '◐'], 'manqué': ['critical', '✗'] };
  $('#bl-last').innerHTML = ev.length
    ? ev.map((o) => { const [k, i] = ICO[o.statut] || ['muted', '?'];
        return `<li><span class="ico ${k}">${i}</span><span>${esc(o.texte)} <span class="meta">· ${esc(o.statut)}${o.valeur != null ? ' (' + num(o.valeur) + ')' : ''}</span></span></li>`; }).join('')
    : '<li class="none">Aucun objectif n\'était fixé pour cette session.</li>';
  const work = DATA.objectifs_travail || [];
  const CHIP = { 'à faire': '', 'en cours': 'doing', fait: 'done' };
  $('#bl-work').innerHTML = work.length
    ? work.map((o) => `<li><span class="bl-chip ${CHIP[o.statut] || ''}">${esc(o.statut)}</span><span>${esc(o.texte)}${o.drill
        ? `<br><span class="meta">${esc(o.drill)}</span>` : ''}${o.depuis ? ` <span class="meta">· depuis le ${dayShort(o.depuis)}</span>` : ''}</span></li>`).join('')
    : '<li class="none">Fixés au prochain débrief.</li>';

  /* ---------- Graphiques ---------- */
  const tip = $('#bl-tip');
  function showTip(e, html) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + 14, y = e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  const el = (name, attrs, parent) => {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const niceStep = (span) => { const raw = span / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p); };

  // Cadre commun : axe y (graduations rondes, grille fine), étiquettes de dates, échelle x par session.
  function frame(host, n, yMin, yMax, opt = {}) {
    host.innerHTML = '';
    const W = Math.max(260, host.clientWidth), H = opt.h || 200, M = { l: 36, r: opt.r || 44, t: 10, b: 24 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': opt.label || '' }, host);
    const step = opt.step || niceStep(yMax - yMin);
    yMin = Math.floor(yMin / step) * step; yMax = Math.ceil(yMax / step) * step;
    const y = (v) => M.t + (H - M.t - M.b) * (1 - (v - yMin) / (yMax - yMin || 1));
    const band = (W - M.l - M.r) / Math.max(n, 1);
    const x = (i) => M.l + band * (i + 0.5);
    const ax = el('g', { class: 'ax' }, svg);
    for (let v = yMin; v <= yMax + 1e-9; v += step) {
      el('line', { x1: M.l, x2: W - M.r, y1: y(v), y2: y(v), class: Math.abs(v) < 1e-9 ? 'base' : '' }, ax);
      el('text', { x: M.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, ax).textContent = num(v, Number.isInteger(step) ? 0 : 1);
    }
    const every = Math.ceil(n / Math.max(1, Math.floor((W - M.l - M.r) / 46)));
    S.forEach((s, i) => { if (i % every === 0 || i === n - 1)
      el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, ax).textContent = dayShort(s.date); });
    return { svg, x, y, band, W, H, M, yMin, yMax };
  }

  // Survol par session : ligne verticale + infobulle avec toutes les séries de la colonne.
  function hover(f, html) {
    const cross = el('line', { class: 'cross', y1: f.M.t, y2: f.H - f.M.b, visibility: 'hidden' }, f.svg);
    S.forEach((s, i) => {
      const r = el('rect', { x: f.x(i) - f.band / 2, y: 0, width: f.band, height: f.H, fill: 'transparent' }, f.svg);
      r.addEventListener('mousemove', (e) => { cross.setAttribute('x1', f.x(i)); cross.setAttribute('x2', f.x(i));
        cross.setAttribute('visibility', 'visible'); showTip(e, html(s, i)); });
      r.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
    });
  }

  function line(f, values, color, endLabel) {
    const pts = values.map((v, i) => (v == null ? null : [f.x(i), f.y(v)]));
    let d = '', pen = false;
    pts.forEach((p) => { if (!p) { pen = false; return; } d += (pen ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); pen = true; });
    el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, f.svg);
    pts.forEach((p) => p && el('circle', { cx: p[0], cy: p[1], r: 4, fill: color, stroke: C.surface, 'stroke-width': 2 }, f.svg));
    const lastI = values.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0).pop();
    if (endLabel && lastI != null) el('text', { x: pts[lastI][0] + 8, y: pts[lastI][1] + 4, class: 'lbl-end' }, f.svg).textContent = endLabel(values[lastI]);
  }

  const legend = (host, items) => { host.innerHTML = items.map(([name, color]) => `<li><i style="background:${color}"></i>${name}</li>`).join(''); };

  function drawNote() {
    const notes = S.map((s) => s.auto.note);
    const felt = S.map((s) => (s.ressenti && s.ressenti.jeu != null ? s.ressenti.jeu : null));
    const hasFelt = felt.some((v) => v != null);
    const f = frame($('#ch-note'), S.length, 0, 10, { step: 2, label: 'Note de chaque session sur 10' });
    line(f, notes, C.s1, (v) => num(v));
    if (hasFelt) line(f, felt, C.s2, null);
    legend($('#bl-note-legend'), hasFelt ? [['Note mesurée', C.s1], ['Qualité de jeu ressentie', C.s2]] : []);
    hover(f, (s) => `<b>${dayLong(s.date)}</b><div class="row"><i style="background:${C.s1}"></i>Note ${num(s.auto.note)} / 10</div>` +
      (s.ressenti && s.ressenti.jeu != null ? `<div class="row"><i style="background:${C.s2}"></i>Ressenti ${num(s.ressenti.jeu, 0)} / 10</div>` : '') +
      `<div class="row">${s.auto.mains} mains · ${num(s.auto.err.taux)} % d'erreurs</div>`);
  }

  // Petits multiples : une courbe par critère, même échelle 0-10, dernière valeur en clair.
  function multiples(host, rows) {
    host.innerHTML = '';
    rows.forEach(([label, values]) => {
      const card = document.createElement('div'); card.className = 'bl-mult';
      const lastV = values.filter((v) => v != null).pop();
      card.innerHTML = `<div class="lbl">${label}</div><div class="val">${num(lastV)}<small> / 10</small></div>`;
      host.appendChild(card);
      const W = 150, H = 40, pad = 5;
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': label }, card);
      const x = (i) => pad + (W - 2 * pad) * (values.length > 1 ? i / (values.length - 1) : 0.5);
      const y = (v) => pad + (H - 2 * pad) * (1 - v / 10);
      el('line', { x1: 0, x2: W, y1: y(5), y2: y(5), stroke: '#2f3843', 'stroke-width': 1 }, svg);
      let d = '', pen = false;
      values.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; });
      el('path', { d, fill: 'none', stroke: C.s1, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      values.forEach((v, i) => { if (v == null) return;
        const c = el('circle', { cx: x(i), cy: y(v), r: i === values.length - 1 ? 4 : 2.5, fill: C.s1, stroke: C.surface2, 'stroke-width': 2 }, svg);
        const hit = el('circle', { cx: x(i), cy: y(v), r: 9, fill: 'transparent' }, svg);
        hit.addEventListener('mousemove', (e) => showTip(e, `<b>${dayLong(S[i].date)}</b>${label} : ${num(v)} / 10`));
        hit.addEventListener('mouseleave', hideTip); void c; });
    });
  }

  function drawErr() {
    const vals = S.map((s) => s.auto.err.taux);
    const goal = (last.objectifs_session || []).concat(...S.map((s) => s.objectifs_session || [])).find((o) => o.mesure === 'err' && o.max != null);
    const ref = goal ? goal.max : 5;
    const f = frame($('#ch-err'), S.length, 0, Math.max(ref, ...vals) * 1.1, { label: 'Taux d\'erreurs préflop par session', r: 16 });
    const w = Math.min(24, f.band * 0.6);
    vals.forEach((v, i) => {
      const x0 = f.x(i) - w / 2, y0 = f.y(v), yb = f.y(0), r = Math.min(4, (yb - y0) / 2);
      el('path', { d: `M${x0} ${yb}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}H${x0 + w - r}Q${x0 + w} ${y0} ${x0 + w} ${y0 + r}V${yb}Z`, fill: C.s1 }, f.svg);
    });
    el('line', { x1: f.M.l, x2: f.W - f.M.r, y1: f.y(ref), y2: f.y(ref), class: 'ref-line' }, f.svg);
    el('text', { x: f.W - f.M.r, y: f.y(ref) - 4, 'text-anchor': 'end', class: 'ref-text' }, f.svg).textContent = (goal ? 'objectif ' : 'repère ') + num(ref, 0) + ' %';
    hover(f, (s) => `<b>${dayLong(s.date)}</b>${num(s.auto.err.taux)} % d'erreurs (${s.auto.err.n} / ${s.auto.err.tot})`);
  }

  function drawRes() {
    let a = 0, b = 0;
    const won = S.map((s) => (a += s.auto.won)), ev = S.map((s) => (b += s.auto.ev));
    const lo = Math.min(0, ...won, ...ev), hi = Math.max(0, ...won, ...ev);
    const f = frame($('#ch-res'), S.length, lo, hi === lo ? lo + 10 : hi, { label: 'Gagné et EV all-in cumulés en bb', r: 52 });
    line(f, won, C.s1, (v) => signed(v, 0));
    line(f, ev, C.s2, (v) => signed(v, 0));
    legend($('#bl-res-legend'), [['Gagné', C.s1], ['EV all-in', C.s2]]);
    hover(f, (s, i) => `<b>${dayLong(s.date)}</b><div class="row"><i style="background:${C.s1}"></i>Gagné cumulé ${signed(won[i])} bb</div>` +
      `<div class="row"><i style="background:${C.s2}"></i>EV cumulée ${signed(ev[i])} bb</div><div class="row">Session : ${signed(s.auto.won)} bb (EV ${signed(s.auto.ev)})</div>`);
  }

  function drawAll() {
    drawNote();
    multiples($('#ch-parts'), PARTS.map(([k, label]) => [label, S.map((s) => s.auto.notes[k])]));
    drawErr();
    drawRes();
    const cool = COOL.filter(([k]) => S.some((s) => s.ressenti && s.ressenti[k] != null));
    $('#card-cool').hidden = !cool.length;
    if (cool.length) multiples($('#ch-cool'), cool.map(([k, label]) => [label, S.map((s) => (s.ressenti ? s.ressenti[k] : null))]));
  }
  drawAll();
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawAll, 150); });

  /* ---------- Journal ---------- */
  const meter = (label, v) => `<div class="bl-meter"><span>${label}</span><span class="track"><span class="fill" style="width:${v == null ? 0 : v * 10}%"></span></span>` +
    `<span class="v">${num(v)}</span></div>`;
  $('#bl-journal').innerHTML = S.slice().reverse().map((s) => {
    const a = s.auto, r = s.ressenti || {};
    const lim = Object.keys(a.limites || {}).join(', ');
    const cols = [];
    cols.push(`<div><h4>Note</h4>${PARTS.map(([k, l]) => meter(l, a.notes[k])).join('')}</div>`);
    const coolHtml = COOL.filter(([k]) => r[k] != null).map(([k, l]) => meter(l, r[k])).join('');
    cols.push(`<div><h4>Cool down</h4>${coolHtml || '<p class="bl-text bl-muted">Pas de ressenti noté.</p>'}${r.notes ? `<p class="bl-text" style="margin-top:8px">${esc(r.notes)}</p>` : ''}</div>`);
    const pts = (s.points || []).map((p) => `<li>${esc(p)}</li>`).join('');
    const goals = (s.bilan_objectifs || []).map((o) => { const [k, i] = ICO[o.statut] || ['muted', '?'];
      return `<li><span class="ico ${k}">${i}</span><span>${esc(o.texte)}</span></li>`; }).join('');
    cols.push(`<div><h4>Points clés</h4>${pts ? `<ul class="bl-points">${pts}</ul>` : '<p class="bl-text bl-muted">—</p>'}` +
      (goals ? `<h4 style="margin-top:12px">Objectifs de la session</h4><ul class="bl-list">${goals}</ul>` : '') + '</div>');
    const qa = (s.questions || []).map((q) => `<div class="bl-qa"><div class="q">${esc(q.spot)}${q.main_no ? ` <span class="bl-muted">· n° ${esc(q.main_no)}</span>` : ''}</div>` +
      `<div class="q">${esc(q.question)}</div>${q.reponse ? `<div class="r">Ta réponse : ${esc(q.reponse)}</div>` : ''}${q.avis ? `<div class="a">${esc(q.avis)}</div>` : ''}</div>`).join('');
    const errs = (a.erreurs || []).map((e) => `<tr><td class="num">${esc(e.heure)}</td><td>${esc(e.spot)}</td><td class="num">${esc(e.main)}</td>` +
      `<td><s>${esc(e.joue)}</s> → ${esc(e.ref)}</td><td>${esc(e.vilain)}</td><td class="num">${esc(e.main_no)}</td></tr>`).join('');
    const pots = (a.gros_pots || []).map((p) => `<tr><td class="num">${esc(p.heure)}</td><td>${esc(p.pos)}</td><td class="num">${esc(p.main)}</td>` +
      `<td class="num">${signed(p.won)} bb</td><td class="num">EV ${signed(p.ev)}</td><td class="num">${esc(p.main_no)}</td></tr>`).join('');
    return `<article class="bl-session">
      <div class="bl-s-head"><div><h3>${dayLong(s.date)}</h3>
        <div class="bl-muted" style="font-size:.8rem">${esc(a.debut)}–${esc(a.fin)} · ${a.mains} mains · ${a.tables} tables · ${esc(lim)} · ${signed(a.won)} bb (EV ${signed(a.ev)})</div></div>
        <div style="text-align:right"><div class="bl-s-note">${num(a.note)}<small> / 10</small></div>${statusHtml(a.note)}</div></div>
      <div class="bl-s-grid">${cols.join('')}</div>
      ${qa ? `<h4 style="margin:14px 0 6px;font-size:.74rem;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;font-weight:500">Questions techniques</h4>${qa}` : ''}
      ${errs ? `<details><summary>Erreurs préflop (${a.erreurs.length})</summary><table class="bl-table"><thead><tr><th>Heure</th><th>Spot</th><th>Main</th><th>Joué → référence</th><th>Vilain</th><th>Main n°</th></tr></thead><tbody>${errs}</tbody></table></details>` : ''}
      ${pots ? `<details><summary>Gros pots perdus (${a.gros_pots.length})</summary><table class="bl-table"><thead><tr><th>Heure</th><th>Position</th><th>Main</th><th>Résultat</th><th>EV</th><th>Main n°</th></tr></thead><tbody>${pots}</tbody></table></details>` : ''}
    </article>`;
  }).join('');
})();
