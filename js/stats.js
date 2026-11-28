/* Statistiques du drill : fenêtre Stats (entrée du menu Drill), calculée sur le journal par réponse
   (v2) de drill.js. Chaque décision est comparée aux fréquences de la main enregistrées avec elle :
   « réel » = réponses données, « attendu » = somme des fréquences des mains réellement posées. La
   comparaison reste juste malgré le tirage orienté vers les mains « border ».
   Chargé après drill.js (pas de modules ES : le site s'ouvre en file://). */
(function () {
  'use strict';

  const R = window.RPok;
  const D = R.drill;
  const { PROFILES, profileOf, $, handAt, buildStrategy } = R;
  const EPS = D.MIX_EPS;

  const POS_ORDER = ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO', 'BU', 'SB', 'BB'];
  const TABS = [
    { id: 'overview', label: 'Vue d\'ensemble' },
    { id: 'spots', label: 'Par thème' },
    { id: 'positions', label: 'Positions' },
    { id: 'classes', label: 'Mains' },
    { id: 'grids', label: 'Grilles' },
    { id: 'evtime', label: 'EV & temps' },
    { id: 'progress', label: 'Progression' },
  ];
  const PERIODS = [
    { id: '7', label: '7 j', days: 7 },
    { id: '30', label: '30 j', days: 30 },
    { id: '90', label: '90 j', days: 90 },
    { id: 'all', label: 'Tout', days: null },
  ];
  // Réponses regroupées en trois familles : fold (check de la BB sur l'iso compris), call, relance
  // (raise, 3bet et variantes, 4bet, squeeze, iso).
  const FAMILIES = ['fold', 'call', 'raise'];
  const family = (a) => (a === 'fold' || a === 'call' ? a : 'raise');
  // Ordre des couleurs dans une case (relances à gauche, fold à droite, comme la grille principale).
  const ANSWER_ORDER = ['raise', '3bet', '3blin', '3bpol', '4bet', 'squeeze', 'iso', 'call', 'fold'];
  const GRADE_COLORS = { best: '#3fa96b', good: '#e3b31b', ko: '#e0523f' };
  // Séquentiel une teinte (bleu) pour les volumes, du plus proche du fond au plus clair.
  const BLUE = ['#0f4a96', '#1b64be', '#338ced', '#84b9f3'];
  const LINE = '#338ced';
  const MIN_SPOT = 10; // décisions minimum pour classer un spot ou une catégorie dans « À travailler »

  // Catégories de mains : définies dans drill.js (aussi utilisées en fin de série).
  const CLASSES = D.HAND_CLASSES;
  const handClass = D.handClass;

  /* ---------- Données ---------- */

  // Réponse enrichie : famille de la réponse donnée, fréquences attendues par famille, note
  // (best = action la plus fréquente de la main, good = jouée à une fréquence > 0 mais pas la plus
  // fréquente, ko = jouée à 0 % ; avec l'option RNG : best = réponse du RNG, ko = toute autre).
  function enrich(e) {
    const exp = { fold: 0, call: 0, raise: 0 };
    Object.entries(e.freqs).forEach(([a, v]) => { exp[family(a)] += v; });
    const f = e.freqs[e.given] || 0;
    const top = Math.max(0, ...Object.values(e.freqs));
    e.fam = family(e.given);
    e.exp = exp;
    e.grade = e.rng != null ? (D.eventOk(e) ? 'best' : 'ko') : f <= EPS ? 'ko' : f >= top - EPS ? 'best' : 'good';
    e.villainPos = e.villain ? e.villain.split('+')[0] : null;
    e.spotKey = [e.kind, e.hero, e.villain || '', e.profile].join('|');
    e.cls = handClass(e.hand);
    // EV GTO Wizard de la main (null = spot sans EV) et coût d'un fold à tort (son EV).
    e.ev = D.handEv(e.kind, e.hero, e.villain, e.hand);
    e.cost = e.grade === 'ko' && e.given === 'fold' && e.ev != null && !(e.kind === 'iso' && e.hero === 'BB') ? e.ev : null;
    return e;
  }

  let all = [];
  function load() {
    all = D.log.events().filter((e) => D.kinds[e.kind] && profileOf(e.profile) && typeof e.given === 'string' &&
      e.freqs && typeof e.freqs === 'object' && typeof e.hand === 'string').map(enrich);
  }

  function agg(list) {
    const s = { n: list.length, best: 0, good: 0, ko: 0, act: { fold: 0, call: 0, raise: 0 }, exp: { fold: 0, call: 0, raise: 0 } };
    list.forEach((e) => {
      s[e.grade]++;
      s.act[e.fam]++;
      FAMILIES.forEach((k) => { s.exp[k] += e.exp[k]; });
    });
    s.score = s.n ? (s.best + s.good) / s.n : 0;
    s.rate = (k) => (s.n ? s.act[k] / s.n : 0);
    s.expRate = (k) => (s.n ? s.exp[k] / s.n : 0);
    return s;
  }

  // Classement des points faibles : score lissé vers le score global (PRIOR décisions fictives),
  // pour qu'un spot à 0 % sur 3 mains ne passe pas devant un spot à 70 % sur 80 mains.
  const PRIOR = 8;
  const weakness = (s, global) => (s.best + s.good + PRIOR * global) / (s.n + PRIOR);

  const groupBy = (list, keyFn) => {
    const out = new Map();
    list.forEach((e) => {
      const k = keyFn(e);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(e);
    });
    return out;
  };

  /* ---------- Filtres (mémorisés dans ce navigateur) ---------- */

  const VIEW_KEY = 'rpok.statsView';
  const view = { tab: 'overview', period: '30', format: 'all', mode: 'all', profile: null, hero: null, spot: null, hand: null };
  try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW_KEY)) || {}, { spot: null, hand: null }); } catch (e) { /* rien */ }
  const saveView = () => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ tab: view.tab, period: view.period, format: view.format, mode: view.mode, profile: view.profile, hero: view.hero }));
    } catch (e) { /* stockage indisponible */ }
  };

  function filtered({ period = true } = {}) {
    const p = PERIODS.find((x) => x.id === view.period) || PERIODS[3];
    const since = period && p.days ? Date.now() / 1000 - p.days * 86400 : 0;
    return all.filter((e) => e.t >= since && (view.format === 'all' || e.fmt === +view.format) &&
      (view.mode === 'all' || e.kind === view.mode) && (!view.profile || e.profile === view.profile) &&
      (!view.hero || e.hero === view.hero));
  }

  /* ---------- Mise en forme ---------- */

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
  const pct = (x) => Math.round(x * 100) + ' %';
  const num = (x, d = 1) => x.toFixed(d).replace('.', ',');
  // Écart en points (ex. « +3,1 »), à partir de proportions.
  const pts = (x) => {
    const v = Math.round(x * 1000) / 10;
    return (v > 0 ? '+' : v < 0 ? '−' : '±') + num(Math.abs(v));
  };
  const scoreLevel = (p) => (p >= 90 ? 'good' : p >= 75 ? 'warn' : 'bad');
  const scoreTag = (score) => {
    const p = Math.round(score * 100);
    return '<span class="st-score"><i style="background:' + D.scoreColor(p) + '"></i>' + p + ' %</span>';
  };
  const modeLabel = (kind) => (D.modes.find((m) => m.id === kind) || { label: kind }).label;
  const spotName = (e) => D.spotLabel(e);
  const plural = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
  const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dateFr = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const monday = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));

  // Cellule « réel » avec l'attendu en dessous, puis l'écart (en gras s'il dépasse 3 points).
  function gapCells(s, k) {
    if (!s.act[k] && s.exp[k] < EPS) return '<td class="num muted">—</td><td></td>';
    const g = s.rate(k) - s.expRate(k);
    return '<td class="num">' + pct(s.rate(k)) + '<small>att. ' + pct(s.expRate(k)) + '</small></td>' +
      '<td class="num st-gap' + (Math.abs(g) >= 0.03 ? ' big' : '') + '">' + pts(g) + '</td>';
  }

  function sampleNote(n) {
    return n < 50 ? '<p class="st-note">Échantillon faible (' + plural(n, 'décision') + ') : les écarts sont encore peu fiables.</p>' : '';
  }

  /* ---------- Vue d'ensemble ---------- */

  function styleChip(label, g, pos, neg) {
    const txt = Math.abs(g) < 0.02 ? 'Équilibré' : g > 0 ? pos : neg;
    return '<div class="st-style"><span class="muted">' + label + '</span><b>' + txt + '</b>' +
      '<small>' + pts(g) + ' pts vs attendu</small></div>';
  }

  function renderOverview(list) {
    const s = agg(list);
    const sc = Math.round(s.score * 100);
    const series = new Set(list.map((e) => e.sid)).size;
    const dts = list.map((e) => e.dt).filter((x) => typeof x === 'number' && x > 0).sort((a, b) => a - b);
    const med = dts.length ? dts[Math.floor(dts.length / 2)] : null;

    const ring = '<div class="res-ring" style="--ring:' + D.scoreColor(sc) + '">' +
      '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="52"/>' +
      '<circle class="fill" cx="60" cy="60" r="52" stroke-dasharray="' + D.RING_C + '" stroke-dashoffset="' + D.RING_C + '"/></svg>' +
      '<div class="val"><b>' + sc + '%</b><small>score</small></div></div>';
    const tile = (v, label) => '<div class="st-tile"><b>' + v + '</b><span>' + label + '</span></div>';
    const tiles = '<div class="st-tiles">' + tile(s.n, 'décisions') + tile(series, 'séries') +
      tile(med != null ? num(med) + ' s' : '—', 'temps médian') + '</div>';

    // Barre segmentée Best / Good / Mistake, avec légende chiffrée.
    const grades = [['best', 'Best', 'action la plus fréquente'], ['good', 'Good', 'jouée, pas la plus fréquente'], ['ko', 'Mistake', 'jouée à 0 %']];
    const bar = '<div class="st-seg" role="img" aria-label="Répartition des notes">' + grades.filter(([g]) => s[g]).map(([g, l]) =>
      '<i style="flex:' + s[g] + ';background:' + GRADE_COLORS[g] + '" data-tip="' + esc(pct(s[g] / s.n) + '\n' + l + ' · ' + s[g]) + '"></i>').join('') + '</div>' +
      '<div class="st-seg-legend">' + grades.map(([g, l, d]) => '<span><i style="background:' + GRADE_COLORS[g] + '"></i><b>' +
        pct(s.n ? s[g] / s.n : 0) + '</b> ' + l + ' <small>' + s[g] + ' · ' + d + '</small></span>').join('') + '</div>';

    const vpip = (x) => x.call + x.raise;
    const kpi = [
      ['VPIP (call + relance)', vpip(s.act) / s.n, vpip(s.exp) / s.n],
      ['Relance', s.rate('raise'), s.expRate('raise')],
      ['Call', s.rate('call'), s.expRate('call')],
      ['Fold', s.rate('fold'), s.expRate('fold')],
    ].map(([l, a, x]) => '<tr><td>' + l + '</td><td class="num">' + pct(a) + '</td><td class="num">' + pct(x) + '</td>' +
      '<td class="num st-gap' + (Math.abs(a - x) >= 0.03 ? ' big' : '') + '">' + pts(a - x) + '</td></tr>').join('');

    // À travailler : spots et catégories de mains au plus faible score.
    const worst = (groups, min) => [...groups].map(([k, l]) => ({ k, l, s: agg(l) }))
      .filter((x) => x.s.n >= min && x.s.ko).sort((a, b) => weakness(a.s, s.score) - weakness(b.s, s.score)).slice(0, 3);
    const spots = worst(groupBy(list, (e) => e.spotKey), MIN_SPOT);
    const classes = worst(groupBy(list, (e) => e.cls), MIN_SPOT);
    const todo = spots.length || classes.length
      ? '<h3 class="res-h">À travailler</h3><div class="st-todo">' +
        spots.map((x) => '<button type="button" class="st-link" data-spot="' + esc(x.k) + '">' + spotName(x.l[0]) + ' ' +
          D.profileBadge(x.l[0].profile) + scoreTag(x.s.score) + '<small>' + plural(x.s.n, 'décision') + '</small></button>').join('') +
        classes.map((x) => '<button type="button" class="st-link" data-tab="classes">' + CLASSES.find((c) => c.id === x.k).label +
          scoreTag(x.s.score) + '<small>' + plural(x.s.n, 'décision') + '</small></button>').join('') + '</div>'
      : '';

    return sampleNote(s.n) +
      '<div class="st-overview"><div class="st-ring-wrap">' + ring + '</div><div class="st-side">' + tiles +
      '<div class="st-styles">' +
      styleChip('Agressivité', s.rate('raise') - s.expRate('raise'), 'Trop agressif', 'Trop passif') +
      styleChip('Largeur', s.expRate('fold') - s.rate('fold'), 'Trop large', 'Trop serré') + '</div></div></div>' +
      '<h3 class="res-h">Notes</h3>' + bar +
      '<h3 class="res-h">Réel vs attendu</h3><table class="errors-table st-table"><thead><tr><th></th><th class="num">Réel</th>' +
      '<th class="num">Attendu</th><th class="num">Écart</th></tr></thead><tbody>' + kpi + '</tbody></table>' + todo;
  }

  /* ---------- Par thème (famille de spot) et par profil ---------- */

  function familyTable(rows, firstCol) {
    return '<div class="st-scroll"><table class="errors-table st-table"><thead><tr><th>' + firstCol + '</th><th class="num">Décisions</th>' +
      '<th class="num">Fold</th><th class="num">Écart</th><th class="num">Call</th><th class="num">Écart</th>' +
      '<th class="num">Relance</th><th class="num">Écart</th><th class="num">Score</th></tr></thead><tbody>' +
      rows.map(({ label, s, cls }) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + label + '</td><td class="num">' + s.n + '</td>' +
        gapCells(s, 'fold') + gapCells(s, 'call') + gapCells(s, 'raise') + '<td class="num">' + scoreTag(s.score) + '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  function renderSpots(list) {
    const byKind = groupBy(list, (e) => e.kind);
    const rows = [{ label: 'Global', s: agg(list), cls: 'st-total' }].concat(D.modes.filter((m) => byKind.has(m.id))
      .map((m) => ({ label: m.label, s: agg(byKind.get(m.id)) })));
    const byProfile = groupBy(list, (e) => e.profile);
    const profRows = PROFILES.filter((p) => byProfile.has(p.id)).map((p) => ({ label: D.profileBadge(p.id), s: agg(byProfile.get(p.id)) }));
    return sampleNote(list.length) +
      '<p class="st-note">Réel = réponses données ; attendu = fréquences de la range sur les mêmes mains. Un écart positif en relance = trop agressif, en fold = trop serré.</p>' +
      '<h3 class="res-h">Par thème</h3>' + familyTable(rows, 'Thème') +
      (profRows.length > 1 ? '<h3 class="res-h">Par profil</h3>' + familyTable(profRows, 'Profil') : '') +
      '<p class="st-note">Iso : le check de la BB compte comme fold.</p>';
  }

  /* ---------- Positions : matrice héros × vilain et spots les plus faibles ---------- */

  function renderPositions(list) {
    const heroes = POS_ORDER.filter((p) => list.some((e) => e.hero === p));
    const hasOpen = list.some((e) => !e.villainPos);
    const villains = POS_ORDER.filter((p) => list.some((e) => e.villainPos === p));
    const cols = (hasOpen ? [null] : []).concat(villains);
    const cell = (hero, v) => {
      const l = list.filter((e) => e.hero === hero && e.villainPos === v);
      if (!l.length) return '<td class="st-cell empty"></td>';
      const s = agg(l);
      const p = Math.round(s.score * 100);
      const kinds = [...new Set(l.map((e) => modeLabel(e.kind)))].join(', ');
      const tip = p + ' %\n' + hero + (v ? ' vs ' + v : ' – Open') + ' · ' + kinds + '\n' + plural(s.n, 'décision') + ' · ' + plural(s.ko, 'erreur');
      return '<td class="st-cell ' + scoreLevel(p) + '" style="--c:' + D.scoreColor(p) + '" data-tip="' + esc(tip) + '">' + p +
        '<small>' + s.n + '</small></td>';
    };
    const matrix = '<div class="st-scroll"><table class="st-matrix"><thead><tr><th>Héros \\ vilain</th>' +
      cols.map((v) => '<th>' + (v || 'Open') + '</th>').join('') + '</tr></thead><tbody>' +
      heroes.map((h) => '<tr><th>' + h + '</th>' + cols.map((v) => cell(h, v)).join('') + '</tr>').join('') + '</tbody></table></div>';

    const global = agg(list).score;
    const spots = [...groupBy(list, (e) => e.spotKey)].map(([k, l]) => ({ k, e: l[0], s: agg(l) }))
      .filter((x) => x.s.ko).sort((a, b) => weakness(a.s, global) - weakness(b.s, global)).slice(0, 20);
    const rows = spots.map(({ k, e, s }) => '<tr class="errors-hand" data-spot="' + esc(k) + '"><td>' + spotName(e) + '</td><td>' +
      D.profileBadge(e.profile) + '</td><td class="num">' + s.n + '</td><td class="num">' + s.ko + '</td><td class="num">' +
      scoreTag(s.score) + '</td></tr>').join('');
    return sampleNote(list.length) +
      '<h3 class="res-h">Score par position <span>(nombre de décisions en petit ; squeeze rangé sous l\'ouvreur' +
      (view.mode === 'all' ? ' ; choisis un thème pour isoler un type de spot' : '') + ')</span></h3>' + matrix +
      '<h3 class="res-h">Spots les plus faibles <span>(clic : grilles du spot)</span></h3><div class="st-scroll"><table class="errors-table st-table">' +
      '<thead><tr><th>Spot</th><th>Profil</th><th class="num">Décisions</th><th class="num">Erreurs</th><th class="num">Score</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>';
  }

  /* ---------- Catégories de mains ---------- */

  function renderClasses(list) {
    const byClass = groupBy(list, (e) => e.cls);
    const rows = CLASSES.filter((c) => byClass.has(c.id)).map((c) => ({ label: c.label, s: agg(byClass.get(c.id)) }));
    return sampleNote(list.length) +
      '<p class="st-note">Fold / call / relance réellement joués par catégorie de mains, comparés à la range sur les mêmes mains.</p>' +
      familyTable(rows, 'Catégorie');
  }

  /* ---------- Grilles : jouée, attendue, erreurs ---------- */

  function spotRange(kind, hero, villain, profile) {
    const data = window.RANGES[D.kinds[kind].spot] || {};
    if (kind === 'open') return (data[hero] || {})[profile];
    if (kind === 'squeeze') {
      const [o, c] = villain.split('+');
      return (((data[hero] || {})[o] || {})[c] || {})[profile];
    }
    return ((data[hero] || {})[villain] || {})[profile];
  }

  function handStats(list) {
    const out = {};
    list.forEach((e) => {
      const h = out[e.hand] || (out[e.hand] = { n: 0, ko: 0, given: {}, freqs: e.freqs });
      h.n++;
      if (e.grade === 'ko') h.ko++;
      h.given[e.given] = (h.given[e.given] || 0) + 1;
      h.freqs = e.freqs; // la plus récente
    });
    return out;
  }

  const answerList = (counts, e, total) => Object.entries(counts).sort((a, b) => b[1] - a[1])
    .map(([a, c]) => (total ? c : Math.round(c * 100) + ' %') + ' ' + D.answerLabel(a, e)).join(', ');

  function handTip(h, st, e) {
    if (!st) return h + '\nnon posée';
    return h + ' · ' + plural(st.n, 'réponse') + (st.ko ? ' · ' + plural(st.ko, 'erreur') : '') +
      '\njouée : ' + answerList(st.given, e, true) + '\nattendue : ' + answerList(st.freqs, e, false);
  }

  function gridHtml(cellFn) {
    let cells = '';
    for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) cells += cellFn(handAt(r, c));
    return '<div class="res-grid st-grid">' + cells + '</div>';
  }

  function renderGrids(list) {
    const spots = [...groupBy(list, (e) => e.spotKey)].map(([k, l]) => ({ k, l })).sort((a, b) => b.l.length - a.l.length);
    if (!spots.length) return '';
    const cur = spots.find((x) => x.k === view.spot) || spots[0];
    view.spot = cur.k;
    const e0 = cur.l[0];
    const stats = handStats(cur.l);
    const sel = '<select id="st-spot" aria-label="Spot">' + spots.map(({ k, l }) =>
      '<option value="' + esc(k) + '"' + (k === cur.k ? ' selected' : '') + '>' + esc(spotName(l[0]) + ' · ' +
        profileOf(l[0].profile).label + ' (' + l.length + ')') + '</option>').join('') + '</select>';
    const hit = (h) => (h === view.hand ? ' hit' : '');

    const played = gridHtml((h) => {
      const st = stats[h];
      if (!st) return '<span class="res-cell st-none" data-hand="' + h + '" data-tip="' + esc(handTip(h, null, e0)) + '">' + h + '</span>';
      const shares = {};
      Object.entries(st.given).forEach(([a, c]) => { shares[a] = c / st.n; });
      return '<span class="res-cell' + hit(h) + '" data-hand="' + h + '" data-tip="' + esc(handTip(h, st, e0)) + '" style="background:' +
        R.background(shares, null, ANSWER_ORDER) + '">' + h + '</span>';
    });
    const answers = ANSWER_ORDER.filter((a) => cur.l.some((e) => e.given === a));
    const playedLegend = '<div class="res-legend">' + answers.map((a) => '<span><i style="background:' + window.ACTIONS[a].color + '"></i>' +
      D.answerLabel(a, e0) + '</span>').join('') + '<span><i class="st-none-key"></i>non posée</span></div>';

    const errors = gridHtml((h) => {
      const st = stats[h];
      if (!st) return '<span class="res-cell st-none" data-hand="' + h + '" data-tip="' + esc(handTip(h, null, e0)) + '">' + h + '</span>';
      const rate = st.ko / st.n;
      return '<span class="res-cell' + hit(h) + '" data-hand="' + h + '" data-tip="' + esc(Math.round(rate * 100) + ' % d\'erreurs\n' + handTip(h, st, e0)) +
        '" style="background:color-mix(in oklab, #e0523f ' + Math.round(rate * 100) + '%, #3a4656)">' + h + '</span>';
    });
    const errLegend = '<div class="res-legend"><span>0 %</span><span class="st-ramp"></span><span>100 % d\'erreurs</span>' +
      '<span><i class="st-none-key"></i>non posée</span></div>';

    const spot = spotRange(e0.kind, e0.hero, e0.villain, e0.profile);
    const expected = spot
      ? D.miniRangeHtml({ spot, kind: e0.kind, hero: e0.hero, profile: e0.profile, hand: view.hand })
      : '<p class="muted">Range introuvable (spot retiré du site).</p>';

    const st = view.hand && stats[view.hand];
    const detail = view.hand
      ? '<p class="st-detail"><b>' + view.hand + '</b> · ' + (st ? plural(st.n, 'réponse') + (st.ko ? ', ' + plural(st.ko, 'erreur') : '') +
        ' — jouée : ' + answerList(st.given, e0, true) + ' — attendue : ' + answerList(st.freqs, e0, false) : 'non posée sur ce spot') + '</p>'
      : '<p class="st-detail muted">Clique une case pour le détail de la main.</p>';

    const s = agg(cur.l);
    return '<div class="st-spotbar">' + sel + scoreTag(s.score) + '<small class="muted">' + plural(s.n, 'décision') + ' · ' +
      Object.keys(stats).length + ' mains posées</small><button type="button" id="st-show-spot" class="st-btn">Voir dans la table</button></div>' +
      detail +
      '<div class="st-grids">' +
      '<figure><figcaption>Jouée</figcaption>' + played + playedLegend + '</figure>' +
      '<figure><figcaption>Attendue</figcaption>' + expected + '</figure>' +
      '<figure><figcaption>Erreurs</figcaption>' + errors + errLegend + '</figure></div>';
  }

  /* ---------- EV & temps ---------- */

  const bbTxt = (x) => x.toFixed(2).replace('.', ',') + ' bb';
  const secTxt = (x) => (x == null ? '—' : num(x) + ' s');

  function renderEvTime(list) {
    const tile = (v, label) => '<div class="st-tile"><b>' + v + '</b><span>' + label + '</span></div>';

    // EV : seul le fold à tort a un coût connu (l'EV GTO Wizard de la main, fold = 0).
    const covered = list.filter((e) => e.ev != null);
    const costly = list.filter((e) => e.cost != null);
    const lost = costly.reduce((t, e) => t + e.cost, 0);
    const unpriced = list.filter((e) => e.grade === 'ko' && e.cost == null).length;
    const evTiles = '<div class="st-tiles wide">' + tile(lost ? '−' + bbTxt(lost) : '0 bb', 'perdues en folds à tort') +
      tile(covered.length ? '−' + num((lost / covered.length) * 100, 1) + ' bb' : '—', 'pour 100 décisions chiffrables') +
      tile(costly.length, 'folds à tort chiffrés') + tile(unpriced, 'erreurs non chiffrées') + '</div>';
    const byHand = [...groupBy(costly, (e) => e.spotKey + '|' + e.hand)].map(([k, l]) => ({ e: l[0], n: l.length, total: l.reduce((t, x) => t + x.cost, 0) }))
      .filter((x) => x.total > 0).sort((a, b) => b.total - a.total).slice(0, 15);
    const costRows = byHand.map(({ e, n, total }) => '<tr class="errors-hand" data-spot="' + esc(e.spotKey) + '" data-hand="' + e.hand + '">' +
      '<td class="hand">' + e.hand + '</td><td>' + spotName(e) + ' ' + D.profileBadge(e.profile) + '</td>' +
      '<td class="num">' + bbTxt(e.ev) + '</td><td class="num">' + n + '</td><td class="num"><b>−' + bbTxt(total) + '</b></td></tr>').join('');

    // Temps de réponse (au-delà d'une minute : main laissée en plan, ignorée).
    const timed = list.filter((e) => typeof e.dt === 'number' && e.dt > 0 && e.dt <= D.MAX_DT);
    const med = (l) => D.median(l.map((e) => e.dt));
    const timeTiles = '<div class="st-tiles wide">' + tile(secTxt(med(timed)), 'temps médian') +
      tile(secTxt(med(timed.filter((e) => e.grade !== 'ko'))), 'sur les réponses justes') +
      tile(secTxt(med(timed.filter((e) => e.grade === 'ko'))), 'sur les erreurs') +
      tile(timed.length ? Math.round((timed.filter((e) => e.dt > 8).length / timed.length) * 100) + ' %' : '—', 'réponses de plus de 8 s') + '</div>';
    const byKind = groupBy(timed, (e) => e.kind);
    const kindRows = D.modes.filter((m) => byKind.has(m.id)).map((m) => {
      const l = byKind.get(m.id);
      return '<tr><td>' + m.label + '</td><td class="num">' + l.length + '</td><td class="num">' + secTxt(med(l)) + '</td>' +
        '<td class="num">' + scoreTag(agg(l).score) + '</td></tr>';
    }).join('');
    const slow = [...groupBy(timed, (e) => e.spotKey + '|' + e.hand)].filter(([, l]) => l.length >= 2)
      .map(([, l]) => ({ e: l[0], l, m: med(l) })).sort((a, b) => b.m - a.m).slice(0, 15);
    const slowRows = slow.map(({ e, l, m }) => '<tr class="errors-hand" data-spot="' + esc(e.spotKey) + '" data-hand="' + e.hand + '">' +
      '<td class="hand">' + e.hand + '</td><td>' + spotName(e) + ' ' + D.profileBadge(e.profile) + '</td>' +
      '<td class="num">' + secTxt(m) + '</td><td class="num">' + l.length + '</td><td class="num">' + scoreTag(agg(l).score) + '</td></tr>').join('');

    return sampleNote(list.length) +
      '<h3 class="res-h">EV perdue <span>(EV GTO Wizard NL50 / live 9max, la même pour tous les profils)</span></h3>' + evTiles +
      '<p class="st-note">GTO Wizard donne l\'EV de chaque main par rapport au fold : folder à tort une main qui se joue coûte exactement son EV. ' +
      'Le coût d\'une relance ou d\'un call à tort n\'est pas dans les fichiers, ni l\'EV du squeeze et de l\'iso : ces erreurs sont comptées « non chiffrées ». ' +
      'Une main jouée par la range du site mais pas par GTO Wizard coûte ≈ 0.</p>' +
      (costRows
        ? '<h3 class="res-h">Folds les plus coûteux <span>(clic : grilles du spot)</span></h3><div class="st-scroll"><table class="errors-table st-table">' +
          '<thead><tr><th>Main</th><th>Spot</th><th class="num">EV</th><th class="num">Folds</th><th class="num">Total</th></tr></thead><tbody>' +
          costRows + '</tbody></table></div>'
        : '') +
      '<h3 class="res-h">Temps de réponse <span>(réponses de plus d\'une minute ignorées)</span></h3>' + timeTiles +
      (kindRows ? '<div class="st-scroll"><table class="errors-table st-table"><thead><tr><th>Thème</th><th class="num">Décisions</th>' +
        '<th class="num">Temps médian</th><th class="num">Score</th></tr></thead><tbody>' + kindRows + '</tbody></table></div>' : '') +
      (slowRows
        ? '<h3 class="res-h">Mains les plus hésitantes <span>(au moins 2 réponses ; clic : grilles du spot)</span></h3><div class="st-scroll">' +
          '<table class="errors-table st-table"><thead><tr><th>Main</th><th>Spot</th><th class="num">Temps médian</th><th class="num">Réponses</th>' +
          '<th class="num">Score</th></tr></thead><tbody>' + slowRows + '</tbody></table></div>'
        : '');
  }

  /* ---------- Progression ---------- */

  // Largeur des graphiques en px, celle de la fenêtre (posée à chaque rendu de l'onglet) : les
  // textes restent à leur taille réelle.
  let W = 640;

  // Score par série : une ligne, crosshair + infobulle sur chaque point.
  function lineChart(points) {
    const H = 190, L = 34, Rt = 10, T = 10, B = 22;
    const vals = points.map((p) => p.value);
    const ymin = Math.min(50, Math.floor(Math.min(...vals) / 10) * 10);
    const y = (v) => T + (1 - (v - ymin) / (100 - ymin)) * (H - T - B);
    const step = points.length > 1 ? (W - L - Rt) / (points.length - 1) : 0;
    const x = (i) => (points.length > 1 ? L + i * step : (L + W - Rt) / 2);
    let grid = '';
    for (let v = ymin; v <= 100; v += 10) {
      grid += '<line class="st-gridline" x1="' + L + '" x2="' + (W - Rt) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
        '<text class="st-axis" x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    }
    const line = '<polyline class="st-line" points="' + points.map((p, i) => x(i) + ',' + y(p.value)).join(' ') + '"/>';
    const dots = points.map((p, i) => '<circle class="st-dot" data-i="' + i + '" cx="' + x(i) + '" cy="' + y(p.value) + '" r="4"/>').join('');
    const hw = points.length > 1 ? step / 2 : (W - L - Rt) / 2;
    const hits = points.map((p, i) => '<rect class="st-hit" x="' + (x(i) - hw) + '" y="' + T + '" width="' + 2 * hw + '" height="' + (H - T - B) +
      '" data-x="' + x(i) + '" data-i="' + i + '" data-tip="' + esc(p.tip) + '"/>').join('');
    const xl = (i, anchor) => '<text class="st-axis" x="' + x(i) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '">' + points[i].label + '</text>';
    const xlabels = xl(0, points.length > 1 ? 'start' : 'middle') + (points.length > 1 ? xl(points.length - 1, 'end') : '');
    return '<svg class="st-chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Score par série">' + grid +
      '<line class="st-cross" x1="0" x2="0" y1="' + T + '" y2="' + (H - B) + '"/>' + line + dots + xlabels + hits + '</svg>';
  }

  // Volume (mains) par jour ou par semaine : barres, infobulle sur chaque barre.
  function barChart(bars) {
    const H = 160, L = 34, Rt = 10, T = 10, B = 22;
    const max = Math.max(1, ...bars.map((b) => b.value));
    const unit = max <= 10 ? 2 : max <= 50 ? 10 : max <= 200 ? 50 : max <= 1000 ? 200 : 500;
    const top = Math.ceil(max / unit) * unit;
    const y = (v) => T + (1 - v / top) * (H - T - B);
    const slot = (W - L - Rt) / bars.length;
    const bw = Math.max(2, Math.min(24, slot * 0.7));
    let grid = '';
    for (let v = 0; v <= top; v += unit) {
      grid += '<line class="st-gridline" x1="' + L + '" x2="' + (W - Rt) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
        '<text class="st-axis" x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    }
    const path = (bx, by, w, h) => {
      const r = Math.min(4, w / 2, h);
      return 'M' + bx + ',' + (by + h) + 'V' + (by + r) + 'Q' + bx + ',' + by + ' ' + (bx + r) + ',' + by + 'H' + (bx + w - r) +
        'Q' + (bx + w) + ',' + by + ' ' + (bx + w) + ',' + (by + r) + 'V' + (by + h) + 'Z';
    };
    const every = Math.ceil(bars.length / 8);
    const marks = bars.map((b, i) => {
      const cx = L + slot * i + slot / 2;
      const h = y(0) - y(b.value);
      return (b.value ? '<path class="st-bar" d="' + path(cx - bw / 2, y(b.value), bw, h) + '"/>' : '') +
        (i % every === 0 ? '<text class="st-axis" x="' + cx + '" y="' + (H - 6) + '" text-anchor="middle">' + b.label + '</text>' : '') +
        '<rect class="st-hit" x="' + (cx - slot / 2) + '" y="' + T + '" width="' + slot + '" height="' + (H - T - B) + '" data-tip="' + esc(b.tip) + '"/>';
    }).join('');
    return '<svg class="st-chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Mains jouées">' + grid + marks + '</svg>';
  }

  // Calendrier d'activité des 26 dernières semaines (une case par jour, lundi en haut).
  function calendar(counts) {
    const weeks = 26, C = 12, G = 3, Lft = 20, Top = 16;
    const start = addDays(monday(new Date()), -(weeks - 1) * 7);
    const today = startOfDay(new Date());
    const max = Math.max(0, ...Object.values(counts));
    let cells = '', months = '';
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const wd = addDays(start, w * 7);
      if (wd.getMonth() !== lastMonth) {
        lastMonth = wd.getMonth();
        if (w < weeks - 2) months += '<text class="st-axis" x="' + (Lft + w * (C + G)) + '" y="10">' + wd.toLocaleDateString('fr-FR', { month: 'short' }) + '</text>';
      }
      for (let d = 0; d < 7; d++) {
        const day = addDays(wd, d);
        if (day > today) continue;
        const n = counts[dayKey(day)] || 0;
        const lvl = n ? Math.min(3, Math.floor((n / max) * 4 - 1e-9)) : -1;
        cells += '<rect class="st-day" x="' + (Lft + w * (C + G)) + '" y="' + (Top + d * (C + G)) + '" width="' + C + '" height="' + C +
          '" rx="2" style="fill:' + (lvl < 0 ? 'var(--surface-2)' : BLUE[lvl]) + '" data-tip="' +
          esc(plural(n, 'main') + '\n' + day.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })) + '"/>';
      }
    }
    const days = ['L', '', 'M', '', 'V', '', ''].map((l, d) => (l ? '<text class="st-axis" x="0" y="' + (Top + d * (C + G) + 10) + '">' + l + '</text>' : '')).join('');
    const width = Lft + weeks * (C + G);
    return '<svg class="st-cal" width="' + width + '" height="' + (Top + 7 * (C + G)) + '" viewBox="0 0 ' + width + ' ' + (Top + 7 * (C + G)) + '" role="img" aria-label="Calendrier d\'activité">' +
      months + days + cells + '</svg>' +
      '<div class="res-legend st-cal-legend"><span>Moins</span>' + ['var(--surface-2)'].concat(BLUE).map((c) =>
        '<i style="background:' + c + '"></i>').join('') + '<span>Plus</span></div>';
  }

  function streaks(days) {
    const set = new Set(days);
    let best = 0, run = 0, prev = null;
    [...set].sort().forEach((k) => {
      const [yy, mm, dd] = k.split('-').map(Number);
      const d = new Date(yy, mm - 1, dd);
      run = prev && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
      best = Math.max(best, run);
      prev = d;
    });
    let cur = 0;
    let d = startOfDay(new Date());
    if (!set.has(dayKey(d))) d = addDays(d, -1);
    while (set.has(dayKey(d))) { cur++; d = addDays(d, -1); }
    return { cur, best };
  }

  function renderProgress(list) {
    W = Math.max(300, Math.min(960, $('#stats-body').clientWidth - 8));
    const everything = filtered({ period: false });
    const counts = {};
    everything.forEach((e) => { const k = dayKey(new Date(e.t * 1000)); counts[k] = (counts[k] || 0) + 1; });
    const { cur, best } = streaks(Object.keys(counts));
    const activeDays = new Set(list.map((e) => dayKey(new Date(e.t * 1000)))).size;
    const tile = (v, label) => '<div class="st-tile"><b>' + v + '</b><span>' + label + '</span></div>';
    const tiles = '<div class="st-tiles wide">' + tile(activeDays, 'jours actifs (période)') + tile(plural(cur, 'jour'), 'série en cours') +
      tile(plural(best, 'jour'), 'record') + tile(activeDays ? Math.round(list.length / activeDays) : 0, 'mains / jour actif') + '</div>';

    // Score par série (au moins 10 réponses), les 40 dernières.
    const series = [...groupBy(list, (e) => e.sid)].map(([sid, l]) => ({ l, t: l[0].t, s: agg(l) }))
      .filter((x) => x.s.n >= 10).sort((a, b) => a.t - b.t).slice(-40);
    const seriesChart = series.length
      ? lineChart(series.map(({ l, t, s }) => {
        const d = new Date(t * 1000);
        return {
          value: Math.round(s.score * 100), label: dateFr(d),
          tip: Math.round(s.score * 100) + ' %\nSérie du ' + dateFr(d) + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) +
            '\n' + plural(s.n, 'main') + ' · ' + modeLabel(l[0].mode || 'all') + ' · ' + plural(s.ko, 'erreur'),
        };
      }))
      : '<p class="muted">Pas encore de série d\'au moins 10 mains sur cette période.</p>';

    // Volume : par jour sur 7 / 30 jours, par semaine au-delà (52 dernières semaines au plus).
    const p = PERIODS.find((x) => x.id === view.period) || PERIODS[3];
    const byDay = p.days && p.days <= 30;
    const bars = [];
    if (byDay) {
      for (let i = p.days - 1; i >= 0; i--) {
        const d = addDays(new Date(), -i);
        const l = list.filter((e) => dayKey(new Date(e.t * 1000)) === dayKey(d));
        bars.push({ value: l.length, label: String(d.getDate()), tip: plural(l.length, 'main') + '\n' + dateFr(d) + (l.length ? ' · score ' + pct(agg(l).score) : '') });
      }
    } else if (list.length) {
      const first = monday(new Date(Math.min(...list.map((e) => e.t)) * 1000));
      const lastW = monday(new Date());
      let w = first;
      const ws = [];
      while (w <= lastW) { ws.push(w); w = addDays(w, 7); }
      const byWeek = groupBy(list, (e) => dayKey(monday(new Date(e.t * 1000))));
      ws.slice(-52).forEach((wk) => {
        const l = byWeek.get(dayKey(wk)) || [];
        bars.push({ value: l.length, label: dateFr(wk), tip: plural(l.length, 'main') + '\nSemaine du ' + dateFr(wk) + (l.length ? ' · score ' + pct(agg(l).score) : '') });
      });
    }

    return tiles +
      '<h3 class="res-h">Score par série <span>(séries d\'au moins 10 mains)</span></h3>' + seriesChart +
      '<h3 class="res-h">Mains par ' + (byDay ? 'jour' : 'semaine') + '</h3>' + (bars.length ? barChart(bars) : '') +
      '<h3 class="res-h">Activité <span>(26 dernières semaines, tous filtres sauf la période)</span></h3>' + calendar(counts);
  }

  /* ---------- Fenêtre ---------- */

  const RENDER = { overview: renderOverview, spots: renderSpots, positions: renderPositions, classes: renderClasses, grids: renderGrids, evtime: renderEvTime, progress: renderProgress };

  function renderFilters() {
    const present = (fn) => new Set(all.map(fn));
    const profiles = present((e) => e.profile);
    const heroes = present((e) => e.hero);
    const kinds = present((e) => e.kind);
    if (view.profile && !profiles.has(view.profile)) view.profile = null;
    if (view.hero && !heroes.has(view.hero)) view.hero = null;
    if (view.mode !== 'all' && !kinds.has(view.mode)) view.mode = 'all';
    const opt = (v, l, cur) => '<option value="' + v + '"' + (v === (cur || '') ? ' selected' : '') + '>' + l + '</option>';
    $('#stats-filters').innerHTML =
      '<div class="errors-modes" data-filter="period">' + PERIODS.map((p) => '<button type="button" data-v="' + p.id + '"' +
        (p.id === view.period ? ' class="active"' : '') + '>' + p.label + '</button>').join('') + '</div>' +
      '<select data-filter="format" aria-label="Format">' + opt('all', 'Tous formats', view.format) + opt('6', '6max', view.format) + opt('9', '9max', view.format) + '</select>' +
      '<select data-filter="mode" aria-label="Thème">' + opt('all', 'Tous thèmes', view.mode) +
        D.modes.filter((m) => kinds.has(m.id)).map((m) => opt(m.id, m.label, view.mode)).join('') + '</select>' +
      '<select data-filter="profile" aria-label="Profil">' + opt('', 'Tous profils', view.profile) +
        PROFILES.filter((p) => profiles.has(p.id)).map((p) => opt(p.id, p.label, view.profile)).join('') + '</select>' +
      '<select data-filter="hero" aria-label="Position du héros">' + opt('', 'Toutes positions', view.hero) +
        POS_ORDER.filter((p) => heroes.has(p)).map((p) => opt(p, p, view.hero)).join('') + '</select>';
  }

  function renderTab() {
    document.querySelectorAll('#stats-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === view.tab));
    hideTip();
    const body = $('#stats-body');
    const list = filtered();
    if (!all.length) {
      body.innerHTML = '<p class="muted">Aucune réponse enregistrée depuis la mise en place des statistiques : lance un drill, chaque réponse sera comptée ici.</p>';
      return;
    }
    if (!list.length && view.tab !== 'progress') {
      body.innerHTML = '<p class="muted">Aucune réponse pour ces filtres.</p>';
      return;
    }
    body.innerHTML = RENDER[view.tab](list);
    const fill = body.querySelector('.res-ring .fill');
    if (fill) {
      const sc = Math.round(agg(list).score * 100);
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.strokeDashoffset = D.RING_C * (1 - sc / 100); }));
    }
  }

  function render() {
    renderFilters();
    renderTab();
  }

  function open() {
    load();
    $('#stats-modal').hidden = false;
    render();
  }

  function close() {
    hideTip();
    $('#stats-modal').hidden = true;
  }

  function setTab(tab) {
    view.tab = tab;
    saveView();
    renderTab();
    $('#stats-body').scrollTop = 0;
  }

  function showSpotInTable() {
    const [kind, hero, villain, profile] = view.spot.split('|');
    close();
    D.showSpot(kind, hero, villain, profile, view.hand);
  }

  /* ---------- Infobulle (une seule, partagée par tous les graphiques) ---------- */

  const tip = document.createElement('div');
  tip.className = 'st-tip';
  tip.hidden = true;
  document.body.appendChild(tip);

  function showTip(el, ev) {
    const lines = el.dataset.tip.split('\n');
    tip.textContent = '';
    lines.forEach((l, i) => {
      const d = document.createElement(i ? 'div' : 'strong');
      d.textContent = l;
      tip.appendChild(d);
    });
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const x = Math.min(ev.clientX + 14, window.innerWidth - r.width - 8);
    const y = ev.clientY + 14 + r.height > window.innerHeight ? ev.clientY - r.height - 10 : ev.clientY + 14;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
    const svg = el.closest('svg');
    if (svg && el.dataset.x) {
      const cross = svg.querySelector('.st-cross');
      cross.setAttribute('x1', el.dataset.x);
      cross.setAttribute('x2', el.dataset.x);
      cross.classList.add('on');
      svg.querySelectorAll('.st-dot').forEach((d) => d.classList.toggle('on', d.dataset.i === el.dataset.i));
    }
  }

  function hideTip() {
    tip.hidden = true;
    document.querySelectorAll('#stats-body .st-cross.on, #stats-body .st-dot.on').forEach((el) => el.classList.remove('on'));
  }

  /* ---------- Événements ---------- */

  $('#stats-tabs').innerHTML = TABS.map((t) => '<button type="button" role="tab" data-tab="' + t.id + '">' + t.label + '</button>').join('');
  $('#stats-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) setTab(b.dataset.tab);
  });
  $('#stats-close').addEventListener('click', close);
  $('#stats-modal').addEventListener('click', (e) => { if (e.target.id === 'stats-modal') close(); });
  $('#stats-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter="period"] button');
    if (!b) return;
    view.period = b.dataset.v;
    saveView();
    render();
  });
  $('#stats-filters').addEventListener('change', (e) => {
    const k = e.target.dataset.filter;
    if (!k) return;
    view[k] = e.target.value || (k === 'mode' || k === 'format' ? 'all' : null);
    view.hand = null;
    saveView();
    render();
  });
  const body = $('#stats-body');
  body.addEventListener('click', (e) => {
    const link = e.target.closest('[data-spot]');
    if (link) { view.spot = link.dataset.spot; view.hand = link.dataset.hand || null; setTab('grids'); return; }
    const tabLink = e.target.closest('[data-tab]');
    if (tabLink) { setTab(tabLink.dataset.tab); return; }
    if (e.target.closest('#st-show-spot')) { showSpotInTable(); return; }
    const cell = e.target.closest('.st-grids [data-hand]');
    if (cell) {
      view.hand = view.hand === cell.dataset.hand ? null : cell.dataset.hand;
      renderTab();
    }
  });
  body.addEventListener('change', (e) => {
    if (e.target.id !== 'st-spot') return;
    view.spot = e.target.value;
    view.hand = null;
    renderTab();
  });
  body.addEventListener('pointermove', (e) => {
    const el = e.target.closest('[data-tip]');
    if (el) showTip(el, e);
    else hideTip();
  });
  body.addEventListener('pointerleave', hideTip);
  body.addEventListener('scroll', hideTip);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#stats-modal').hidden) close(); });

  R.stats = { open };
})();
