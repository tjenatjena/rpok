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
    { id: 'errors', label: 'Erreurs' },
    { id: 'positions', label: 'Positions' },
    { id: 'grids', label: 'Spots' },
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
  // Couleurs de Range Lab (Mobius GTO) : texte, notes, score, sens des écarts (réel passif /
  // agressif, attendu), familles de réponse dans les grilles.
  const COL = {
    text: '#ededed', muted: '#737373', soft: '#a3a3a3',
    best: '#22a25b', mistake: '#cc3d3d', score: '#34d399',
    passive: '#3494e6', aggressive: '#e8483c', expected: '#e6c830', neutral: '#737373',
    raise: '#b81e1e', call: '#1d9851', fold: '#3590c4',
  };
  // Score : vert à partir de 90, jaune à partir de 75, rouge en dessous.
  const scoreColor = (p) => (p >= 90 ? COL.score : p >= 75 ? COL.expected : COL.aggressive);
  // Séquentiel une teinte (bleu des écarts passifs) pour les volumes, du plus proche du fond au plus clair.
  const BLUE = ['#1d4b73', '#276aa3', '#3494e6', '#86c0f0'];

  // Catégories de mains : définies dans drill.js (aussi utilisées en fin de série).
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
  const view = { tab: 'overview', period: '30', format: 'all', mode: 'all', profile: null, hero: null, spot: null, hand: null, sel: null };
  try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW_KEY)) || {}, { spot: null, hand: null, sel: null }); } catch (e) { /* rien */ }
  if (!TABS.some((t) => t.id === view.tab)) view.tab = 'overview';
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
  const scoreTag = (score) => {
    const p = Math.round(score * 100);
    return '<span class="st-score" style="color:' + scoreColor(p) + '">' + p + '</span>';
  };
  const modeLabel = (kind) => (D.modes.find((m) => m.id === kind) || { label: kind }).label;
  const spotName = (e) => D.spotLabel(e);
  const plural = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
  const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dateFr = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const monday = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));

  function sampleNote(n) {
    return n < 50 ? '<p class="st-note">Échantillon faible (' + plural(n, 'décision') + ') : les écarts sont encore peu fiables.</p>' : '';
  }

  /* ---------- Vue d'ensemble : mise en page et couleurs de Range Lab (Mobius GTO) ---------- */

  const FAM_LABEL = { fold: 'Fold', call: 'Call', raise: 'Relance' };
  // Écart (en proportion) sous lequel le réel reste neutre (blanc, jauge grise).
  const NEUTRAL_GAP = 0.02;
  // Sens d'un écart : plus de fold, ou moins de call / relance = passif (bleu) ; l'inverse = agressif (rouge).
  function gapTone(fam, d) {
    if (Math.abs(d) < NEUTRAL_GAP) return 'neutral';
    return (fam === 'fold' ? d > 0 : d < 0) ? 'passive' : 'aggressive';
  }
  const TONE = { neutral: COL.neutral, passive: COL.passive, aggressive: COL.aggressive };
  const toneText = (t) => (t === 'neutral' ? COL.text : TONE[t]);
  // Fréquences comme Range Lab : entiers à partir de 10, une décimale en dessous.
  const rateTxt = (x) => {
    const v = x * 100;
    return v < 0.05 ? '0' : v >= 9.95 ? String(Math.round(v)) : num(v);
  };
  const gapTxt = (d) => {
    const v = Math.round(d * 1000) / 10;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v));
  };
  // Jauge d'écart centrée sur l'attendu (repère jaune) : remplie vers la gauche si le réel est en
  // dessous, vers la droite au-dessus ; METER_HALF (25 points) remplit une moitié.
  const METER_HALF = 0.25;
  function meter(d, color) {
    const w = Math.min(50, (Math.abs(d) / METER_HALF) * 50);
    const fill = w >= 0.3 ? '<i class="mb-fill ' + (d < 0 ? 'neg' : 'pos') + '" style="width:' + w.toFixed(2) + '%;background:' + color + '"></i>' : '';
    return '<span class="mb-meter">' + fill + '<b class="mb-marker"></b></span>';
  }

  // Icônes (Lucide, licence ISC).
  const ICON = {
    best: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>',
    good: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    ko: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>',
    scale: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/>' +
      '<path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 17h6v-6"/><path d="m22 17-8.5-8.5-5 5L2 7"/></svg>',
  };

  // Jauge du score : arc de 240°, rempli (animé) selon le score.
  function gauge(p) {
    const d = 'M30.7 140 A80 80 0 1 1 169.3 140';
    return '<div class="mb-gauge" style="--c:' + scoreColor(p) + '"><svg viewBox="0 0 200 150" aria-hidden="true">' +
      '<path class="trk" d="' + d + '"/>' + (p > 0 ? '<path class="val" d="' + d + '" pathLength="100" data-p="' + p + '"/>' : '') +
      '</svg><div class="mb-gauge-c"><strong>' + p + '</strong><span>Score</span></div></div>';
  }

  // Fréquences par famille de réponse, réel et attendu, pour chaque main d'une liste de décisions.
  function handFamilies(list) {
    const out = {};
    list.forEach((e) => {
      const h = out[e.hand] || (out[e.hand] = { n: 0, ko: 0, act: { fold: 0, call: 0, raise: 0 }, exp: { fold: 0, call: 0, raise: 0 } });
      h.n++;
      if (e.grade === 'ko') h.ko++;
      h.act[e.fam]++;
      FAMILIES.forEach((k) => { h.exp[k] += e.exp[k]; });
    });
    Object.values(out).forEach((h) => FAMILIES.forEach((k) => { h.act[k] /= h.n; h.exp[k] /= h.n; }));
    return out;
  }

  // Fond d'une case : relance, call puis fold de gauche à droite (couleurs Range Lab).
  function familyBg(sh) {
    const stops = [];
    let acc = 0;
    ['raise', 'call', 'fold'].forEach((k) => {
      const f = sh[k] || 0;
      if (f <= 0.001) return;
      stops.push(COL[k] + ' ' + (acc * 100).toFixed(1) + '%', COL[k] + ' ' + ((acc + f) * 100).toFixed(1) + '%');
      acc += f;
    });
    return stops.length ? 'linear-gradient(to right, ' + stops.join(', ') + ')' : '';
  }
  const famList = (sh) => ['raise', 'call', 'fold'].filter((k) => sh[k] > 0.001)
    .map((k) => FAM_LABEL[k].toLowerCase() + ' ' + Math.round(sh[k] * 100) + ' %').join(', ');

  // Grille 13×13 façon Range Lab ; cell(h) -> { bg, tip, cls } ou null (case vide).
  function mbGrid(cell) {
    let cells = '';
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const h = handAt(r, c);
        const x = cell(h);
        cells += '<span class="mb-cell' + (x ? '' : ' empty') + (x && x.cls ? ' ' + x.cls : '') + '" data-hand="' + h + '"' +
          (x && x.tip ? ' data-tip="' + esc(x.tip) + '"' : '') + (x && x.bg ? ' style="background:' + x.bg + '"' : '') + '>' + h + '</span>';
      }
    }
    return '<div class="mb-frame"><div class="mb-grid">' + cells + '</div></div>';
  }
  const famLegend = '<div class="mb-legend">' + ['raise', 'call', 'fold'].map((k) =>
    '<span><i style="background:' + COL[k] + '"></i>' + FAM_LABEL[k] + '</span>').join('') +
    '<span><i class="none"></i>non posée</span></div>';

  function renderOverview(list) {
    const s = agg(list);
    const p = Math.round(s.score * 100);
    const vp = (x) => x.call + x.raise;
    const raiseGap = s.rate('raise') - s.expRate('raise');
    const vpipGap = (vp(s.act) - vp(s.exp)) / s.n;
    const [styleTxt, styleCol, styleIcon] = Math.abs(raiseGap) < NEUTRAL_GAP && Math.abs(vpipGap) < NEUTRAL_GAP ? ['Équilibré', COL.best, ICON.scale]
      : Math.abs(raiseGap) >= Math.abs(vpipGap) ? (raiseGap > 0 ? ['Agressif', COL.aggressive, ICON.up] : ['Passif', COL.passive, ICON.down])
      : vpipGap > 0 ? ['Trop large', COL.aggressive, ICON.up] : ['Trop serré', COL.passive, ICON.down];
    const overview = '<section class="mb-panel mb-ov"><span class="mb-label">Vue d\'ensemble</span><div class="mb-ov-body">' + gauge(p) +
      '<div class="mb-ov-stat"><b>' + s.n + '</b><span>Décisions</span></div>' +
      '<div class="mb-ov-stat" data-tip="' + esc(styleTxt + '\nrelance ' + gapTxt(raiseGap) + ' pts, VPIP ' + gapTxt(vpipGap) + ' pts vs attendu') + '">' +
      '<b class="mb-style" style="color:' + styleCol + '">' + styleIcon + '<span style="color:' + COL.text + '">' + styleTxt + '</span></b><span>Style de jeu</span></div>' +
      '</div></section>';

    const grades = [['best', 'Best', ICON.best, COL.best], ['good', 'Good', ICON.good, COL.best], ['ko', 'Mistake', ICON.ko, COL.mistake]];
    const gradePanel = '<section class="mb-panel mb-grades"><span class="mb-label">Notes</span>' + grades.map(([g, l, icon, c]) => {
      const v = s.n ? (s[g] / s.n) * 100 : 0;
      return '<div class="mb-grade"><div class="mb-grade-head"><span class="mb-grade-label" style="color:' + c + '">' + icon + l + '</span>' +
        '<span><b>' + num(v) + ' %</b><small>' + s[g] + '</small></span></div><div class="mb-track"><i style="width:' + v.toFixed(2) +
        '%;background:linear-gradient(90deg, color-mix(in srgb, ' + c + ' 35%, transparent), ' + c + ')"></i></div></div>';
    }).join('') + '</section>';

    // Cartes VPIP / PFR / 3bet : réel (coloré selon le sens de l'écart), jauge, attendu (jaune).
    const keyCard = (label, l, fn) => {
      if (!l.length) return '<div class="mb-panel mb-key"><div class="mb-key-label"><span>' + label + '</span><small>0</small></div><div class="mb-key-row muted">—</div></div>';
      const a = l.reduce((t, e) => t + (fn(e.fam === 'fold' ? { fold: 1, call: 0, raise: 0 } : e.fam === 'call' ? { fold: 0, call: 1, raise: 0 } : { fold: 0, call: 0, raise: 1 })), 0) / l.length;
      const x = l.reduce((t, e) => t + fn(e.exp), 0) / l.length;
      const tone = gapTone('raise', a - x);
      return '<div class="mb-panel mb-key"><div class="mb-key-label"><span>' + label + '</span><small>' + l.length + '</small></div>' +
        '<div class="mb-key-row"><span class="mb-actual" style="color:' + toneText(tone) + '">' + rateTxt(a) + '</span>' + meter(a - x, TONE[tone]) +
        '<span class="mb-exp">' + rateTxt(x) + '</span></div></div>';
    };
    const threebets = list.filter((e) => e.kind === 'threebet' || e.kind === 'bbdef');
    const keys = '<div class="mb-keys">' + keyCard('VPIP', list, (f) => f.call + f.raise) + keyCard('PFR', list, (f) => f.raise) +
      keyCard('3bet', threebets, (f) => f.raise) + '</div>';

    // Tableau des fréquences : Global puis chaque thème ; un clic sur un réel ouvre son détail.
    const byKind = groupBy(list, (e) => e.kind);
    const rows = [{ id: 'all', label: 'Global', l: list }].concat(D.modes.filter((m) => byKind.has(m.id))
      .map((m) => ({ id: m.id, label: m.label, l: byKind.get(m.id) }))).map((r) => Object.assign(r, { s: agg(r.l) }));
    const hasFam = (r, f) => r.s.act[f] > 0 || r.s.exp[f] > EPS;
    let sel = view.sel && view.sel.split('|');
    if (!sel || !rows.some((r) => r.id === sel[0] && hasFam(r, sel[1]))) {
      // Par défaut : le plus gros écart parmi les thèmes d'au moins 10 décisions (sinon Global fold).
      let best = null;
      rows.filter((r) => r.id !== 'all' && r.s.n >= 10).forEach((r) => FAMILIES.forEach((f) => {
        const g = Math.abs(r.s.rate(f) - r.s.expRate(f));
        if (hasFam(r, f) && (!best || g > best.g)) best = { id: r.id, f, g };
      }));
      sel = best ? [best.id, best.f] : ['all', 'fold'];
      view.sel = sel.join('|');
    }
    const freq = '<section class="mb-card"><div class="mb-card-head"><h3>Fréquences</h3><span class="mb-hint">clic sur un réel : détail par catégorie de mains</span></div>' +
      '<div class="st-scroll"><table class="mb-freq"><thead><tr><th class="lbl"></th>' +
      FAMILIES.map((f) => '<th colspan="2" class="grp">' + FAM_LABEL[f] + '</th>').join('') + '<th class="grp sc">Score</th></tr></thead><tbody>' +
      rows.map((r) => '<tr' + (r.id === 'all' ? ' class="overall"' : '') + '><td class="lbl">' + r.label + '<small>' + r.s.n + '</small></td>' +
        FAMILIES.map((f) => {
          if (!hasFam(r, f)) return '<td class="act grp na">—</td><td class="exp na">—</td>';
          const a = r.s.rate(f), x = r.s.expRate(f);
          const on = sel[0] === r.id && sel[1] === f;
          return '<td class="act grp' + (on ? ' sel' : '') + '" data-sel="' + r.id + '|' + f + '" style="color:' + toneText(gapTone(f, a - x)) + '">' + rateTxt(a) + '</td>' +
            '<td class="exp">' + rateTxt(x) + '</td>';
        }).join('') +
        '<td class="sc grp" style="color:' + scoreColor(Math.round(r.s.score * 100)) + '">' + Math.round(r.s.score * 100) + '</td></tr>').join('') +
      '</tbody></table></div></section>';

    // Détail du réel choisi : total, puis chaque catégorie de mains, puis range réelle vs attendue.
    const row = rows.find((r) => r.id === sel[0]);
    const f = sel[1];
    const lineHtml = (label, n, a, x, color, dot) => '<div class="mb-line">' +
      '<span class="mb-line-label">' + (dot ? '<i style="background:' + dot + '"></i>' : '') + label + '<small>' + n + '</small></span>' +
      meter(a - x, color) + '<span class="mb-num">' + rateTxt(a) + '</span><span class="mb-num exp">' + rateTxt(x) + '</span>' +
      '<span class="mb-num gap">' + gapTxt(a - x) + '</span></div>';
    const byClass = groupBy(row.l, (e) => e.cls);
    const classLines = D.HAND_CLASSES.filter((c) => byClass.has(c.id)).map((c) => {
      const cs = agg(byClass.get(c.id));
      return lineHtml(c.label, cs.n, cs.rate(f), cs.expRate(f), c.color, c.color);
    }).join('');
    const hf = handFamilies(row.l);
    const cellTip = (h, sh, which) => h + ' · ' + plural(hf[h].n, 'décision') + (hf[h].ko ? ' · ' + plural(hf[h].ko, 'erreur') : '') +
      '\nréel : ' + famList(hf[h].act) + '\nattendu : ' + famList(hf[h].exp);
    const grid = (which) => mbGrid((h) => (hf[h] ? { bg: familyBg(hf[h][which]), tip: cellTip(h) } : null));
    const tone = gapTone(f, row.s.rate(f) - row.s.expRate(f));
    const detail = '<section class="mb-card"><div class="mb-card-head"><h3>' + (row.id === 'all' ? 'Global' : row.label) + ' – range de ' + FAM_LABEL[f] + '</h3></div>' +
      '<div class="mb-lines"><div class="mb-line mb-line-head"><span></span><span></span><span class="mb-num">Réel</span><span class="mb-num">Attendu</span><span class="mb-num">Écart</span></div>' +
      lineHtml(FAM_LABEL[f], row.s.n, row.s.rate(f), row.s.expRate(f), TONE[tone] === COL.neutral ? COL.neutral : TONE[tone], null) +
      '<div class="mb-classes">' + classLines + '</div></div>' +
      '<div class="mb-sub"><div class="mb-card-head"><h3>Range réelle vs attendue</h3></div><div class="mb-grids">' +
      '<div><div class="mb-grid-title">Réelle</div>' + grid('act') + '</div>' +
      '<div><div class="mb-grid-title">Attendue</div>' + grid('exp') + '</div></div>' + famLegend + '</div></section>';

    return sampleNote(s.n) + '<div class="mb-top">' + overview + gradePanel + '</div>' + keys + freq + detail;
  }

  /* ---------- Erreurs : mains les plus ratées, avec l'erreur type ---------- */

  // Archive v1 (ancien journal, sans date) : comptée seulement avec la période « Tout » et tous
  // formats ; les filtres thème, profil et position s'appliquent.
  function archiveEntries() {
    if (view.period !== 'all' || view.format !== 'all') return [];
    return Object.entries(D.log.archive()).map(([key, e]) => {
      const [k0, hero, villain, profile, hand] = key.split('|');
      return { kind: k0 === 'threebet' && hero === 'BB' ? 'bbdef' : k0, hero, villain: villain || null, profile, hand,
        n: e.n || 0, w: e.w || 0, mix: e.mix || 0, m: e.m || {} };
    }).filter((e) => D.kinds[e.kind] && profileOf(e.profile) && e.n > 0 && (view.mode === 'all' || e.kind === view.mode) &&
      (!view.profile || e.profile === view.profile) && (!view.hero || e.hero === view.hero));
  }

  // Confusion la plus fréquente d'une main, ex. « Fold au lieu de Raise ».
  function mainMistake(x) {
    const top = Object.entries(x.m).sort((a, b) => b[1] - a[1])[0];
    if (!top) return '';
    const [given, correct] = top[0].split('>');
    return D.answerLabel(given, x) + ' au lieu de ' + D.answerLabel(correct, x);
  }

  function renderErrors(list) {
    const byKey = new Map();
    const get = (e) => {
      const key = [e.kind, e.hero, e.villain || '', e.profile, e.hand].join('|');
      if (!byKey.has(key)) {
        byKey.set(key, { spotKey: [e.kind, e.hero, e.villain || '', e.profile].join('|'), kind: e.kind, hero: e.hero,
          villain: e.villain || null, profile: e.profile, hand: e.hand, n: 0, w: 0, mix: 0, m: {} });
      }
      return byKey.get(key);
    };
    const archive = archiveEntries();
    archive.forEach((a) => {
      const x = get(a);
      x.n += a.n;
      x.w += a.w;
      x.mix += a.mix;
      Object.entries(a.m).forEach(([k, c]) => { x.m[k] = (x.m[k] || 0) + c; });
    });
    list.forEach((e) => {
      const x = get(e);
      x.n++;
      if (e.grade === 'ko') {
        x.w++;
        const k = e.given + '>' + D.eventRef(e);
        x.m[k] = (x.m[k] || 0) + 1;
      }
    });
    const entries = [...byKey.values()];
    const total = entries.reduce((t, x) => t + x.n, 0);
    const wrong = entries.reduce((t, x) => t + x.w, 0);
    const mix = entries.reduce((t, x) => t + x.mix, 0);
    const hasArchive = Object.keys(D.log.archive()).length > 0;
    const archiveNote = archive.length
      ? '<p class="st-note">Ancien journal inclus (' + plural(archive.reduce((t, a) => t + a.n, 0), 'réponse') + ' sans date).</p>'
      : hasArchive ? '<p class="st-note">L\'ancien journal (sans date) n\'est compté qu\'avec la période « Tout » et tous formats.</p>' : '';
    if (!total) return archiveNote + '<p class="muted">Aucune réponse pour ces filtres.</p>';

    const tile = (v, label) => '<div class="st-tile"><b>' + v + '</b><span>' + label + '</span></div>';
    const missed = entries.filter((x) => x.w);
    const tiles = '<div class="st-tiles wide">' + tile(wrong, 'erreurs') + tile(total, 'réponses') +
      tile(Math.round((wrong / total) * 100) + ' %', 'taux d\'erreur') + tile(missed.length, 'mains ratées (spot compris)') + '</div>';

    // Mains les plus ratées : d'abord les vraies erreurs (hors anciennes erreurs sur main mixte).
    const rows = missed.sort((a, b) => (b.w - b.mix) - (a.w - a.mix) || b.w - a.w || b.w / b.n - a.w / a.n).slice(0, 40)
      .map((x) => '<tr class="errors-hand" data-spot="' + esc(x.spotKey) + '" data-hand="' + x.hand + '">' +
        '<td class="hand">' + x.hand + '</td><td>' + spotName(x) + ' ' + D.profileBadge(x.profile) + '</td>' +
        '<td>' + mainMistake(x) + '</td><td class="num">' + x.w + ' / ' + x.n +
        (x.mix ? ' <span class="muted" title="Anciennes erreurs où la réponse donnée faisait partie de la stratégie (main mixte)">(' +
          x.mix + ' mixte' + (x.mix > 1 ? 's' : '') + ')</span>' : '') + '</td>' +
        '<td class="num">' + Math.round((x.w / x.n) * 100) + ' %</td></tr>').join('');

    return archiveNote + tiles + (mix ? '<p class="st-note">Dont ' + mix + ' anciennes erreurs sur une main mixte (avant la règle du jaune).</p>' : '') +
      (rows
        ? '<h3 class="res-h">Mains les plus ratées <span>(clic : grilles du spot)</span></h3><div class="st-scroll"><table class="errors-table st-table">' +
          '<thead><tr><th>Main</th><th>Spot</th><th>Erreur type</th><th class="num">Erreurs</th><th class="num">Taux</th></tr></thead><tbody>' +
          rows + '</tbody></table></div>'
        : '<p class="muted">Aucune erreur pour ces filtres.</p>');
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
      return '<td class="st-cell" style="--c:' + scoreColor(p) + '" data-tip="' + esc(tip) + '">' + p +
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

  /* ---------- Spots : grilles réelle / attendue / erreurs d'un spot ---------- */

  function spotRange(kind, hero, villain, profile) {
    const data = window.RANGES[D.kinds[kind].spot] || {};
    if (kind === 'open') return (data[hero] || {})[profile];
    if (kind === 'squeeze') {
      const [o, c] = villain.split('+');
      return (((data[hero] || {})[o] || {})[c] || {})[profile];
    }
    return ((data[hero] || {})[villain] || {})[profile];
  }

  // Range actuelle du site regroupée en familles (actions hors réponses du drill = fold, ex.
  // « call si 3b petit »), pour la grille « Attendue ».
  function familyStrategy(kind, spot) {
    const strat = buildStrategy(spot);
    const groups = D.kinds[kind].groups;
    const out = {};
    Object.entries(strat).forEach(([h, s]) => {
      const f = { fold: 0, call: 0, raise: 0 };
      Object.entries(groups).forEach(([answer, acts]) => { f[family(answer)] += acts.reduce((t, a) => t + (s[a] || 0), 0); });
      f.fold = Math.max(0, 1 - f.call - f.raise);
      out[h] = f;
    });
    return out;
  }

  function renderGrids(list) {
    const spots = [...groupBy(list, (e) => e.spotKey)].map(([k, l]) => ({ k, l })).sort((a, b) => b.l.length - a.l.length);
    if (!spots.length) return '';
    const cur = spots.find((x) => x.k === view.spot) || spots[0];
    view.spot = cur.k;
    const e0 = cur.l[0];
    const hf = handFamilies(cur.l);
    const spot = spotRange(e0.kind, e0.hero, e0.villain, e0.profile);
    const range = spot ? familyStrategy(e0.kind, spot) : null;
    const sel = '<select id="st-spot" aria-label="Spot">' + spots.map(({ k, l }) =>
      '<option value="' + esc(k) + '"' + (k === cur.k ? ' selected' : '') + '>' + esc(spotName(l[0]) + ' · ' +
        profileOf(l[0].profile).label + ' (' + l.length + ')') + '</option>').join('') + '</select>';
    const hit = (h) => (h === view.hand ? 'hit' : '');
    const tip = (h) => (hf[h]
      ? h + ' · ' + plural(hf[h].n, 'décision') + (hf[h].ko ? ' · ' + plural(hf[h].ko, 'erreur') : '') +
        '\nréel : ' + famList(hf[h].act) + '\nattendu : ' + famList(hf[h].exp)
      : h + '\nnon posée' + (range ? '\nrange : ' + famList(range[h]) : ''));

    const played = mbGrid((h) => (hf[h] ? { bg: familyBg(hf[h].act), tip: tip(h), cls: hit(h) } : { tip: tip(h), cls: 'empty ' + hit(h) }));
    const expected = range
      ? mbGrid((h) => ({ bg: familyBg(range[h]) || 'rgba(255,255,255,.05)', tip: tip(h), cls: hit(h) }))
      : '<p class="muted">Range introuvable (spot retiré du site).</p>';
    const errors = mbGrid((h) => {
      if (!hf[h]) return { tip: tip(h), cls: 'empty ' + hit(h) };
      const rate = hf[h].ko / hf[h].n;
      return { bg: 'color-mix(in srgb, ' + COL.aggressive + ' ' + Math.round(rate * 100) + '%, rgba(255,255,255,.08))',
        tip: Math.round(rate * 100) + ' % d\'erreurs\n' + tip(h), cls: hit(h) };
    });
    const errLegend = '<div class="mb-legend"><span>0 %</span><span class="st-ramp"></span><span>100 % d\'erreurs</span>' +
      '<span><i class="none"></i>non posée</span></div>';

    const st = view.hand && hf[view.hand];
    const detail = view.hand
      ? '<p class="st-detail"><b>' + view.hand + '</b> · ' + (st ? plural(st.n, 'décision') + (st.ko ? ', ' + plural(st.ko, 'erreur') : '') +
        ' — réel : ' + famList(st.act) + ' — attendu : ' + famList(st.exp) : 'non posée sur ce spot') + '</p>'
      : '<p class="st-detail muted">Clique une case pour le détail de la main.</p>';

    const s = agg(cur.l);
    return '<div class="st-spotbar">' + sel + scoreTag(s.score) + '<small class="muted">' + plural(s.n, 'décision') + ' · ' +
      Object.keys(hf).length + ' mains posées</small><button type="button" id="st-show-spot" class="st-btn">Voir dans la table</button></div>' +
      detail +
      '<div class="st-grids">' +
      '<figure><div class="mb-grid-title">Réelle</div>' + played + famLegend + '</figure>' +
      '<figure><div class="mb-grid-title">Attendue <span class="muted">(range du site)</span></div>' + expected + famLegend + '</figure>' +
      '<figure><div class="mb-grid-title">Erreurs</div>' + errors + errLegend + '</figure></div>';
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

  const RENDER = { overview: renderOverview, errors: renderErrors, positions: renderPositions, grids: renderGrids, evtime: renderEvTime, progress: renderProgress };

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
    if (!all.length && !(view.tab === 'errors' && Object.keys(D.log.archive()).length)) {
      body.innerHTML = '<p class="muted">Aucune réponse enregistrée depuis la mise en place des statistiques : lance un drill, chaque réponse sera comptée ici.</p>';
      return;
    }
    if (!list.length && view.tab !== 'progress' && view.tab !== 'errors') {
      body.innerHTML = '<p class="muted">Aucune réponse pour ces filtres.</p>';
      return;
    }
    body.innerHTML = RENDER[view.tab](list);
    // Remplissage animé de la jauge du score.
    const arc = body.querySelector('.mb-gauge .val');
    if (arc) requestAnimationFrame(() => requestAnimationFrame(() => { arc.style.strokeDasharray = arc.dataset.p + ' 100'; }));
  }

  function render() {
    renderFilters();
    renderTab();
  }

  function open() {
    load();
    $('#stats-modal').hidden = false;
    document.body.classList.add('stats-open');
    render();
  }

  function close() {
    hideTip();
    $('#stats-modal').hidden = true;
    document.body.classList.remove('stats-open');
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
    view.sel = null;
    saveView();
    render();
  });
  const body = $('#stats-body');
  body.addEventListener('click', (e) => {
    const link = e.target.closest('[data-spot]');
    if (link) {
      if (!filtered().some((x) => x.spotKey === link.dataset.spot)) {
        const [kind, hero, villain, profile] = link.dataset.spot.split('|');
        close();
        D.showSpot(kind, hero, villain, profile, link.dataset.hand || null);
        return;
      }
      view.spot = link.dataset.spot;
      view.hand = link.dataset.hand || null;
      setTab('grids');
      return;
    }
    const selCell = e.target.closest('[data-sel]');
    if (selCell) { view.sel = selCell.dataset.sel; renderTab(); return; }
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

  // Pied de la fenêtre : export / import du journal (réunir PC et téléphone) et remise à zéro.
  const reload = () => { load(); render(); };
  $('#stats-export').addEventListener('click', D.exportLog);
  $('#stats-import').addEventListener('click', () => $('#stats-import-file').click());
  $('#stats-import-file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => D.importLog(reader.result, reload);
    reader.readAsText(file);
  });
  $('#stats-reset').addEventListener('click', () => { if (D.resetLog()) reload(); });

  R.stats = { open };
})();
