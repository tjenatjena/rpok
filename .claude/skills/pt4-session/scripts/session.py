"""Contrôle préflop d'une journée de jeu (par défaut la veille) : chaque décision préflop du héros dans la base PT4
est comparée aux ranges de référence, main par main.

Références (les mêmes que pt4-ranges/scripts/erreurs.py) : chart vs. reg (rm/preflop/MC26+W25 vs. reg.rm) pour l'open,
le 3bet / la défense BB et la défense vs 3bet ; GTO Wizard NL50 pour la défense vs 4bet ; site (js/ranges.js) pour le
squeeze (gto) et l'iso (profil 5-28, ou 0-50 face à un limpeur fish ; hors BB). Verdict selon la fréquence de l'action jouée dans la référence :
100 % = juste, entre 0 et 100 % = mixte (juste), 0 % = erreur. Coût d'un fold à tort = EV GTO Wizard de la main
(js/ev.js : open, 3bet / défense BB, défense vs 3bet) ; le coût d'une main jouée à tort n'est pas connu.

Journée = de 6 h à 6 h (heure locale), pour garder une session de nuit entière. Les heures PT4 sont lues en UTC.
Sans main ce jour-là, la dernière journée jouée est contrôlée (et le rapport le dit).

Usage : python -I -X utf8 .claude/skills/pt4-session/scripts/session.py [--date AAAA-MM-JJ] [--tz Europe/Paris] [--hero PSEUDO]
Sortie : analyse-pt4/sessions/AAAA-MM-JJ.md (dossier non versionné) + affichage.
"""
import argparse, datetime, json, os, subprocess, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pt4-ranges', 'scripts'))
import analyse as A
import erreurs as E

POS = A.POS
CUTOFF = 6            # heure locale de changement de journée
SHORT = 60            # tapis effectif (bb) sous lequel les ranges 100 bb ne s'appliquent plus
OPENERS = {3, 2, 1, 0, 9}
LABEL = {'open': 'Open', 'face_open': 'Face à un open', 'face_3b': 'Défense vs 3bet', 'face_4b': 'Défense vs 4bet',
         'squeeze': 'Squeeze', 'iso': 'Iso sur limp'}
DRILL = {'open': 'Open', 'face_open': '3b / Def BB', 'face_3b': 'Def vs 3b', 'face_4b': '—', 'squeeze': 'Squeeze', 'iso': 'Iso'}
ACTNAME = {'open': ('open', 'limp'), 'face_open': ('3bet', 'call'), 'face_3b': ('4bet', 'call'), 'face_4b': ('5bet', 'call'),
           'squeeze': ('squeeze', 'call'), 'iso': ('iso', 'overlimp')}
PROF = {'reg': 'reg', 'fish': 'fish', 'nit': 'nit', 'passif': 'passif', 'inconnu': 'inconnu', None: '—'}

# profils des vilains (même définition que pt4-ranges) puis mains de la journée
SQL_PROF = A.BASE.split('s as (')[0]
SQL = SQL_PROF + """s as (select st.*, l.amt_bb, l.limit_name, hs.hand_no, ct.table_name,
             case when st.id_player in (select id_player from hero) then 'hero' else coalesce(pr.prof, 'inconnu') end as who
      from cash_hand_player_statistics st
      join cash_limit l on l.id_limit = st.id_limit
      join cash_hand_summary hs on hs.id_hand = st.id_hand
      left join cash_table ct on ct.id_table = hs.id_table
      left join prof pr on pr.id_player = st.id_player
      where st.cnt_players between 5 and 6 and l.amt_bb > 0
        and (hs.date_played at time zone 'UTC') at time zone :'tz' >= :'t0'::timestamp
        and (hs.date_played at time zone 'UTC') at time zone :'tz' < :'t1'::timestamp)
select s.id_hand, s.hand_no, to_char((s.date_played at time zone 'UTC') at time zone :'tz', 'HH24:MI') heure, s.limit_name, s.table_name,
       s.cnt_players, s.position, s.val_p_raise_aggressor_pos agg, h.hole_cards hand, s.amt_p_effective_stack / s.amt_bb stack,
       s.flg_p_open_opp, s.flg_p_open, s.flg_p_limp, s.flg_p_3bet_opp, s.flg_p_squeeze_opp, s.flg_p_3bet, s.flg_p_squeeze,
       s.cnt_p_call, s.cnt_p_face_limpers, s.flg_p_face_raise, s.flg_p_first_raise, s.flg_p_3bet_def_opp, s.enum_p_3bet_action,
       s.flg_p_4bet_def_opp, s.enum_p_4bet_action, s.amt_won / s.amt_bb won, s.amt_expected_won / s.amt_bb ev,
       (select o.who from s o where o.id_hand = s.id_hand and o.position = s.val_p_raise_aggressor_pos and o.who <> 'hero' limit 1) agg_prof,
       (select o.who from s o where o.id_hand = s.id_hand and o.flg_p_limp and o.who <> 'hero' limit 1) limp_prof,
       (select string_agg(o.who, ',') from s o where o.id_hand = s.id_hand and o.position in (8, 9) and o.who <> 'hero') blinds_prof
from s join lookup_hole_cards h on h.id_holecard = s.id_holecard and h.id_gametype = 1
where s.who = 'hero' order by s.date_played"""


def t(v): return v in (True, 't', 'true', 1)


def ev_table():
    js = "global.window={};require('./js/ev.js');console.log(JSON.stringify(window.EV))"
    return json.loads(subprocess.run(['node', '-e', js], cwd=A.ROOT, capture_output=True, text=True, encoding='utf-8', check=True).stdout)


def iso_fish():
    """Iso du site, profil 0-50 (limpeur très passif), par héros hors BB : référence face à un limpeur fish."""
    js = ("global.window={};require('./js/ranges.js');const R=window.RANGES;const o={};"
          "for(const h in R.iso){if(h==='BB')continue;const l=Object.keys(R.iso[h])[0];const g=R.iso[h][l].limp050;if(g)o[h]=g.actions}"
          "console.log(JSON.stringify(o))")
    raw = json.loads(subprocess.run(['node', '-e', js], cwd=A.ROOT, capture_output=True, text=True, encoding='utf-8', check=True).stdout)
    return {h: E.chart_from_site(acts, {'iso', 'large'}, {'call'}) for h, acts in raw.items()}


def decisions(x):
    """Décisions préflop du héros dans une main : (spot, vilain ou None, action 'r' / 'c' / 'f' / 'limp')."""
    out, agg = [], x['agg']
    if t(x['flg_p_open_opp']):
        out.append(('open', None, 'r' if t(x['flg_p_open']) else 'limp' if t(x['flg_p_limp']) else 'f'))
    if t(x['flg_p_3bet_opp']) and not t(x['flg_p_squeeze_opp']) and x['cnt_p_face_limpers'] == 0 and agg in OPENERS and not t(x['flg_p_first_raise']):
        out.append(('face_open', POS.get(agg), 'r' if t(x['flg_p_3bet']) else 'c' if x['cnt_p_call'] > 0 else 'f'))
    if t(x['flg_p_squeeze_opp']) and x['cnt_p_face_limpers'] == 0:
        out.append(('squeeze', POS.get(agg), 'r' if t(x['flg_p_squeeze']) else 'c' if x['cnt_p_call'] > 0 else 'f'))
    if x['cnt_p_face_limpers'] == 1 and not t(x['flg_p_face_raise']) and x['position'] != 8:
        out.append(('iso', None, 'r' if t(x['flg_p_first_raise']) else 'c' if x['cnt_p_call'] > 0 else 'f'))
    if t(x['flg_p_first_raise']) and t(x['flg_p_3bet_def_opp']) and x['cnt_p_face_limpers'] == 0:
        a = x['enum_p_3bet_action']
        out.append(('face_3b', POS.get(agg), {'R': 'r', 'C': 'c'}.get(a, 'f')))
    if t(x['flg_p_3bet']) and t(x['flg_p_4bet_def_opp']):
        a = x['enum_p_4bet_action']
        out.append(('face_4b', POS.get(agg), {'R': 'r', 'C': 'c'}.get(a, 'f')))
    return out


def verdict(ref, act, fish_blinds):
    """Fréquence de l'action jouée dans la référence et note éventuelle."""
    r, c = ref.get('r', 0), ref.get('c', 0)
    note = ''
    if ref.get('fishcall'):
        if act == 'c':
            if fish_blinds: return c, 'call autorisé : fish en blinde'
            return 0.0, 'call seulement avec un fish en blinde'
        if act == 'f': return max(0.0, 1 - r - (c if fish_blinds else 0)), note
    if act == 'r': return r, note
    if act == 'c': return c, note
    if act == 'limp': return 0.0, 'le chart ne limpe jamais'
    return max(0.0, 1 - min(1.0, r + c)), note


def fmt_ref(ref, spot):
    r, c = ref.get('r', 0), ref.get('c', 0)
    a, b = ACTNAME[spot]
    parts = [f'{a} {100 * r:.0f}%'] + ([f'{b} {100 * c:.0f}%'] if c and spot != 'open' else []) + [f'fold {100 * max(0, 1 - min(1, r + c)):.0f}%']
    return ' / '.join(parts)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--date', help='journée contrôlée (AAAA-MM-JJ, de 6 h à 6 h) ; défaut : la veille')
    ap.add_argument('--tz', default='Europe/Paris'); ap.add_argument('--hero')
    a = ap.parse_args()
    hero = a.hero or A.query("""select p.player_name from cash_hand_player_statistics s join player p on p.id_player = s.id_player
                                group by 1 order by count(*) desc limit 1""")[0]['player_name']
    now = datetime.datetime.now()
    today = (now - datetime.timedelta(hours=CUTOFF)).date()
    day = datetime.date.fromisoformat(a.date) if a.date else today - datetime.timedelta(days=1)
    fallback = ''
    def window(d):
        t0 = datetime.datetime.combine(d, datetime.time(CUTOFF)); return t0, t0 + datetime.timedelta(days=1)
    t0, t1 = window(day)
    var = dict(hero=hero, tz=a.tz, t0=t0.isoformat(' '), t1=t1.isoformat(' '))
    rows = A.query(SQL, **var)
    if not rows and not a.date:
        last = A.query(f"""select max((((hs.date_played at time zone 'UTC') at time zone :'tz') - interval '{CUTOFF} hours')::date) d
            from cash_hand_summary hs join cash_hand_player_statistics st on st.id_hand = hs.id_hand
            where st.id_player = (select id_player from player where player_name = :'hero')""", hero=hero, tz=a.tz)[0]['d']
        if last:
            fallback = f'Aucune main le {day.isoformat()} : contrôle de la dernière journée jouée.'
            day = datetime.date.fromisoformat(str(last)); t0, t1 = window(day)
            var.update(t0=t0.isoformat(' '), t1=t1.isoformat(' ')); rows = A.query(SQL, **var)
    refs = E.references(E.site_ranges())
    ISO_FISH = iso_fish()
    EV = ev_table()
    L = [f'# Contrôle préflop — journée du {day.isoformat()}', '']
    if fallback: L += [f'> {fallback}', '']
    if not rows:
        L.append('Aucune main trouvée.'); print('\n'.join(L)); return
    hands, tables = len(rows), len({r['table_name'] for r in rows})
    won, evw = sum(r['won'] for r in rows), sum(r['ev'] for r in rows)
    stakes = {}
    for r in rows: stakes[r['limit_name']] = stakes.get(r['limit_name'], 0) + 1
    L += [f"De {rows[0]['heure']} à {rows[-1]['heure']} (heure de {a.tz}, journée de {CUTOFF} h à {CUTOFF} h) · {hands} mains sur {tables} tables · "
          + ', '.join(f'{k} : {v}' for k, v in sorted(stakes.items())),
          f'Résultat : {won:+.1f} bb ({100 * won / hands:+.1f} bb/100), EV all-in {evw:+.1f} bb ({100 * evw / hands:+.1f} bb/100).', '']
    stats, errors, mixed, skipped = {}, [], 0, {'tapis court': 0, 'spot non couvert': 0}
    for x in rows:
        pos = POS.get(x['position'])
        if not pos: continue
        fish_blinds = 'fish' in (x['blinds_prof'] or '')
        for spot, vil, act in decisions(x):
            ref = refs.get((spot, pos, vil))
            iso_note = ''
            if spot == 'iso' and x['limp_prof'] == 'fish' and pos in ISO_FISH:
                ref, iso_note = ISO_FISH[pos], 'référence iso = profil 0-50 (limpeur fish)'
            if ref is None or (spot != 'open' and spot != 'iso' and not vil): skipped['spot non couvert'] += 1; continue
            if x['stack'] is not None and x['stack'] < SHORT: skipped['tapis court'] += 1; continue
            hr = dict({'r': 0, 'c': 0}, **ref.get(x['hand'], {}))
            if ref and next(iter(ref.values()), {}).get('fishcall'): hr['fishcall'] = True
            if ref and next(iter(ref.values()), {}).get('union'): hr['union'] = True
            f, note = verdict(hr, act, fish_blinds)
            st = stats.setdefault(spot, [0, 0, 0]); st[0] += 1
            if f >= 0.995: continue
            if f > 0: st[1] += 1; mixed += 1; continue
            st[2] += 1
            cost = None
            if act == 'f':
                tab = EV['open'].get(pos, {}) if spot == 'open' else EV['threebet'].get(pos, {}).get(vil, {}) if spot == 'face_open' else \
                      EV['vs3bet'].get(pos, {}).get(vil, {}) if spot == 'face_3b' else {}
                cost = tab.get(x['hand'])
            vprof = x['limp_prof'] if spot == 'iso' else x['agg_prof'] if spot != 'open' else None
            if spot == 'iso': note = (note + ' ; ' if note else '') + (iso_note or 'référence iso = profil 5-28')
            if spot == 'face_open' and pos == 'BB' and hr.get('union'): note = (note + ' ; ' if note else '') + 'BB : stratégies pola et linéaire réunies'
            errors.append(dict(x=x, spot=spot, pos=pos, vil=vil, act=act, ref=hr, cost=cost, vprof=vprof, note=note))
    tot = sum(v[0] for v in stats.values()); nerr = sum(v[2] for v in stats.values())
    L += ['## Bilan', '', '| Spot | Décisions | Mixtes | Erreurs | Drill |', '|---|---|---|---|---|']
    for spot in LABEL:
        if spot in stats:
            n, m, e = stats[spot]; L.append(f'| {LABEL[spot]} | {n} | {m} | {e} | {DRILL[spot]} |')
    L += [f'| **Total** | {tot} | {mixed} | **{nerr}** ({100 * nerr / tot:.1f} %) | |' if tot else '| Total | 0 | | | |', '']
    ign = ', '.join(f'{v} {k}' for k, v in skipped.items() if v)
    if ign: L += [f'Décisions ignorées : {ign} (tapis effectif < {SHORT} bb, ou spot sans référence : multiway, limp-raise, 5-max sans équivalent…).', '']
    costs = [e['cost'] for e in errors if e['cost']]
    if costs: L += [f'EV GTO perdue en folds à tort : {sum(costs):.2f} bb (le coût des mains jouées à tort n\'est pas chiffré).', '']
    if errors:
        L += ['## Erreurs', '', '| Heure | Main n° | Limite | Spot | Main | Joué | Référence | Vilain | Coût fold (EV GTO) | Résultat | Note |',
              '|---|---|---|---|---|---|---|---|---|---|---|']
        order = list(LABEL)
        for e in sorted(errors, key=lambda e: (order.index(e['spot']), e['pos'], -(e['cost'] or 0))):
            x = e['x']; a_, b_ = ACTNAME[e['spot']]
            played = {'r': a_, 'c': b_, 'f': 'fold', 'limp': 'limp'}[e['act']]
            spotn = f"{e['pos']} {LABEL[e['spot']].lower()}" + (f" vs {e['vil']}" if e['vil'] else '')
            if x['cnt_players'] == 5: spotn += ' (5 joueurs)'
            cost = '—' if e['cost'] is None else f"{e['cost']:+.2f} bb"
            L.append(f"| {x['heure']} | {x['hand_no']} | {x['limit_name']} | {spotn} | {x['hand']} | {played} | {fmt_ref(e['ref'], e['spot'])} | "
                     f"{PROF.get(e['vprof'], e['vprof'])} | {cost} | {x['won']:+.1f} bb | {e['note']} |")
        L.append('')
        rep = {}
        for e in errors: k = (e['pos'], e['spot'], e['vil']); rep[k] = rep.get(k, 0) + 1
        top = sorted(rep.items(), key=lambda kv: -kv[1])[:3]
        L += ['## À travailler', ''] + [f"- {p} {LABEL[s].lower()}{' vs ' + v if v else ''} : {n} erreur(s) → drill « {DRILL[s]} » en verrouillant le héros {p}" + (f' et le vilain {v}' if v else '') for (p, s, v), n in top] + ['']
    else:
        L += ['Aucune erreur préflop : toutes les décisions contrôlées suivent la référence (ou une fréquence mixte).', '']
    L += ['Références : chart vs. reg (open, 3bet, défense BB, défense vs 3bet), GTO Wizard NL50 (défense vs 4bet), site gto (squeeze), '
          'site profil 5-28 (iso, hors BB ; profil 0-50 face à un limpeur fish). 3bet IP / SB : call seulement avec un fish en blinde. Un écart volontaire contre un fish ou un nit '
          'n\'est pas forcément une erreur : regarder la colonne Vilain.']
    md = '\n'.join(L) + '\n'
    d = os.path.join(A.OUT_DIR, 'sessions'); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, f'{day.isoformat()}.md'), 'w', encoding='utf-8').write(md)
    print(md)


if __name__ == '__main__':
    main()
