/* Drill : questions tirées dans les ranges, verdicts, fin de série (score + erreurs) et journal
   des erreurs. S'appuie sur le cœur exposé par app.js (window.RPok) et s'y branche en
   remplissant RPok.drill, que app.js interroge pour la table, la grille et le panneau. */
(function () {
  'use strict';

  const R = window.RPok;
  // POSITIONS et tableLevel changent (format, table) : toujours lus via R.POSITIONS / R.tableLevel.
  const {
    state, PROFILES, profileOf, tableEl, $, fmt, lerp, seatXY, combos, allHands, handAt,
    buildStrategy, heroOpenStrategy, background, render, renderTable, renderGrid, renderProfiles, hideMenu, setFormat,
  } = R;

  /* ---------- Drill (entraînement sur tous les spots) ---------- */

  // Modes du menu Drill ; 'all' mélange au hasard les questions des autres modes, 'leaks' (Mes
  // fuites) reprend les mains ratées en répétition espacée puis les spots les plus faibles.
  // 'allreg' mélange aussi tous les types, en vs. reg seulement, plus l'iso (tous ses profils, l'iso
  // n'ayant pas de vs. reg) ; « direct » : lancé d'un clic, sans sous-menu de profils.
  const DRILL_MODES = [
    { id: 'all', label: 'ALL' },
    { id: 'allreg', label: 'ALL vs reg + Iso', direct: true },
    { id: 'leaks', label: 'Mes fuites' },
    { id: 'bvb', label: 'Bataille de blindes' },
    { id: 'open', label: 'Open' },
    { id: 'threebet', label: '3b' },
    { id: 'bbdef', label: 'Def BB' },
    { id: 'vs3bet', label: 'Def vs 3b' },
    { id: 'squeeze', label: 'Squeeze' },
    { id: 'iso', label: 'Iso' },
  ];
  // Types de question : spot de RANGES interrogé, réponses proposées (dans l'ordre des boutons)
  // et actions de la range regroupées sous chaque réponse (le reste = fold). « hero » restreint
  // les positions du héros : le 3b exclut BB, dont la défense face à un open a son propre mode.
  //   3bet / 5bet all-in et variantes BB (value / linéaire / polarisé) -> 3bet
  //   4bet all-in et 4bet light -> 4bet ; « call si 3b petit » -> fold (3bet de taille standard)
  //   « call si baleine en blindes » -> fold (pas de baleine par défaut)
  //   iso « large » (mains jouées en plus / iso à une autre taille) -> iso
  const THREEBET_ACTIONS = ['5bet', '3bet', '3bvalue', '3blin', '3bpol'];
  const DRILL_KINDS = {
    open: { spot: 'open', answers: ['fold', 'raise'], groups: { raise: ['raise'] } },
    threebet: { spot: 'threebet', answers: ['fold', 'call', '3bet'], groups: { '3bet': THREEBET_ACTIONS, call: ['call'] }, hero: (h) => h !== 'BB' },
    bbdef: { spot: 'threebet', answers: ['fold', 'call', '3bet'], groups: { '3bet': THREEBET_ACTIONS, call: ['call'] }, hero: (h) => h === 'BB' },
    vs3bet: { spot: 'vs3bet', answers: ['fold', 'call', '4bet'], groups: { '4bet': ['4bet', '4betlight', 'jam'], call: ['call'] } },
    squeeze: { spot: 'squeeze', answers: ['fold', 'call', 'squeeze'], groups: { squeeze: ['squeeze'], call: ['call'] } },
    iso: { spot: 'iso', answers: ['fold', 'iso'], groups: { iso: ['iso', 'large'] } },
  };
  // Def BB : quand le 3bet de la range n'est fait que de 3b liné et/ou 3b pola (ex. BB vs BU),
  // chaque variante présente a son propre bouton au lieu d'un « 3bet » unique.
  const BB_SPLIT_3BET = ['3blin', '3bpol'];
  // Iso : quand « large » a sa propre taille (BB vs SB : iso mergé 4x et iso polarisé 7x), ce sont
  // deux réponses distinctes, « Iso 4 » et « Iso 7 », au lieu d'un « Iso » unique.
  const isoSplit = (spot) => !!(spot && spot.actions.large && spot.actions.iso && spot.sizes
    && spot.sizes.large && spot.sizes.large !== spot.size);
  // Taille de la réponse d'iso découpée (null sinon) ; q = question, ou réponse du journal (le spot
  // est alors retrouvé dans RANGES).
  function isoSplitSize(a, q) {
    if (q.kind !== 'iso' || (a !== 'iso' && a !== 'large')) return null;
    const spot = q.spot || (((window.RANGES.iso[q.hero] || {})[q.villain] || {})[q.profile]);
    if (!isoSplit(spot)) return null;
    return a === 'large' ? spot.sizes.large : spot.size;
  }
  function drillAnswerSet(kind, spot) {
    const cfg = DRILL_KINDS[kind];
    if (kind === 'iso' && isoSplit(spot)) {
      return { answers: ['fold', 'large', 'iso'], groups: { large: ['large'], iso: ['iso'] } };
    }
    if (kind === 'bbdef') {
      const threebets = THREEBET_ACTIONS.filter((a) => spot.actions[a]);
      if (threebets.length && threebets.every((a) => BB_SPLIT_3BET.includes(a))) {
        return {
          answers: ['fold', 'call'].concat(threebets),
          groups: Object.assign({ call: ['call'] }, ...threebets.map((a) => ({ [a]: [a] }))),
        };
      }
    }
    return { answers: cfg.answers, groups: cfg.groups };
  }
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // Libellé d'une réponse : BB face à un limp ne folde pas, il checke ; libellés courts pour les
  // variantes de 3bet de la BB.
  const DRILL_ANSWER_LABELS = { '3blin': '3b liné', '3bpol': '3b pola' };
  // Iso découpé : la taille fait partie du libellé (« Iso 4 », « Iso 7 »).
  function answerLabel(a, q) {
    if (a === 'fold' && q.kind === 'iso' && q.hero === 'BB') return 'Check';
    const isoSize = isoSplitSize(a, q);
    if (isoSize != null) return 'Iso ' + fmt(isoSize);
    return DRILL_ANSWER_LABELS[a] || window.ACTIONS[a].label;
  }

  // Libellé avec le sizing de la relance (ex. « Raise 2,5 ») : taille propre à l'action (champ
  // « sizes » du spot) sinon « size », pour chaque action de la range regroupée sous la réponse ;
  // deux tailles sont listées (ex. iso BB vs SB « 4 / 7 »), trois ou plus en fourchette (« 11–13 »),
  // le 4bet all-in ajoute « AI ».
  function answerSizing(a, q) {
    const acts = (q.groups[a] || []).filter((x) => q.spot.actions[x]);
    if (a === 'call' || !acts.length || isoSplitSize(a, q) != null) return '';
    let sizes = [...new Set(acts.filter((x) => x !== 'jam')
      .map((x) => (q.spot.sizes && q.spot.sizes[x]) || q.spot.size))].sort((x, y) => x - y);
    sizes = sizes.length > 2 ? [fmt(sizes[0]) + '–' + fmt(sizes[sizes.length - 1])] : sizes.map(fmt);
    if (acts.includes('jam')) sizes.push('AI');
    return sizes.join(' / ');
  }

  const answerText = (a, q) => (answerLabel(a, q) + ' ' + answerSizing(a, q)).trim();

  // Actions des vilains d'une question. villain = position du vilain, ou « ouvreur+caller » pour
  // le squeeze.
  function drillVillains(kind, villain) {
    if (!villain) return {};
    if (kind === 'squeeze') {
      const [opener, caller] = villain.split('+');
      return { [opener]: 'raise', [caller]: 'call' };
    }
    return { [villain]: { vs3bet: '3bet', iso: 'limp' }[kind] || 'raise' };
  }

  // Situations interrogeables : { hero, villain, byProfile } pour chaque range définie du type de
  // question, limitées aux positions du format (BB ne peut pas ouvrir, UTG à UTG2 seulement en 9max).
  function drillSituations(kind) {
    const cfg = DRILL_KINDS[kind];
    const data = window.RANGES[cfg.spot];
    let out;
    if (cfg.spot === 'open') {
      out = Object.keys(data).map((hero) => ({ hero, villain: null, byProfile: data[hero] }));
    } else if (cfg.spot === 'squeeze') {
      out = Object.entries(data).flatMap(([hero, byOpener]) => Object.entries(byOpener).flatMap(([opener, byCaller]) =>
        Object.entries(byCaller).map(([caller, byProfile]) => ({ hero, villain: opener + '+' + caller, byProfile }))));
    } else {
      out = Object.entries(data).flatMap(([hero, byVillain]) =>
        Object.entries(byVillain).map(([villain, byProfile]) => ({ hero, villain, byProfile })));
    }
    return out.filter((s) => R.POSITIONS.includes(s.hero) && (!cfg.hero || cfg.hero(s.hero)) &&
      (!s.villain || s.villain.split('+').every((v) => R.POSITIONS.includes(v))));
  }

  // Un drill dure DRILL_LENGTH mains ; à la fin, une fenêtre donne le score et les erreurs.
  const DRILL_LENGTH = 100;
  let drillStats = { correct: 0, total: 0 };
  // Réponses de la série en cours : { q, action, verdict } (verdict de drillVerdict).
  let drillSession = [];
  // Identifiant de la série en cours (journal v2), posé au lancement du drill.
  let drillSessionId = null;
  // Résultat de la dernière série terminée (réaffichable depuis le menu Drill).
  let lastDrillResult = null;
  let drillQuestion = null;
  // true une fois la question courante répondue : affiche alors toute la range de l'exercice.
  let drillAnswered = false;
  // Instant de la réponse (ms) : un clic sur un bouton juste après ne passe pas encore à la suite.
  let answeredAt = 0;

  // Part des questions tirées parmi les mains « border » (le reste : n'importe quelle main).
  const DRILL_BORDER_SHARE = 0.85;

  // Tire une main au hasard parmi hands, pondérée par son nombre de combos (une main offsuit
  // sort plus souvent qu'une paire, comme à la table).
  function pickWeightedHand(hands) {
    const weights = hands.map(combos);
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < hands.length; i++) {
      r -= weights[i];
      if (r <= 0) return hands[i];
    }
    return hands[hands.length - 1];
  }

  // Mains « border » d'une range (freqs : main -> { action: fréquence } sans le fold) : mains à
  // fréquence mixte, ou dont une case voisine dans la grille (les 8 autour, diagonales comprises) n'a pas
  // la même action majoritaire. Ce sont les décisions où l'on se trompe, loin des mains évidentes.
  // pool (optionnel) : seules mains possibles dans le spot (défense vs 3bet : mains ouvertes) ; les
  // cases hors pool ne sont ni retenues ni comparées.
  function borderHands(freqs, pool = null) {
    const withFold = (h) => {
      const f = freqs(h);
      return Object.assign({ fold: Math.max(0, 1 - Object.values(f).reduce((a, b) => a + b, 0)) }, f);
    };
    const main = (h) => {
      const f = withFold(h);
      return Object.keys(f).reduce((a, b) => (f[b] > f[a] ? b : a));
    };
    const mixed = (h) => Object.values(withFold(h)).some((v) => v > 0.001 && v < 0.999);
    const out = [];
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const h = handAt(r, c);
        if (pool && !pool.has(h)) continue;
        const m = main(h);
        const edge = [-1, 0, 1].flatMap((di) => [-1, 0, 1].map((dj) => [r + di, c + dj]))
          .some(([i, j]) => i >= 0 && i < 13 && j >= 0 && j < 13 &&
            (!pool || pool.has(handAt(i, j))) && main(handAt(i, j)) !== m);
        if (edge || mixed(h)) out.push(h);
      }
    }
    return out;
  }

  // Situations d'un type de question restreintes au profil choisi dans le sous-menu (null = tous
  // les profils), à la position du héros verrouillée en cliquant sur son siège (state.drillHero,
  // null = toutes) et au vilain verrouillé en cliquant sur le sien (state.drillVillain, même format
  // que la question : position, ou « ouvreur+caller » pour le squeeze ; null = tous).
  // profileIds : profils acceptés (null = tous), voir drillProfileIds.
  // mode : mode du menu (le courant par défaut), dont MODE_FILTERS peut restreindre les situations.
  function drillSituationsFor(kind, profileIds, hero = state.drillHero, villain = state.drillVillain, mode = state.drill) {
    const keep = MODE_FILTERS[mode];
    return drillSituations(kind).filter((s) =>
      (!profileIds || profileIds.some((id) => s.byProfile[id])) && (!hero || s.hero === hero) &&
      (!villain || s.villain === villain) && (!keep || keep(kind, s)));
  }

  // Modes qui ne gardent qu'une partie des situations de leurs types de question.
  // Bataille de blindes : la SB et la BB seules dans le coup (open de la SB, Def BB vs SB,
  // Def vs 3b SB vs BB, iso BB vs SB).
  const BLINDS = ['SB', 'BB'];
  const MODE_FILTERS = {
    bvb: (kind, s) => (kind === 'open' ? s.hero === 'SB'
      : [s.hero].concat(s.villain ? s.villain.split('+') : []).every((p) => BLINDS.includes(p))),
  };

  // Profils couverts par le choix du sous-menu (null = tous les profils).
  const drillProfileIds = (profile) => (profile ? [profile] : null);

  // Clic sur le siège du héros pendant le drill : verrouille / déverrouille sa position.
  // La question en cours ne change pas ; le verrou s'applique aux suivantes.
  function toggleDrillLock() {
    state.drillHero = state.drillHero ? null : state.hero;
    renderTable();
  }

  // Positions des vilains de la question en cours (ouvreur et caller pour le squeeze).
  const drillQuestionVillains = () => (drillQuestion && drillQuestion.villain ? drillQuestion.villain.split('+') : []);

  // Clic sur le siège d'un vilain de la question pendant le drill : verrouille / déverrouille le
  // vilain (les deux sièges ensemble pour le squeeze). Combinable avec le verrou du héros, ex.
  // BB vs BU ; le verrou s'applique aux questions suivantes (l'open n'a pas de vilain, il en sort).
  function toggleDrillVillainLock() {
    state.drillVillain = state.drillVillain ? null : drillQuestion.villain;
    renderTable();
  }

  // Clic sur le profil actif pendant le drill : verrouille / déverrouille le profil (sans effet si
  // le sous-menu du drill impose déjà un profil, alors affiché verrouillé).
  function toggleDrillProfileLock() {
    if (state.drillProfile) return;
    state.drillProfileLock = state.drillProfileLock ? null : drillQuestion.profile;
    renderProfiles();
  }

  // Types de question d'un mode du menu ('all', 'allreg', 'leaks' et 'bvb' = tous ; 'bvb' n'en garde
  // que les situations entre blindes, voir MODE_FILTERS).
  const drillKinds = (mode) => (['all', 'allreg', 'leaks', 'bvb'].includes(mode) ? Object.keys(DRILL_KINDS) : [mode]);

  // Profils acceptés pour un type de question : ids (sous-menu ou verrou) s'il y en a, sinon en
  // 'allreg' vs. reg seulement, sauf l'iso (tous profils).
  const kindProfileIds = (mode, kind, ids) => (ids || mode !== 'allreg' ? ids : kind === 'iso' ? null : ['gto']);

  // Profils proposés dans le sous-menu d'un mode : ceux qui ont au moins une range interrogeable.
  function drillProfiles(mode) {
    return PROFILES.filter((p) => drillKinds(mode).some((k) => drillSituationsFor(k, drillProfileIds(p.id), null, null, mode).length));
  }

  function newDrillQuestion() {
    let ids = drillProfileIds(state.drillProfile || state.drillProfileLock);
    const playable = () => drillKinds(state.drill).filter((k) => drillSituationsFor(k, kindProfileIds(state.drill, k, ids)).length);
    let kinds = playable();
    // Verrous devenus impossibles à satisfaire (ex. changement de format) : on les libère.
    if (!kinds.length) {
      state.drillHero = state.drillVillain = state.drillProfileLock = null;
      ids = drillProfileIds(state.drillProfile);
      kinds = playable();
    }
    if (state.drill === 'leaks' && newLeakQuestion(ids, kinds)) return;
    const kind = pick(kinds);
    const kindIds = kindProfileIds(state.drill, kind, ids);
    const { hero, villain, byProfile } = pick(drillSituationsFor(kind, kindIds));
    const profile = pick(PROFILES.map((p) => p.id).filter((id) => byProfile[id] && (!kindIds || kindIds.includes(id))));
    setQuestion(kind, hero, villain, byProfile, profile, null);
  }

  // Pose la question d'un spot ; hand = main imposée (Mes fuites) ou null pour la tirer (mains
  // border en priorité). Renvoie false si la main imposée ne peut pas arriver dans ce spot.
  function setQuestion(kind, hero, villain, byProfile, profile, forcedHand) {
    const strat = buildStrategy(byProfile[profile]);
    // Fréquences par réponse proposée (actions de la range regroupées, voir DRILL_KINDS).
    const { answers, groups } = drillAnswerSet(kind, byProfile[profile]);
    const freqsOf = (h) => {
      const out = {};
      Object.entries(groups).forEach(([answer, acts]) => { out[answer] = acts.reduce((t, a) => t + (strat[h][a] || 0), 0); });
      return out;
    };
    // Défense vs 3bet : seules les mains de la range d'open du héros arrivent dans ce spot.
    let pool = null;
    if (kind === 'vs3bet') {
      const openStrat = heroOpenStrategy(profile, hero);
      if (openStrat) pool = new Set(allHands().filter((h) => openStrat[h].fold < 0.999));
    }
    if (forcedHand && pool && !pool.has(forcedHand)) return false;
    let hand = forcedHand;
    if (!hand) {
      const candidates = pool ? [...pool] : allHands();
      const border = borderHands(freqsOf, pool);
      hand = pickWeightedHand(border.length && Math.random() < DRILL_BORDER_SHARE ? border : candidates);
    }
    // Réponse de référence = la plus fréquente (sert au journal des confusions) ; toute réponse
    // jouée à une fréquence > 0 compte comme juste (voir drillVerdict).
    const freqs = freqsOf(hand);
    const all = withFoldFreq(freqs);
    const correct = Object.keys(all).reduce((a, b) => (all[b] > all[a] ? b : a));
    state.hero = hero;
    state.profile = profile;
    state.villain = drillVillains(kind, villain);
    // Option RNG : un nombre de 1 à 100 décide de la réponse attendue sur une main mixte.
    const rng = drillRng ? 1 + Math.floor(Math.random() * 100) : null;
    drillQuestion = {
      kind, villain, hero, profile, hand, correct, answers, groups, freqs: all, spot: byProfile[profile], mix: strat[hand],
      shownAt: Date.now(), rng, rngAnswer: rng != null ? rngAnswer(all, rng) : null, leak: !!forcedHand,
    };
    drillAnswered = false;
    renderDrillButtons();
    return true;
  }

  /* ---------- Option RNG des mains mixtes ---------- */

  // Réponses rangées de la plus agressive à la moins agressive (relances dans l'ordre des boutons,
  // donc 3b liné avant 3b pola, puis call, puis fold) ; le RNG tombe dans un de leurs segments :
  // ex. 50 % raise / 50 % fold -> 1 à 50 = raise, 51 à 100 = fold.
  const aggression = (a) => (a === 'fold' ? 0 : a === 'call' ? 1 : 2);
  function rngAnswer(freqs, rng) {
    const keys = Object.keys(freqs).filter((a) => freqs[a] > MIX_EPS).sort((a, b) => aggression(b) - aggression(a));
    let acc = 0;
    for (const a of keys) {
      acc += freqs[a] * 100;
      if (rng <= acc + 1e-6) return a;
    }
    return keys[keys.length - 1];
  }

  const DRILL_RNG_KEY = 'rpok.drillRng';
  let drillRng = false;
  try { drillRng = localStorage.getItem(DRILL_RNG_KEY) === '1'; } catch (e) { /* stockage indisponible */ }

  /* ---------- Mes fuites : répétition espacée des mains ratées ---------- */

  // Une main ratée (type|héros|vilain|profil|main) reste une fuite tant qu'elle n'a pas été jouée
  // juste LEAK_MASTERED fois d'affilée ; après n bonnes réponses, elle redevient « due »
  // LEAK_INTERVALS[n] jours après la dernière. Dans la série, une erreur la remet en file
  // quelques questions plus loin. Le reste des questions vient des spots au plus faible score.
  const LEAK_MASTERED = 3;
  const LEAK_INTERVALS = [0, 1, 3];
  const LEAK_SHARE = 0.7; // part des questions prises dans les fuites dues (s'il y en a)
  const LEAK_REQUEUE = [3, 5]; // une erreur revient entre 3 et 5 questions plus tard
  let leakCache = [], weakCache = [], leakQueue = [], leakAsked = new Set();

  // Fuites du journal (archive v1 sans date comprise : ses erreurs comptent comme récentes).
  function leakItems() {
    const items = new Map();
    const get = (key) => {
      if (!items.has(key)) items.set(key, { key, n: 0, ko: 0, streak: 0, last: 0, leak: false });
      return items.get(key);
    };
    Object.entries(loadArchive()).forEach(([k, e]) => {
      const real = (e.w || 0) - (e.mix || 0);
      if (real <= 0) return;
      const [k0, hero, villain, profile, hand] = k.split('|');
      const it = get([k0 === 'threebet' && hero === 'BB' ? 'bbdef' : k0, hero, villain, profile, hand].join('|'));
      it.n += e.n || 0;
      it.ko += real;
      it.leak = true;
    });
    loadEvents().forEach((arr) => {
      const e = decodeEvent(arr);
      const it = get(eventKey(e));
      it.n++;
      it.last = e.t;
      if (eventOk(e)) it.streak++;
      else { it.ko++; it.streak = 0; it.leak = true; }
    });
    const now = Date.now() / 1000;
    return [...items.values()].filter((it) => it.leak && it.streak < LEAK_MASTERED && DRILL_KINDS[it.key.split('|')[0]]).map((it) => {
      const [kind, hero, villain, profile, hand] = it.key.split('|');
      return Object.assign(it, { kind, hero, villain: villain || null, profile, hand, due: it.last + LEAK_INTERVALS[it.streak] * 86400 <= now });
    });
  }

  // Spots (type|héros|vilain|profil) du journal v2 avec au moins une erreur, du plus faible au
  // moins faible (score lissé vers le score global, voir stats.js).
  function weakSpots() {
    const spots = new Map();
    let ok = 0, n = 0;
    loadEvents().forEach((arr) => {
      const e = decodeEvent(arr);
      const k = [e.kind, e.hero, e.villain || '', e.profile].join('|');
      const s = spots.get(k) || { k, kind: e.kind, hero: e.hero, villain: e.villain || null, profile: e.profile, n: 0, ok: 0 };
      spots.set(k, s);
      s.n++;
      n++;
      if (eventOk(e)) { s.ok++; ok++; }
    });
    const global = n ? ok / n : 0.9;
    return [...spots.values()].filter((s) => s.ok < s.n && DRILL_KINDS[s.kind])
      .map((s) => Object.assign(s, { score: (s.ok + 8 * global) / (s.n + 8) }))
      .sort((a, b) => a.score - b.score);
  }

  function weightedPick(list, weight) {
    const total = list.reduce((t, x) => t + weight(x), 0);
    let r = Math.random() * total;
    for (const x of list) { r -= weight(x); if (r <= 0) return x; }
    return list[list.length - 1];
  }

  // Fuites dues jouables avec le format, le profil et les verrous en cours (menu : compteur).
  function playableLeaks(ids, kinds, list = leakItems()) {
    return list.filter((it) => kinds.includes(it.kind) && (!ids || ids.includes(it.profile)) && leakSituation(it, ids));
  }

  const leakSituation = (it, ids) => drillSituationsFor(it.kind, ids).find((s) =>
    s.hero === it.hero && (s.villain || null) === it.villain && s.byProfile[it.profile]);

  // Question du mode Mes fuites ; false = rien à reprendre (question normale à la place).
  function newLeakQuestion(ids, kinds) {
    const ask = (it) => {
      const s = leakSituation(it, ids);
      return !!s && setQuestion(it.kind, s.hero, s.villain, s.byProfile, it.profile, it.hand);
    };
    // 1. Erreur de la série dont le tour est revenu.
    const qi = leakQueue.findIndex((x) => x.at <= drillStats.total);
    if (qi >= 0 && ask(leakQueue.splice(qi, 1)[0].item)) return true;
    // 2. Fuite due, pas encore posée dans la série (les plus ratées plus souvent).
    if (Math.random() < LEAK_SHARE) {
      const due = playableLeaks(ids, kinds, leakCache).filter((it) => it.due && !leakAsked.has(it.key));
      while (due.length) {
        const it = weightedPick(due, (x) => 1 + Math.min(4, x.ko));
        leakAsked.add(it.key);
        if (ask(it)) return true;
        due.splice(due.indexOf(it), 1);
      }
    }
    // 3. Un des 8 spots les plus faibles, main tirée comme d'habitude (mains border).
    const weak = weakCache.filter((s) => kinds.includes(s.kind) && (!ids || ids.includes(s.profile)) && leakSituation(s, ids)).slice(0, 8);
    if (!weak.length) return false;
    const w = weightedPick(weak, (s) => 1.05 - s.score);
    const s = leakSituation(w, ids);
    return setQuestion(w.kind, s.hero, s.villain, s.byProfile, w.profile, null);
  }

  // Erreur pendant Mes fuites : la main revient quelques questions plus loin.
  function requeueLeak(q) {
    const key = [q.kind, q.hero, q.villain || '', q.profile, q.hand].join('|');
    if (leakQueue.some((x) => x.item.key === key)) return;
    const [lo, hi] = LEAK_REQUEUE;
    leakQueue.push({
      at: drillStats.total + lo + Math.floor(Math.random() * (hi - lo + 1)),
      item: { key, kind: q.kind, hero: q.hero, villain: q.villain || null, profile: q.profile, hand: q.hand },
    });
  }

  /* ---------- EV GTO Wizard (js/ev.js) et temps de réponse ---------- */

  // EV GTO Wizard d'une main (bb, par rapport au fold : 0 = main foldée ou indifférente), ou null
  // si le spot n'a pas d'EV (squeeze, iso, profils hors solveur compris : même EV pour tous).
  // Seul le coût d'un fold à tort est donc connu exactement : l'EV de la main.
  function handEv(kind, hero, villain, hand) {
    const E = window.EV || {};
    const byHand = kind === 'open' ? (E.open || {})[hero]
      : kind === 'threebet' || kind === 'bbdef' ? ((E.threebet || {})[hero] || {})[villain]
      : kind === 'vs3bet' ? ((E.vs3bet || {})[hero] || {})[villain] : null;
    return byHand ? byHand[hand] || 0 : null;
  }
  // Coût d'une réponse : EV de la main pour un fold jugé faux, null si inconnu ou pas d'erreur.
  const foldCost = (kind, hero, villain, hand, given, ok) =>
    (!ok && given === 'fold' && !(kind === 'iso' && hero === 'BB') ? handEv(kind, hero, villain, hand) : null);
  const bb = (x) => x.toFixed(2).replace('.', ',') + ' bb';
  const secs = (x) => x.toFixed(1).replace('.', ',') + ' s';
  // Temps de réponse retenus pour les moyennes (au-delà d'une minute : main laissée en plan).
  const MAX_DT = 60;
  const median = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
  };

  // Ajoute la fréquence du fold (le reste) aux fréquences des réponses proposées.
  function withFoldFreq(freqs) {
    const sum = Object.values(freqs).reduce((a, b) => a + b, 0);
    return Object.assign({ fold: Math.max(0, 1 - sum) }, freqs);
  }

  function renderDrillButtons() {
    $('#drill-next').hidden = true;
    document.body.classList.remove('drill-answered', 'show-range');
    renderRangeToggle();
    $('#drill-feedback').textContent = '';
    $('#drill-feedback').className = 'drill-feedback';
    $('#drill-meta').textContent = '';
    // Profil de la table en clair au-dessus des réponses (affiché sur petit écran, où le menu des profils est masqué).
    const prof = profileOf(drillQuestion.profile);
    $('#drill-profile').textContent = prof.label;
    $('#drill-profile').style.setProperty('--pc', prof.color);
    clearDrillFx();
    $('#drill-actions').innerHTML = drillQuestion.answers.map((a) =>
      '<button class="drill-btn" type="button" data-answer="' + a + '" data-key="' + answerKey(a, drillQuestion) + '" style="--c:' + answerColor(a) + '">' +
      (a === 'fold' ? ANSWER_ICONS.fold : a === 'call' ? ANSWER_ICONS.call : ANSWER_ICONS.raise) +
      '<span class="lbl">' + answerLabel(a, drillQuestion).toUpperCase() + '</span>' +
      (answerSizing(a, drillQuestion) ? '<span class="sz">' + answerSizing(a, drillQuestion) + '</span>' : '') +
      '<span class="pct"></span><span class="key">' + answerKey(a, drillQuestion) + '</span></button>').join('');
  }

  // Barre de décision (cartes sombres façon Mobius) : couleur de l'action (fold en gris), icône,
  // raccourci clavier (voir bindKeys : R = première relance, donc le 3b liné s'il y a deux variantes).
  const answerColor = (a) => (a === 'fold' ? '#8b95a3' : window.ACTIONS[a].color);
  // Raccourci : F, C, L, P ; iso découpé : la taille (4, 7) ; autres relances : R.
  function answerKey(a, q) {
    const isoSize = isoSplitSize(a, q);
    if (isoSize != null && isoSize < 10) return String(Math.round(isoSize));
    return { fold: 'F', call: 'C', '3blin': 'L', '3bpol': 'P' }[a] || 'R';
  }
  const svg = (paths) => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">' + paths + '</svg>';
  const ANSWER_ICONS = {
    fold: svg('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'),
    call: svg('<path d="M20 6 9 17l-5-5"/>'),
    raise: svg('<path d="m6 15 6-6 6 6"/><path d="m6 20 6-6 6 6"/>'),
  };

  const SUITS = [{ s: '♠', color: 'black' }, { s: '♥', color: 'red' }, { s: '♦', color: 'blue' }, { s: '♣', color: 'green' }];

  function randomSuits(n) {
    const idx = [0, 1, 2, 3];
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    return idx.slice(0, n).map((i) => SUITS[i]);
  }

  // Cartes à afficher pour une main donnée (couleurs tirées au hasard à chaque question).
  function drillCards(hand) {
    const r1 = hand[0], r2 = hand[1];
    if (r1 === r2) {
      const [a, b] = randomSuits(2);
      return [{ r: r1, suit: a }, { r: r2, suit: b }];
    }
    if (hand[2] === 's') {
      const [a] = randomSuits(1);
      return [{ r: r1, suit: a }, { r: r2, suit: a }];
    }
    const [a, b] = randomSuits(2);
    return [{ r: r1, suit: a }, { r: r2, suit: b }];
  }

  function renderDrillCards() {
    if (!drillQuestion) return;
    const rngEl = $('#drill-rng');
    rngEl.hidden = drillQuestion.rng == null;
    if (drillQuestion.rng != null) rngEl.textContent = drillQuestion.rng;
    const deal = dealtQuestion !== drillQuestion;
    dealtQuestion = drillQuestion;
    drillCards(drillQuestion.hand).forEach((c, i) => {
      const el = $('#drill-card-' + (i + 1));
      // Valeur et symbole côte à côte, dans la couleur de la carte (classes red / blue / green).
      el.innerHTML = '<b>' + c.r + '</b><i>' + c.suit.s + '</i>';
      ['red', 'blue', 'green'].forEach((k) => el.classList.toggle(k, c.suit.color === k));
      // Nouvelle main : les cartes sortent de la plaque du héros, de bas en haut (voir CSS), un
      // peu après le début du glissement des sièges.
      if (deal) {
        el.classList.remove('deal');
        void el.offsetWidth; // relance l'animation
        el.classList.add('deal');
      }
    });
  }
  let dealtQuestion = null;

  function renderDrillScore() {
    // Numéro de la main en cours sur la série (ex. « 37/100 »), en haut à droite du panneau.
    // Sur petit écran, il est sur la ligne du profil, au-dessus des réponses (#drill-score-sm).
    const n = Math.min(drillStats.total + (drillAnswered ? 0 : 1), DRILL_LENGTH) + '/' + DRILL_LENGTH;
    $('#drill-score').textContent = n;
    $('#drill-score-sm').textContent = n;
  }

  // Verdict d'une réponse selon la fréquence de la main pour cette réponse : 100 % = juste (vert),
  // fréquence mixte (ex. combo à 50 %) = juste aussi mais en jaune, 0 % = erreur (rouge).
  const MIX_EPS = 0.001;
  // Option RNG : seule la réponse désignée par le RNG est juste (verte), même sur une main mixte.
  const drillVerdict = (q, action) => {
    if (q.rng != null) return action === q.rngAnswer ? 'ok' : 'ko';
    const f = q.freqs[action] || 0;
    return f >= 1 - MIX_EPS ? 'ok' : f > MIX_EPS ? 'mix' : 'ko';
  };

  function answerDrill(action) {
    if (!drillQuestion) return;
    const q = drillQuestion;
    const verdict = drillVerdict(q, action);
    const ok = verdict !== 'ko';
    recordDrillAnswer(q, action);
    if (!ok && state.drill === 'leaks') requeueLeak(q);
    drillStats.total++;
    if (ok) drillStats.correct++;
    const dt = (Date.now() - q.shownAt) / 1000;
    const ev = handEv(q.kind, q.hero, q.villain, q.hand);
    const cost = foldCost(q.kind, q.hero, q.villain, q.hand, action, ok);
    drillSession.push({ q, action, verdict, dt, cost });
    // Ligne discrète sous le verdict : temps de réponse, EV GTO de la main, coût d'un fold à tort.
    $('#drill-meta').textContent = secs(dt) +
      (ev != null ? ' · EV ' + (ev > 0 ? '= +' + bb(ev) : '≈ 0 bb') : '') +
      (cost ? ' · fold à tort : −' + bb(cost) : '');
    drillAnswered = true;
    answeredAt = Date.now();
    document.body.classList.add('drill-answered');
    // Range ouverte à la question précédente : elle se rouvre d'elle-même après la réponse.
    document.body.classList.toggle('show-range', rangeOpen);
    renderRangeToggle();

    // Réponses jouées par la stratégie, de la plus fréquente à la moins fréquente.
    const played = q.answers.filter((a) => (q.freqs[a] || 0) > MIX_EPS)
      .sort((a, b) => q.freqs[b] - q.freqs[a]);
    // Ex. « 50% fold | 50% raise 2,5 ».
    const mixText = played.map((a) => Math.round(q.freqs[a] * 100) + '% ' + answerText(a, q).toLowerCase()).join(' | ');
    const feedback = $('#drill-feedback');
    // Avec le RNG, sur une main mixte, seule la réponse du RNG est attendue.
    const rngMixed = q.rng != null && played.length > 1;
    const rngText = rngMixed ? 'RNG ' + q.rng + ' → ' + answerText(q.rngAnswer, q).toLowerCase() : '';
    feedback.textContent = rngMixed ? (verdict === 'ok' ? 'Correct ! ' : 'Perdu — ') + rngText + ' (' + mixText + ')'
      : verdict === 'ok' ? 'Correct !'
      : verdict === 'mix' ? 'Main mixte : ' + mixText
      : played.length > 1 ? 'Perdu — main mixte : ' + mixText
      : 'Perdu — la bonne réponse était ' + answerText(played[0], q).toLowerCase() + '.';
    feedback.className = 'drill-feedback ' + { ok: 'correct', mix: 'mixed', ko: 'wrong' }[verdict];
    const expected = q.rng != null ? [q.rngAnswer] : played;
    document.querySelectorAll('.drill-btn').forEach((b) => {
      const f = q.freqs[b.dataset.answer] || 0;
      // Répondu : le bouton reste cliquable, un second clic passe à la main suivante.
      b.classList.add('done');
      b.title = 'Main suivante';
      b.classList.toggle('given', b.dataset.answer === action);
      b.classList.toggle('expected', expected.includes(b.dataset.answer));
      b.style.setProperty('--f', (f * 100).toFixed(1) + '%');
      b.querySelector('.pct').textContent = Math.round(f * 100) + ' %';
    });
    animateHeroAnswer(action, q);
    $('.panel').classList.add('drill-' + verdict);
    renderGrid();
    renderDrillScore();
    // L'utilisateur passe lui-même à la question suivante (bouton Suivant, Entrée ou Espace) ;
    // après la dernière main de la série, le bouton ouvre les résultats.
    const next = $('#drill-next');
    next.textContent = drillStats.total >= DRILL_LENGTH ? 'Résultats' : 'Suivant';
    next.hidden = false;
    next.focus();
  }

  /* Animation de la réponse : jeton du héros vers la table (relance ou call, avec le montant),
     posé jusqu'à la question suivante ; rien sur un fold ou un check (les cartes restent). */

  function clearDrillFx() {
    tableEl.querySelectorAll('.fx-bet').forEach((el) => el.remove());
    $('.panel').classList.remove('drill-ok', 'drill-mix', 'drill-ko');
  }

  // Montant misé par la réponse : call = mise à suivre ; relance = taille de la variante que la
  // main joue le plus (ex. 3b polarisé 13 plutôt que linéaire 11), « AI » pour le 4bet all-in.
  function answerAmount(a, q) {
    if (a === 'call') return fmt(R.tableLevel);
    const acts = (q.groups[a] || []).filter((x) => q.spot.actions[x]);
    if (!acts.length) return fmt(q.spot.size);
    const best = acts.reduce((x, y) => ((q.mix[y] || 0) > (q.mix[x] || 0) ? y : x));
    if (best === 'jam') return 'AI';
    return fmt((q.spot.sizes && q.spot.sizes[best]) || q.spot.size);
  }

  function animateHeroAnswer(a, q) {
    clearDrillFx();
    const [x, y] = seatXY(q.hero);
    const place = (el, px, py) => { el.style.left = px + '%'; el.style.top = py + '%'; };
    // Fold (ou check de la BB) : rien ne bouge, les cartes du héros restent visibles.
    if (a === 'fold') return;
    const bet = document.createElement('div');
    bet.className = 'bet fx-bet hero-bet';
    bet.innerHTML = '<span class="chip"></span><span class="amt"></span>';
    bet.querySelector('.chip').style.background = window.ACTIONS[a].color;
    bet.querySelector('.amt').textContent = answerAmount(a, q);
    place(bet, x, y - 4);
    tableEl.appendChild(bet);
    bet.getBoundingClientRect();
    bet.classList.add('show');
    // Les jetons déjà engagés (blinde, open caché) sont remplacés par la mise de la réponse, posée
    // au même endroit (plus près du centre que les vilains : les cartes du héros sont devant).
    const own = tableEl.querySelector('.bet[data-pos="' + q.hero + '"]');
    if (own) own.classList.remove('show');
    bet.style.left = lerp(x, R.CENTER[0], R.HERO_BET_T) + '%';
    bet.style.top = R.heroBetTop(y);
  }

  function nextDrillQuestion() {
    if (!state.drill || !drillAnswered) return;
    if (drillStats.total >= DRILL_LENGTH) { finishDrill(); return; }
    newDrillQuestion();
    render();
  }

  /* ---------- Fin de série : score et erreurs ---------- */

  // Fin des DRILL_LENGTH mains : mémorise le résultat, arrête le drill et ouvre la fenêtre.
  function finishDrill() {
    lastDrillResult = { mode: state.drill, profile: state.drillProfile, answers: drillSession };
    $('#drill-menu .drill-last').hidden = false;
    setDrill(null);
    openResults();
  }

  function openResults() {
    if (!lastDrillResult) return;
    $('#drill-menu').hidden = true;
    closeDrillSubmenus();
    renderResults();
    $('#results-modal').hidden = false;
  }

  function closeResults() {
    $('#results-modal').hidden = true;
  }

  // Catégories de mains (fin de série et fenêtre Stats), celles de Range Lab (Mobius GTO) avec
  // leurs couleurs : broadway = deux cartes T ou plus.
  const RANKS = 'AKQJT98765432';
  const HAND_CLASSES = [
    { id: 'weako', label: 'Offsuit faibles', color: '#64748b' },
    { id: 'weaks', label: 'Suited faibles', color: '#818cf8' },
    { id: 'bwyo', label: 'Broadways offsuit', color: '#38bdf8' },
    { id: 'bwys', label: 'Broadways suited', color: '#fbbf24' },
    { id: 'pairs', label: 'Paires (JJ–22)', color: '#f97316' },
    { id: 'ak', label: 'AK', color: '#fb7185' },
    { id: 'premium', label: 'Premiums (QQ+)', color: '#ef4444' },
  ];
  function handClass(h) {
    if (h.length === 2) return RANKS.indexOf(h[0]) <= 2 ? 'premium' : 'pairs';
    if (h[0] === 'A' && h[1] === 'K') return 'ak';
    const suited = h[2] === 's';
    if (RANKS.indexOf(h[1]) <= 4) return suited ? 'bwys' : 'bwyo';
    return suited ? 'weaks' : 'weako';
  }

  // Couleur d'un score : vert à partir de 90 %, jaune à partir de 75 %, rouge en dessous.
  const scoreColor = (p) => (p >= 90 ? '#3fa96b' : p >= 75 ? '#e3b31b' : '#e0523f');
  const RING_C = 2 * Math.PI * 52; // circonférence de l'anneau (rayon 52 dans un viewBox de 120)

  function renderResults() {
    const { mode, profile, answers } = lastDrillResult;
    const n = answers.length;
    const count = (v) => answers.filter((a) => a.verdict === v).length;
    const ok = count('ok'), mix = count('mix'), ko = count('ko');
    const score = n ? Math.round(((ok + mix) / n) * 100) : 0;
    $('#results-title').textContent = 'Résultat · ' + DRILL_MODES.find((m) => m.id === mode).label +
      (profile ? ' · ' + profileOf(profile).label : '');

    // Anneau qui se remplit selon le score, pourcentage au centre.
    const ring = '<div class="res-ring" style="--ring:' + scoreColor(score) + '">' +
      '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="52"/>' +
      '<circle class="fill" cx="60" cy="60" r="52" stroke-dasharray="' + RING_C + '" stroke-dashoffset="' + RING_C + '"/></svg>' +
      '<div class="val"><b>' + score + '%</b><small>' + (ok + mix) + ' / ' + n + '</small></div></div>';
    const stat = (v, label, color) => '<span class="res-stat" style="--c:' + color + '"><b>' + v + '</b> ' + label + '</span>';
    const med = median(answers.map((a) => a.dt).filter((x) => x > 0 && x <= MAX_DT));
    const lost = answers.reduce((t, a) => t + (a.cost || 0), 0);
    const stats = '<div class="res-stats">' + stat(ok, ok > 1 ? 'justes' : 'juste', '#3fa96b') +
      (mix ? stat(mix, mix > 1 ? 'mixtes' : 'mixte', '#e3b31b') : '') +
      stat(ko, ko > 1 ? 'erreurs' : 'erreur', '#e0523f') + '</div>' +
      '<div class="res-stats res-meta">' + (med != null ? stat(secs(med), 'par main (médiane)', '#8a96a6') : '') +
      (lost > 0 ? stat('−' + bb(lost), 'en folds à tort (EV GTO)', '#e0523f') : '') + '</div>';

    // Score par thème en barres (seulement si la série mélange plusieurs types de question).
    const byKind = {};
    answers.forEach(({ q, verdict }) => {
      const k = byKind[q.kind] || (byKind[q.kind] = { n: 0, ok: 0 });
      k.n++;
      if (verdict !== 'ko') k.ok++;
    });
    const bars = (rows) => '<div class="res-kinds">' + rows.map(({ label, k }) => {
      const p = Math.round((k.ok / k.n) * 100);
      return '<span>' + label + '</span><span class="res-bar"><i style="width:' + p + '%;--c:' + scoreColor(p) + '"></i></span>' +
        '<span class="res-pct">' + p + '% <small>' + k.ok + '/' + k.n + '</small></span>';
    }).join('') + '</div>';
    const kinds = Object.keys(byKind).length > 1
      ? '<h3 class="res-h">Par thème</h3>' + bars(DRILL_MODES.filter((m) => byKind[m.id]).map((m) => ({ label: m.label, k: byKind[m.id] })))
      : '';

    // Score par catégorie de mains (catégories d'au moins 3 mains dans la série).
    const byClass = {};
    answers.forEach(({ q, verdict }) => {
      const k = byClass[handClass(q.hand)] || (byClass[handClass(q.hand)] = { n: 0, ok: 0 });
      k.n++;
      if (verdict !== 'ko') k.ok++;
    });
    const classRows = HAND_CLASSES.filter((c) => byClass[c.id] && byClass[c.id].n >= 3).map((c) => ({ label: c.label, k: byClass[c.id] }));
    const classes = classRows.length > 1 ? '<h3 class="res-h">Par catégorie de mains</h3>' + bars(classRows) : '';

    // Erreurs dans l'ordre de la série : main, spot, réponse donnée barrée → stratégie de la main.
    const errors = answers.map((a, i) => Object.assign({ i }, a)).filter((a) => a.verdict === 'ko')
      .map(({ i, q, action, cost }) => {
        const strat = q.answers.filter((x) => (q.freqs[x] || 0) > MIX_EPS)
          .sort((x, y) => q.freqs[y] - q.freqs[x])
          .map((x) => (q.freqs[x] < 1 - MIX_EPS ? Math.round(q.freqs[x] * 100) + '% ' : '') + answerLabel(x, q))
          .join(' | ');
        // Un tap sur la ligne déroule la range du spot juste en dessous (dessinée au premier tap).
        return '<li class="res-err" data-i="' + i + '"><div class="res-row"><span class="res-hand">' + q.hand + '</span>' +
          '<div><div class="res-spot">' + drillSpotLabel(q) + ' ' + profileBadge(q.profile) + '</div>' +
          '<div class="res-what"><span class="given">' + answerLabel(action, q) + '</span> → ' + strat +
          (q.rng != null && q.answers.filter((x) => (q.freqs[x] || 0) > MIX_EPS).length > 1
            ? ' · RNG ' + q.rng + ' → ' + answerLabel(q.rngAnswer, q) : '') +
          (cost ? ' · <b class="res-cost">−' + bb(cost) + '</b>' : '') + '</div></div>' +
          '<span class="res-num">#' + (i + 1) + '</span></div><div class="res-range" hidden></div></li>';
      }).join('');

    $('#results-body').innerHTML =
      '<div class="res-hero">' + ring + stats + '</div>' + kinds + classes +
      (errors
        ? '<h3 class="res-h">Erreurs</h3><ul class="res-errs">' + errors + '</ul>'
        : '<p class="res-perfect">Aucune erreur, bravo !</p>');

    // Remplissage animé de l'anneau une fois la fenêtre affichée.
    const fill = $('#results-body .res-ring .fill');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      fill.style.strokeDashoffset = RING_C * (1 - score / 100);
    }));
  }

  // Range complète du spot d'une question (grille 13×13 + légende), main de la question entourée.
  // Mêmes couleurs que la grille principale, fold au 3bet en gris clair pour la défense vs 3bet.
  function miniRangeHtml(q) {
    const strat = buildStrategy(q.spot);
    const order = Object.keys(q.spot.actions).concat('fold');
    let openW = null;
    if (q.kind === 'vs3bet') {
      const open = heroOpenStrategy(q.profile, q.hero);
      if (open) { openW = {}; Object.entries(open).forEach(([h, s]) => { openW[h] = 1 - s.fold; }); }
    }
    let cells = '';
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const h = handAt(r, c);
        const s = strat[h];
        const cls = (s.fold >= 0.999 ? ' out' : '') + (h === q.hand ? ' hit' : '');
        cells += '<span class="res-cell' + cls + '" style="background:' + background(s, openW ? openW[h] : null, order) + '">' + h + '</span>';
      }
    }
    // Légende : actions présentes dans la range (le fold toujours).
    const legend = order.filter((a) => a === 'fold' || allHands().some((h) => strat[h][a] > 0)).map((a) => {
      const color = a === 'fold' && openW ? window.ACTIONS.fold3bet.color : window.ACTIONS[a].color;
      return '<span><i style="background:' + color + '"></i>' + window.ACTIONS[a].label + '</span>';
    }).join('');
    return '<div class="res-grid">' + cells + '</div><div class="res-legend">' + legend + '</div>';
  }

  function bindResults() {
    $('#results-close').addEventListener('click', closeResults);
    $('#results-modal').addEventListener('click', (e) => { if (e.target.id === 'results-modal') closeResults(); });
    // Tap sur une erreur : déroule / replie la range de son spot sous la ligne (la fenêtre reste ouverte).
    $('#results-body').addEventListener('click', (e) => {
      const row = e.target.closest('.res-row');
      if (!row) return;
      const li = row.parentElement;
      const box = li.querySelector('.res-range');
      if (!box.innerHTML) box.innerHTML = miniRangeHtml(lastDrillResult.answers[li.dataset.i].q);
      box.hidden = !box.hidden;
      li.classList.toggle('open', !box.hidden);
    });
    $('#results-again').addEventListener('click', () => {
      closeResults();
      setDrill(lastDrillResult.mode, lastDrillResult.profile);
    });
  }

  // Bouton Drill : ouvre le menu des modes, ou arrête le drill en cours.
  function toggleDrill(e) {
    e.stopPropagation();
    hideMenu();
    if (state.drill) { setDrill(null); return; }
    $('#drill-menu').hidden = !$('#drill-menu').hidden;
    closeDrillSubmenus();
    if (!$('#drill-menu').hidden) updateLeaksCount();
  }

  // Nombre de fuites à reprendre maintenant (format en cours), affiché sur l'entrée Mes fuites.
  function updateLeaksCount() {
    const n = playableLeaks(null, Object.keys(DRILL_KINDS)).filter((it) => it.due).length;
    $('#drill-menu .drill-leaks-n').textContent = n ? n : '';
  }

  function renderRngToggle() {
    const b = $('#drill-menu .drill-rng-toggle');
    b.textContent = 'RNG mixtes : ' + (drillRng ? 'oui' : 'non');
    b.classList.toggle('on', drillRng);
  }

  function setDrill(mode, profile = null) {
    state.drill = mode;
    state.drillProfile = mode ? profile : null;
    state.drillHero = null;
    state.drillVillain = null;
    state.drillProfileLock = null;
    $('#drill-menu').hidden = true;
    closeDrillSubmenus();
    clearDrillFx();
    const btn = $('#drill-toggle');
    btn.classList.toggle('active', !!mode);
    btn.textContent = mode
      ? 'Drill · ' + DRILL_MODES.find((m) => m.id === mode).label + (profile ? ' · ' + profileOf(profile).label : '')
      : 'Drill';
    $('#drill-feedback').textContent = '';
    $('#drill-feedback').className = 'drill-feedback';
    if (mode) {
      drillStats = { correct: 0, total: 0 };
      drillSession = [];
      drillSessionId = Date.now().toString(36);
      leakQueue = [];
      leakAsked = new Set();
      leakCache = mode === 'leaks' ? leakItems() : [];
      weakCache = mode === 'leaks' ? weakSpots() : [];
      newDrillQuestion();
    } else {
      drillQuestion = null;
    }
    render();
  }

  function closeDrillSubmenus() {
    document.querySelectorAll('.drill-item.open').forEach((el) => el.classList.remove('open'));
  }

  // Menu Drill : chaque mode ouvre (survol ou clic) un sous-menu « Tous profils » + les profils
  // qui ont une range pour ce mode ; choisir une entrée lance le drill.
  function buildDrillMenu() {
    const menu = $('#drill-menu');
    const button = (text, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    DRILL_MODES.forEach(({ id, label, direct }) => {
      const item = document.createElement('div');
      item.className = 'drill-item';
      if (direct) {
        const head = button(label, () => setDrill(id));
        head.className = 'drill-mode direct';
        item.appendChild(head);
        menu.appendChild(item);
        return;
      }
      const head = button(label, () => {
        const wasOpen = item.classList.contains('open');
        closeDrillSubmenus();
        item.classList.toggle('open', !wasOpen);
      });
      head.className = 'drill-mode';
      if (id === 'leaks') {
        head.title = 'Mains ratées en répétition espacée, puis spots les plus faibles';
        head.insertAdjacentHTML('beforeend', ' <span class="drill-leaks-n"></span>');
      }
      const sub = document.createElement('div');
      sub.className = 'drill-sub';
      sub.appendChild(button('Tous profils', () => setDrill(id)));
      drillProfiles(id).forEach((p) => {
        const b = button(p.label, () => setDrill(id, p.id));
        b.style.setProperty('--pc', p.color);
        b.classList.add('drill-profile');
        sub.appendChild(b);
      });
      item.append(head, sub);
      menu.appendChild(item);
    });
    const rng = button('', () => {
      drillRng = !drillRng;
      try { localStorage.setItem(DRILL_RNG_KEY, drillRng ? '1' : '0'); } catch (e) { /* stockage indisponible */ }
      renderRngToggle();
    });
    rng.className = 'drill-errors drill-rng-toggle';
    rng.title = 'Un nombre de 1 à 100 accompagne chaque main : sur une main mixte, seule la réponse qu\'il désigne est juste ' +
      '(segments de la réponse la plus agressive à la moins agressive, ex. 50 % raise / 50 % fold : 1–50 raise, 51–100 fold)';
    menu.appendChild(rng);
    renderRngToggle();
    const last = button('Dernier résultat', openResults);
    last.className = 'drill-errors drill-last';
    last.hidden = true;
    menu.appendChild(last);
    const stats = button('Stats', () => {
      menu.hidden = true;
      closeDrillSubmenus();
      R.stats.open();
    });
    stats.className = 'drill-errors';
    menu.appendChild(stats);
    // Bilans de session (bilan.html), écrits par le débrief du skill pt4-session.
    const bilans = button('Bilans', () => { location.href = 'bilan.html'; });
    bilans.className = 'drill-errors';
    menu.appendChild(bilans);
  }

  /* ---------- Journal du drill (réponses et archive) ---------- */

  // Deux journaux dans localStorage (propres à ce navigateur, d'où l'export / import JSON) :
  //  - v2 (DRILL_EVENTS_KEY) : une ligne par réponse, en tableau compact (champs de EVENT_FIELDS) :
  //    t = horodatage (s), sid = identifiant de la série (début du drill, base 36), fmt = 6 | 9,
  //    mode = mode du menu ('all' ou un type), kind / hero / villain (null pour l'open, « ouvreur+caller »
  //    pour le squeeze) / profile / hand, given = réponse donnée, freqs = fréquences de la main par
  //    réponse proposée (seules celles > 0, fold compris, dans l'ordre des boutons), dt = temps de
  //    réponse (s). Base des statistiques.
  //  - v1 (DRILL_ARCHIVE_KEY) : ancien cumul sans date, par clé « type|héros|vilain|profil|main » ->
  //    { n: réponses, w: erreurs, mix: anciennes erreurs sur main mixte, m: { 'donnée>attendue': nombre } }.
  //    Plus écrit par le drill ; reçoit les réponses v2 les plus anciennes quand le journal déborde.
  // L'onglet Erreurs de la fenêtre Stats additionne les deux (archive avec la période Tout).
  const DRILL_EVENTS_KEY = 'rpok.drillLog.v2';
  const DRILL_ARCHIVE_KEY = 'rpok.drillLog.v1';
  const EVENT_FIELDS = ['t', 'sid', 'fmt', 'mode', 'kind', 'hero', 'villain', 'profile', 'hand', 'given', 'freqs', 'dt', 'rng'];
  // Au-delà (environ 4 Mo), les réponses les plus anciennes passent dans l'archive v1.
  const MAX_EVENTS = 40000;
  const ARCHIVE_CHUNK = 5000;

  const readJson = (key, empty) => {
    try { return JSON.parse(localStorage.getItem(key)) || empty; } catch (e) { return empty; }
  };
  const loadArchive = () => readJson(DRILL_ARCHIVE_KEY, {});
  const loadEvents = () => {
    const ev = readJson(DRILL_EVENTS_KEY, []);
    return Array.isArray(ev) ? ev : [];
  };
  const decodeEvent = (arr) => Object.fromEntries(EVENT_FIELDS.map((k, i) => [k, arr[i] === undefined ? null : arr[i]]));
  const eventKey = (e) => [e.kind, e.hero, e.villain || '', e.profile, e.hand].join('|');

  // Réponse de référence = la plus fréquente (à égalité, la première dans l'ordre des boutons).
  const refAnswer = (freqs) => Object.keys(freqs).reduce((a, b) => (freqs[b] > freqs[a] ? b : a));

  // Réponse juste : jouée à une fréquence > 0, ou, avec l'option RNG (champ rng), celle du RNG.
  const eventOk = (e) => (e.rng != null ? e.given === rngAnswer(e.freqs, e.rng) : (e.freqs[e.given] || 0) > MIX_EPS);
  const eventRef = (e) => (e.rng != null ? rngAnswer(e.freqs, e.rng) : refAnswer(e.freqs));

  // Ajoute une réponse v2 (décodée) au cumul façon v1 (erreur : voir eventOk).
  function addToCumul(log, e) {
    const c = log[eventKey(e)] || (log[eventKey(e)] = { n: 0, w: 0, mix: 0, m: {} });
    c.n++;
    if (!eventOk(e)) {
      c.w++;
      const k = e.given + '>' + eventRef(e);
      c.m[k] = (c.m[k] || 0) + 1;
    }
  }

  // Enregistre le journal ; s'il est trop gros (ou que le stockage est plein), les réponses les
  // plus anciennes sont versées dans l'archive v1 et on réessaie.
  function saveEvents(events) {
    for (;;) {
      if (events.length > MAX_EVENTS) events = archiveOldest(events, events.length - MAX_EVENTS + ARCHIVE_CHUNK);
      try {
        localStorage.setItem(DRILL_EVENTS_KEY, JSON.stringify(events));
        return;
      } catch (err) {
        if (!events.length) return; // stockage indisponible
        events = archiveOldest(events, Math.max(1, Math.ceil(events.length / 5)));
      }
    }
  }

  function archiveOldest(events, count) {
    const archive = loadArchive();
    events.slice(0, count).forEach((ev) => addToCumul(archive, decodeEvent(ev)));
    try { localStorage.setItem(DRILL_ARCHIVE_KEY, JSON.stringify(archive)); } catch (e) { /* tant pis */ }
    return events.slice(count);
  }

  function recordDrillAnswer(q, action) {
    const freqs = {};
    Object.entries(q.freqs).forEach(([a, f]) => { if (f > MIX_EPS) freqs[a] = Math.round(f * 1000) / 1000; });
    const e = {
      t: Math.round(Date.now() / 1000), sid: drillSessionId, fmt: state.format === '9max' ? 9 : 6, mode: state.drill,
      kind: q.kind, hero: q.hero, villain: q.villain || null, profile: q.profile, hand: q.hand, given: action, freqs,
      dt: Math.min(600, Math.round((Date.now() - q.shownAt) / 100) / 10), rng: q.rng,
    };
    const events = loadEvents();
    events.push(EVENT_FIELDS.map((k) => e[k]));
    saveEvents(events);
  }

  /* Export / import du journal (fichier JSON) : seul moyen de réunir l'historique de plusieurs
     navigateurs (PC, téléphone). L'import fusionne : réponses v2 déjà présentes ignorées, et pour
     l'archive v1, la plus fournie des deux entrées de chaque clé est gardée. */

  function exportDrillLog() {
    const data = { app: 'rpok', v: 2, exported: new Date().toISOString(), fields: EVENT_FIELDS, archive: loadArchive(), events: loadEvents() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rpok-drill-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importDrillLog(text, done) {
    let data;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!data || data.app !== 'rpok' || !Array.isArray(data.events)) {
      alert('Fichier non reconnu : choisis un export RPok (rpok-drill-….json).');
      return;
    }
    const valid = (ev) => Array.isArray(ev) && ev.length >= 11 && DRILL_KINDS[ev[4]] && typeof ev[8] === 'string' &&
      typeof ev[9] === 'string' && ev[10] && typeof ev[10] === 'object';
    const events = loadEvents();
    const seen = new Set(events.map((ev) => JSON.stringify(ev)));
    let added = 0, dup = 0;
    data.events.filter(valid).forEach((ev) => {
      const k = JSON.stringify(ev);
      if (seen.has(k)) { dup++; return; }
      seen.add(k);
      events.push(ev);
      added++;
    });
    events.sort((a, b) => a[0] - b[0]);
    let archived = 0;
    if (data.archive && typeof data.archive === 'object') {
      const archive = loadArchive();
      Object.entries(data.archive).forEach(([k, e]) => {
        if (e && e.n > 0 && (!archive[k] || e.n > archive[k].n)) { archive[k] = e; archived++; }
      });
      try { localStorage.setItem(DRILL_ARCHIVE_KEY, JSON.stringify(archive)); } catch (e) { /* stockage plein */ }
    }
    saveEvents(events);
    alert(added + ' réponse' + (added > 1 ? 's' : '') + ' importée' + (added > 1 ? 's' : '') +
      (dup ? ', ' + dup + ' déjà présente' + (dup > 1 ? 's' : '') : '') +
      (archived ? ' ; ' + archived + ' entrée' + (archived > 1 ? 's' : '') + ' de l\'ancien journal' : '') + '.');
    if (done) done();
  }

  // Efface les deux journaux (après confirmation) ; renvoie true si c'est fait.
  function resetDrillLog() {
    if (!confirm('Effacer tout l\'historique du drill (erreurs et statistiques) ? Pense à l\'exporter avant.')) return false;
    try {
      localStorage.removeItem(DRILL_EVENTS_KEY);
      localStorage.removeItem(DRILL_ARCHIVE_KEY);
    } catch (e) { /* stockage indisponible */ }
    return true;
  }

  const DRILL_SPOT_NAMES = { threebet: '3bet', bbdef: 'Def BB', vs3bet: 'Def vs 3bet', squeeze: 'Squeeze', iso: 'Iso sur limp' };
  const drillSpotLabel = (e) => (e.kind === 'open' ? e.hero + ' – Open'
    : e.hero + ' vs ' + e.villain.replace('+', ' + ') + ' – ' + DRILL_SPOT_NAMES[e.kind]);
  const profileBadge = (id) =>
    '<span class="profile-badge" style="--pc:' + profileOf(id).color + '">' + profileOf(id).label + '</span>';

  // Affiche dans la table la range d'un spot du drill (hand = main à détailler, ou null).
  function showSpot(kind, hero, villain, profile, hand) {
    if (state.drill) setDrill(null);
    if (!R.POSITIONS.includes(hero)) setFormat('9max');
    state.hero = hero;
    state.villain = drillVillains(kind, villain);
    state.profile = profile;
    state.hovered = hand;
    hideMenu();
    render();
  }

  /* ---------- Clavier et boutons du drill ---------- */

  function bindKeys() {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { $('#drill-menu').hidden = true; closeResults(); }
      if (!state.drill) return;
      if ((e.key === 'Enter' || e.key === ' ') && drillAnswered && $('#stats-modal').hidden) {
        e.preventDefault();
        nextDrillQuestion();
      }
      // Raccourcis de réponse : la touche affichée sur le bouton (data-key : F = fold ou check de la BB
      // sur l'iso, C = call, L = 3b liné, P = 3b pola, 4 / 7 = iso découpé BB vs SB, R = relance) ; R
      // marche toujours et prend la première relance proposée (3b liné, iso 4).
      const key = e.key.toUpperCase();
      if (!drillAnswered && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && $('#stats-modal').hidden) {
        const btns = [...document.querySelectorAll('#drill-actions .drill-btn')];
        const btn = btns.find((b) => b.dataset.key === key)
          || (key === 'R' && btns.find((b) => b.dataset.answer !== 'fold' && b.dataset.answer !== 'call'));
        if (btn) { e.preventDefault(); answerDrill(btn.dataset.answer); }
      }
    });
  }

  function bindControls() {
    $('#drill-toggle').addEventListener('click', toggleDrill);
    $('#drill-actions').addEventListener('click', (e) => {
      const b = e.target.closest('.drill-btn');
      if (!b) return;
      // Après la réponse, un second clic sur n'importe quel bouton passe à la main suivante (sauf
      // double-clic involontaire juste après la réponse, pour laisser voir le verdict).
      if (!drillAnswered) answerDrill(b.dataset.answer);
      else if (Date.now() - answeredAt > 350) nextDrillQuestion();
    });
    $('#drill-next').addEventListener('click', nextDrillQuestion);
    // Petit écran : la grille est masquée pendant le drill ; ce bouton (visible après la réponse)
    // l'affiche à la place de la zone du drill, ou la masque. Chaque question repart sans la grille.
    // Déroulant de la range (après la réponse) : la grille s'affiche par-dessus la table (sur
    // petit écran, à la place de la zone du drill) ; l'état reste d'une question à l'autre.
    $('#drill-range').addEventListener('click', () => {
      rangeOpen = !rangeOpen;
      document.body.classList.toggle('show-range', rangeOpen);
      renderRangeToggle();
    });
    document.addEventListener('click', () => { $('#drill-menu').hidden = true; });
  }

  // Déroulant « Range » du drill : ouvert ou fermé (mémorisé pendant la session).
  let rangeOpen = false;
  function renderRangeToggle() {
    const b = $('#drill-range');
    const open = document.body.classList.contains('show-range');
    b.textContent = open ? 'Range ▴' : 'Range ▾';
    b.setAttribute('aria-expanded', String(open));
  }

  // Debug (console) : rpokSkip(99) joue n mains au hasard dans le drill en cours (sans les
  // enregistrer dans le journal des erreurs) pour arriver directement près de la fin de série.
  window.rpokSkip = (n = DRILL_LENGTH - 1) => {
    if (!state.drill) return 'Lance d\'abord un drill.';
    n = Math.min(n, DRILL_LENGTH - 1 - drillStats.total);
    for (let i = 0; i < n; i++) {
      if (i || drillAnswered) newDrillQuestion();
      const q = drillQuestion;
      const action = pick(q.answers);
      const verdict = drillVerdict(q, action);
      drillStats.total++;
      if (verdict !== 'ko') drillStats.correct++;
      drillSession.push({ q, action, verdict });
    }
    newDrillQuestion();
    render();
    return drillStats.total + ' mains jouées.';
  };

  /* ---------- Interface pour app.js ---------- */

  R.drill = {
    // Appelé par app.js une fois le format posé (le menu dépend des positions du format).
    init() {
      buildDrillMenu();
      bindResults();
      bindControls();
      bindKeys();
    },
    // Historique du drill pour les statistiques : réponses v2 décodées (voir EVENT_FIELDS) et
    // archive v1 (cumul sans date).
    log: { events: () => loadEvents().map(decodeEvent), archive: loadArchive },
    // Pour stats.js : modes et types de question, libellés, couleurs de score, range d'un spot.
    modes: DRILL_MODES, kinds: DRILL_KINDS, MIX_EPS, answerLabel, spotLabel: drillSpotLabel, profileBadge,
    scoreColor, RING_C, miniRangeHtml, showSpot, eventOk, eventRef,
    // Journal : export / import (fichier JSON) et remise à zéro, boutons de la fenêtre Stats.
    exportLog: exportDrillLog, importLog: importDrillLog, resetLog: resetDrillLog, HAND_CLASSES, handClass, handEv, MAX_DT, median,
    question: () => drillQuestion,
    answered: () => drillAnswered,
    questionVillains: drillQuestionVillains,
    toggleHeroLock: toggleDrillLock,
    toggleVillainLock: toggleDrillVillainLock,
    toggleProfileLock: toggleDrillProfileLock,
    // Partie du panneau propre au drill (cartes et compteur).
    renderPanel() {
      renderDrillCards();
      renderDrillScore();
    },
    // Changement de format : libère les verrous hors format et repart sur une question.
    onFormatChange() {
      const P = R.POSITIONS;
      if (state.drillHero && !P.includes(state.drillHero)) state.drillHero = null;
      if (state.drillVillain && !state.drillVillain.split('+').every((v) => P.includes(v))) state.drillVillain = null;
      if (state.drill) newDrillQuestion();
    },
  };
})();
