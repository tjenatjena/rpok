"""Qualité de jeu d'une session : résultats, stats de la session comparées à une cible de reg 6-max gagnant et aux
90 jours précédents du héros, discipline (erreurs en fin de session, après un gros pot perdu), puis une note sur 10.

La note juge les décisions plus que le résultat (sur quelques centaines de mains, la variance domine) :
  décisions préflop 35 % · stats préflop 15 % · postflop 20 % · discipline 15 % · résultat EV 15 %.
Les cibles (TARGETS) sont des repères HUD classiques de reg 6-max gagnant NL10-NL50 : à ajuster au besoin.
Une stat n'est notée qu'avec assez d'occasions (MIN_OPP), et l'écart à la cible est diminué de son erreur type.
"""
import math

WEIGHTS = {'pre': 35, 'prestats': 15, 'post': 20, 'disc': 15, 'ev': 15}
MIN_OPP = 15          # occasions minimales pour noter une stat
BIG_LOSS = 40         # pot perdu (bb) qui ouvre une fenêtre « après un gros pot perdu »
AFTER = 20            # mains de cette fenêtre
SD_BB100 = 90         # écart type d'un winrate en bb/100 sur 100 mains (6-max NL, ordre de grandeur)

# clé : (libellé, famille, numérateur, dénominateur, cible basse, cible haute) — en %
TARGETS = [
    ('vpip', 'VPIP', 'pre', 'vpip', 'n', 22, 28),
    ('pfr', 'PFR', 'pre', 'pfr', 'n', 18, 24),
    ('tb', '3bet', 'pre', 'tb', 'tb_opp', 7, 12),
    ('f3', 'Fold au 3bet', 'pre', 'f3', 'f3_opp', 55, 65),            # GTO Wizard NL50 : 62-64 % (journal pt4-ranges)
    ('st', 'Vol (CO, BU, SB)', 'pre', 'st', 'st_opp', 38, 52),
    ('bbf', 'Fold BB face à un vol', 'pre', 'bbf', 'bbf_opp', 35, 50),
    ('cb', 'Cbet flop', 'post', 'cb', 'cb_opp', 50, 70),
    ('fcb', 'Fold à la cbet flop', 'post', 'fcb', 'fcb_opp', 35, 50),
    ('wtsd', 'WTSD', 'post', 'sd', 'saw', 25, 31),
    ('wsd', 'W$SD', 'post', 'wsd', 'sd', 49, 57),
    ('wwsf', 'WWSF', 'post', 'wwsf', 'saw', 44, 52),
    ('afq', 'Agression postflop (AFq)', 'post', 'agg', 'acts', 40, 55),
]

SQL = """with hero as (select id_player from player where player_name = :'hero'),
h as (select st.*, l.amt_bb,
             case when (hs.date_played at time zone 'UTC') at time zone :'tz' >= :'t0'::timestamp then 'jour' else 'base' end grp
      from cash_hand_player_statistics st
      join cash_limit l on l.id_limit = st.id_limit
      join cash_hand_summary hs on hs.id_hand = st.id_hand
      where st.id_player in (select id_player from hero) and st.cnt_players between 5 and 6 and l.amt_bb > 0
        and (hs.date_played at time zone 'UTC') at time zone :'tz' >= :'t0'::timestamp - interval '90 days'
        and (hs.date_played at time zone 'UTC') at time zone :'tz' < :'t1'::timestamp)
select grp, count(*) n, sum(amt_won / amt_bb) won, sum(amt_expected_won / amt_bb) ev,
  sum(flg_vpip::int) vpip, sum((cnt_p_raise > 0)::int) pfr,
  sum(flg_p_3bet_opp::int) tb_opp, sum(flg_p_3bet::int) tb,
  sum((flg_p_first_raise and flg_p_3bet_def_opp)::int) f3_opp,
  sum((flg_p_first_raise and flg_p_3bet_def_opp and enum_p_3bet_action = 'F')::int) f3,
  sum(flg_steal_opp::int) st_opp, sum(flg_steal_att::int) st,
  sum((flg_blind_def_opp and position = 8)::int) bbf_opp, sum((flg_blind_def_opp and position = 8 and flg_bb_steal_fold)::int) bbf,
  sum(flg_f_cbet_opp::int) cb_opp, sum(flg_f_cbet::int) cb,
  sum(flg_f_cbet_def_opp::int) fcb_opp, sum((flg_f_cbet_def_opp and enum_f_cbet_action = 'F')::int) fcb,
  sum(flg_f_saw::int) saw, sum(flg_showdown::int) sd, sum((flg_showdown and flg_won_hand)::int) wsd,
  sum((flg_f_saw and flg_won_hand)::int) wwsf,
  sum(flg_f_bet::int + cnt_f_raise + flg_t_bet::int + cnt_t_raise + flg_r_bet::int + cnt_r_raise) agg,
  sum(flg_f_bet::int + cnt_f_raise + flg_t_bet::int + cnt_t_raise + flg_r_bet::int + cnt_r_raise
      + cnt_f_call + cnt_t_call + cnt_r_call + flg_f_fold::int + flg_t_fold::int + flg_r_fold::int) acts
from h group by grp"""


def clamp(v, lo=0.0, hi=10.0): return max(lo, min(hi, v))
def fr(v, d=1): return f'{v:.{d}f}'.replace('.', ',')
def sgn(v, d=1): return ('+' if v >= 0 else '−') + fr(abs(v), d)


def stat_score(p, n, lo, hi):
    """Note d'une stat (0-10) : 10 dans la cible ; en dehors, l'écart moins une demi-erreur type (petit échantillon),
    rapporté à la largeur de la cible (une largeur de cible au-delà = 0)."""
    dist = lo - p if p < lo else p - hi if p > hi else 0
    se = 100 * math.sqrt(max(p / 100 * (1 - p / 100), 0.01) / n)
    return clamp(10 - 10 * max(0.0, dist - se / 2) / (hi - lo))


def section(A, var, rows, checks, nerr, tot, sessions, day):
    """Section « Note de la session » : renvoie {lines, big, note, parts, stats, won, ev} (None sans main).
    sessions = bilans des journées déjà enregistrées (bilan.py), pour l'évolution des notes."""
    agg = {r['grp']: r for r in A.query(SQL, **var)}
    S, B = agg.get('jour'), agg.get('base')
    if not S: return None
    n = S['n']
    pct = lambda g, num, den: (100 * g[num] / g[den], g[den]) if g and g[den] else (None, 0)
    # --- stats et leurs notes
    stat_rows, fam, gaps, stats = [], {'pre': [], 'post': []}, {'pre': [], 'post': []}, {}
    for key, label, family, num, den, lo, hi in TARGETS:
        p, k = pct(S, num, den)
        pb, _ = pct(B, num, den)
        stats[key] = [None if p is None else round(p, 1), k, None if pb is None else round(pb, 1)]
        sc = stat_score(p, k, lo, hi) if p is not None and k >= MIN_OPP else None
        if sc is not None:
            fam[family].append(sc)
            if sc < 9.95: gaps[family].append(f"{label} {'trop bas' if p < lo else 'trop haut'} ({fr(p, 0)} %)")
        verdict = '—' if p is None else 'peu de mains' if sc is None else 'dans la cible' if lo <= p <= hi else \
                  ('trop bas' if p < lo else 'trop haut') + ('' if sc >= 9.95 else f' ({fr(sc)}/10)')
        stat_rows.append(f"| {label} | {'—' if p is None else fr(p) + ' %'} ({k}) | {'—' if pb is None else fr(pb) + ' %'} | "
                         f"{lo}–{hi} % | {verdict} |")
    # --- discipline : erreurs 1re / 2e moitié, après un gros pot perdu
    half = len(rows) / 2
    def rate(sel):
        c = [e for i, e in checks if sel(i)]
        return (100 * sum(c) / len(c), len(c)) if c else (None, 0)
    r1, n1 = rate(lambda i: i < half)
    r2, n2 = rate(lambda i: i >= half)
    hot = set()
    for i, x in enumerate(rows):
        if x['won'] <= -BIG_LOSS: hot.update(range(i + 1, i + 1 + AFTER))
    rh, nh = rate(lambda i: i in hot)
    ro, no = rate(lambda i: i not in hot)
    disc, notes_d = 10.0, []
    if r1 is not None and r2 is not None and n1 >= 20 and n2 >= 20:
        drift = r2 - r1
        if drift > 2: disc -= min(5, 1.5 * (drift - 2) / 2)
        notes_d.append(f'erreurs {fr(r1)} % sur la 1re moitié, {fr(r2)} % sur la 2e')
    if rh is not None and ro is not None and nh >= 10:
        tilt = rh - ro
        if tilt > 3: disc -= min(5, 1.5 * (tilt - 3) / 3)
        notes_d.append(f'{fr(rh)} % après un pot perdu de {BIG_LOSS} bb ou plus ({nh} décisions), {fr(ro)} % sinon')
    elif not hot:
        notes_d.append(f'aucun pot perdu de {BIG_LOSS} bb ou plus')
    disc = clamp(disc)
    # --- notes par critère
    err = 100 * nerr / tot if tot else 0
    pre = clamp(10 - 0.8 * (err - 2))
    ev100 = 100 * S['ev'] / n
    se100 = SD_BB100 / math.sqrt(n / 100)
    evs = clamp(5 + 2 * ev100 / se100)
    parts = {'pre': pre, 'prestats': sum(fam['pre']) / len(fam['pre']) if fam['pre'] else None,
             'post': sum(fam['post']) / len(fam['post']) if fam['post'] else None, 'disc': disc, 'ev': evs}
    wsum = sum(WEIGHTS[k] for k, v in parts.items() if v is not None)
    note = sum(WEIGHTS[k] * v for k, v in parts.items() if v is not None) / wsum
    note = round(note * 2) / 2
    # --- historique des notes (bilans enregistrés + cette journée)
    parts_r = {k: (None if v is None else round(v, 1)) for k, v in parts.items()}
    hist = {d: {'note': s['auto']['note'], 'mains': s['auto']['mains'], **s['auto']['notes']}
            for d, s in sessions.items() if s.get('auto')}
    hist[day] = {'note': note, 'mains': n, **parts_r}
    hist = dict(sorted(hist.items()))
    # --- rendu
    def cell(k): return '—' if parts[k] is None else fr(parts[k])
    fams = lambda f: (', '.join(gaps[f]) if gaps[f] else 'tout dans la cible (ou écart dans la marge d\'échantillon)') + \
                     f" · {len(fam[f])} stat(s) notée(s)"
    L = [f'## Note de la session : {fr(note)} / 10', '',
         '| Critère | Poids | Note | Détail |', '|---|---|---|---|',
         f"| Décisions préflop | {WEIGHTS['pre']} % | {cell('pre')} | {fr(err)} % d'erreurs ({nerr} / {tot}) |",
         f"| Stats préflop | {WEIGHTS['prestats']} % | {cell('prestats')} | {fams('pre')} |",
         f"| Postflop | {WEIGHTS['post']} % | {cell('post')} | {fams('post')} |",
         f"| Discipline | {WEIGHTS['disc']} % | {cell('disc')} | {' ; '.join(notes_d) or '—'} |",
         f"| Résultat EV | {WEIGHTS['ev']} % | {cell('ev')} | EV all-in {sgn(ev100)} bb/100 sur {n} mains (± {fr(se100, 0)} : surtout de la variance) |",
         '', 'La note juge les décisions plus que le résultat. Une stat n\'est notée qu\'à partir de '
         f'{MIN_OPP} occasions ; l\'écart à la cible est diminué d\'une demi-erreur type (petit échantillon). '
         'Cibles : repères de reg 6-max gagnant NL10-NL50 (fold au 3bet : GTO Wizard).', '',
         '### Stats', '', '| Stat | Session (occasions) | Tes 90 jours | Cible | Verdict |', '|---|---|---|---|---|'] + stat_rows
    # résultats : chance, positions, gros pots perdus
    luck = S['won'] - S['ev']
    L += ['', '### Résultats', '',
          f"Gagné {sgn(S['won'])} bb ({sgn(100 * S['won'] / n)} bb/100), EV all-in {sgn(S['ev'])} bb : "
          f"{'chance' if luck >= 0 else 'malchance'} de {fr(abs(luck))} bb aux all-in."
          + (f" Tes 90 jours : {sgn(100 * B['won'] / B['n'])} bb/100, EV {sgn(100 * B['ev'] / B['n'])} bb/100 sur {B['n']} mains." if B else ''), '',
          '| Position | Mains | Gagné (bb) | EV all-in (bb) |', '|---|---|---|---|']
    POSN = {3: 'LJ', 2: 'HJ', 1: 'CO', 0: 'BU', 9: 'SB', 8: 'BB'}
    by = {}
    for x in rows:
        p = POSN.get(x['position'], 'autre'); b = by.setdefault(p, [0, 0.0, 0.0]); b[0] += 1; b[1] += x['won']; b[2] += x['ev']
    for p in ['LJ', 'HJ', 'CO', 'BU', 'SB', 'BB', 'autre']:
        if p in by: L.append(f'| {p} | {by[p][0]} | {sgn(by[p][1])} | {sgn(by[p][2])} |')
    big = sorted((x for x in rows if x['won'] <= -BIG_LOSS), key=lambda x: x['won'])[:5]
    if big:
        L += ['', f'Gros pots perdus ({BIG_LOSS} bb ou plus), à revoir en priorité postflop (détail en fin de rapport) :', '']
        L += [f"- {x['heure']} · [{x['hand_no']}](#m{x['hand_no']}) · {POSN.get(x['position'], '?')} · {x['hand']} : "
              f"{sgn(x['won'])} bb (EV {sgn(x['ev'])} bb)" for x in big]
    last = list(hist.items())[-8:]
    if len(last) > 1:
        L += ['', '### Évolution des notes', '', '| Journée | Mains | Note | Préflop | Stats préflop | Postflop | Discipline | EV |',
              '|---|---|---|---|---|---|---|---|']
        f = lambda v: '—' if v is None else fr(v)
        L += [f"| {d} | {h['mains']} | **{f(h['note'])}** | {f(h['pre'])} | {f(h['prestats'])} | {f(h['post'])} | {f(h['disc'])} | {f(h['ev'])} |"
              for d, h in last]
    return {'lines': L + [''], 'big': big, 'note': note, 'parts': parts_r, 'stats': stats,
            'won': round(S['won'], 1), 'ev': round(S['ev'], 1), 'n': n,
            'base': {'mains': B['n'], 'bb100': round(100 * B['won'] / B['n'], 1), 'ev100': round(100 * B['ev'] / B['n'], 1)} if B else None}
