"""Inventaire des erreurs préflop du héros (base PT4) par position et par spot, main par main, par rapport
aux références : chart vs. reg (MC26+W25 vs. reg.rm) pour l'open, le 3bet, la défense BB et la défense vs 3bet ;
GTO Wizard NL50 pour la défense vs 4bet ; ranges du site (js/ranges.js) pour le squeeze (gto) et l'iso (profil 5-28).

Pour chaque spot : mains jouées alors que la référence folde (« joue en trop »), mains foldées alors qu'elle
joue (« folde en trop »), relance au lieu de call et inversement. Le coût en bb n'est mesuré que pour les
mains jouées que la référence ne joue jamais : EV réelle de ces mains moins le coût moyen d'un fold dans le spot.

Usage : python -I -X utf8 .claude/skills/pt4-ranges/scripts/erreurs.py [--stakes REGEX] [--since AAAA-MM-JJ] [--min N]
Sortie : analyse-pt4/AAAA-MM-JJ/erreurs.md (+ affichage).
"""
import argparse, datetime, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
import analyse as A

RANKS = A.RANKS
POSN = A.POS


# ---------- notation du site -> {main: fréquence}
def expand(tok):
    plus = tok.endswith('+'); tok = tok.rstrip('+')
    r = RANKS.index
    if '-' in tok:
        a, b = tok.split('-')
        if len(a) == 2: return [RANKS[i] * 2 for i in range(r(a[0]), r(b[0]) + 1)]
        return [a[0] + RANKS[i] + a[2] for i in range(r(a[1]), r(b[1]) + 1)]
    if len(tok) == 2 and tok[0] == tok[1]:
        return [RANKS[i] * 2 for i in range(0, r(tok[0]) + 1)] if plus else [tok]
    sufs = [tok[2]] if len(tok) == 3 else ['s', 'o']
    out = []
    for s in sufs:
        if plus: out += [tok[0] + RANKS[i] + s for i in range(r(tok[0]) + 1, r(tok[1]) + 1)]
        else: out.append(tok[0] + tok[1] + s)
    return out


def parse(notation):
    d = {}
    for part in notation.split(','):
        part = part.strip()
        if not part: continue
        tok, _, f = part.partition(':')
        for h in expand(tok): d[h] = float(f or 1)
    return d


def site_ranges():
    js = ("global.window={};require('./js/ranges.js');const R=window.RANGES;const o={squeeze:{},iso:{}};"
          "for(const h in R.squeeze)for(const op in R.squeeze[h])for(const c in R.squeeze[h][op]){const g=R.squeeze[h][op][c].gto;if(g&&!o.squeeze[h+'|'+op])o.squeeze[h+'|'+op]=g.actions}"
          "for(const h in R.iso){const l=Object.keys(R.iso[h])[0];const g=R.iso[h][l].limp528;if(g&&h!=='BB')o.iso[h]=g.actions}"
          "console.log(JSON.stringify(o))")
    return json.loads(subprocess.run(['node', '-e', js], cwd=A.ROOT, capture_output=True, text=True, encoding='utf-8', check=True).stdout)


def chart_from_site(actions, raise_keys, call_keys):
    out = {}
    for a, notation in actions.items():
        b = 'r' if a in raise_keys else 'c' if a in call_keys else None
        if not b: continue
        for h, f in parse(notation).items():
            x = out.setdefault(h, {'r': 0, 'c': 0}); rest = 1 - x['r'] - x['c']
            x[b] += min(f, rest)
    return out


# ---------- requêtes héros
def q(sel_where):
    return A.BASE + f"""select {sel_where[0]}, h.hole_cards hand, count(*) n,
        sum(({sel_where[1]})::int) r, sum(({sel_where[2]})::int) c,
        sum(case when {sel_where[1]} then amt_expected_won / amt_bb else 0 end) ev_r,
        sum(case when {sel_where[2]} then amt_expected_won / amt_bb else 0 end) ev_c,
        sum(case when not ({sel_where[1]}) and not ({sel_where[2]}) then amt_expected_won / amt_bb else 0 end) ev_f
        from s {A.HC} where who = 'hero' and amt_bb > 0 and {sel_where[3]} group by 1, 2, 3"""


SPOTS = {
    'open': ("position p, -1 v", 'flg_p_open', 'false', 'flg_p_open_opp'),
    'face_open': ("position p, val_p_raise_aggressor_pos v", 'flg_p_3bet', 'not flg_p_3bet and cnt_p_call > 0', A.FACE_OPEN),
    'face_3b': ("position p, val_p_raise_aggressor_pos v", "enum_p_3bet_action = 'R'", "enum_p_3bet_action = 'C'", A.FACE_3B),
    'face_4b': ("position p, val_p_raise_aggressor_pos v", "enum_p_4bet_action = 'R'", "enum_p_4bet_action = 'C'", 'flg_p_3bet and flg_p_4bet_def_opp'),
    'squeeze': ("position p, val_p_raise_aggressor_pos v", 'flg_p_squeeze', 'not flg_p_squeeze and cnt_p_call > 0',
                'flg_p_squeeze_opp and cnt_p_face_limpers = 0'),
    'iso': ("position p, -1 v", 'flg_p_first_raise', 'not flg_p_first_raise and cnt_p_call > 0',
            "cnt_p_face_limpers = 1 and not flg_p_face_raise and position <> 8"),
}
LABEL = {'open': 'Open', 'face_open': '3bet / défense face à un open', 'face_3b': 'Défense vs 3bet', 'face_4b': 'Défense vs 4bet',
         'squeeze': 'Squeeze', 'iso': 'Iso sur limp'}
ACT = {'face_open': ('3bet', 'call'), 'face_3b': ('4bet', 'call'), 'face_4b': ('5bet', 'call'), 'squeeze': ('squeeze', 'call'),
       'iso': ('iso', 'overlimp'), 'open': ('open', '')}


def references(site):
    ref = A.references('MC26+W25 vs. reg.rm'); H = ref['chart_hands']
    ch = A.load_rm('MC26+W25 vs. reg.rm'); gw = A.load_rm('NL50GTOWiz.rm')
    out = {}
    for k, v in H.items():
        parts = k.split('|')
        if parts[0] == 'open': out[('open', parts[1], None)] = v
        elif parts[0] == 'face_open':
            o, r = parts[1], parts[2]
            if r == 'BB':
                c = A.tab_of(ch, ['3Bet', 'BB', f'vs. {o}'])
                pol, lin = A.chart_bb(c, 'pola'), A.chart_bb(c, 'lin')
                out[('face_open', r, o)] = {h: {'r': max(pol.get(h, {}).get('r', 0), lin.get(h, {}).get('r', 0)),
                                               'c': max(pol.get(h, {}).get('c', 0), lin.get(h, {}).get('c', 0)), 'union': True}
                                           for h in set(pol) | set(lin)}
            else:
                three = A.chart_3b(A.tab_of(ch, ['3Bet', r, f'vs. {o}']))
                out[('face_open', r, o)] = {h: {'r': three.get(h, {}).get('r', 0), 'c': v.get(h, {}).get('c', 0), 'fishcall': True}
                                           for h in set(three) | set(v)}
        elif parts[0] == 'face_3b': out[('face_3b', parts[1], parts[2])] = v
    for hero in ['HJ', 'CO', 'BU', 'SB', 'BB']:
        for op in ['LJ', 'HJ', 'CO', 'BU', 'SB']:
            d = A.simple(A.tab_of(gw, ['Défense vs. 4b', hero, f'vs. {op}']))
            if d: out[('face_4b', hero, op)] = d
    for k, acts in site['squeeze'].items():
        h, op = k.split('|'); out[('squeeze', h, op)] = chart_from_site(acts, {'squeeze'}, {'call'})
    for h, acts in site['iso'].items():
        out[('iso', h, None)] = chart_from_site(acts, {'iso', 'large'}, {'call'})
    return out


def analyse_spot(rows, chart, fold_ev):
    """rows : lignes d'un spot (une par main). Retourne les erreurs agrégées et par main."""
    E = {'trop': [0, 0.0, 0, []], 'fold': [0, []], 'r_au_lieu_c': [0, []], 'c_au_lieu_r': [0, []]}
    for x in rows:
        h, n, r, c = x['hand'], x['n'], x['r'], x['c']
        ch = dict({'r': 0, 'c': 0}, **chart.get(h, {}))
        cp = min(1, ch['r'] + ch['c']) if not ch.get('fishcall') else ch['r']
        cap = min(1, ch['r'] + ch['c'])          # avec le call « fish », jouer jusqu'ici n'est pas une erreur
        played = r + c
        extra = max(0, played - cap * n)
        if extra >= 1:
            E['trop'][0] += extra; E['trop'][3].append((extra, h, n, played / n, cap))
            if cap == 0:                            # main jamais jouée par la référence : coût mesurable
                E['trop'][1] += x['ev_r'] + x['ev_c'] - played * fold_ev; E['trop'][2] += played
        missed = max(0, cp * n - played)
        if missed >= 1: E['fold'][0] += missed; E['fold'][1].append((missed, h, n, played / n, cp))
        if ch['r'] == 0 and ch['c'] > 0 and r >= 1: E['r_au_lieu_c'][0] += r; E['r_au_lieu_c'][1].append((r, h, n, r / n, 0))
        if ch['c'] == 0 and ch['r'] > 0 and c >= 1 and not ch.get('fishcall'): E['c_au_lieu_r'][0] += c; E['c_au_lieu_r'][1].append((c, h, n, c / n, 0))
    return E


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--stakes', default='.'); ap.add_argument('--since', default='1900-01-01'); ap.add_argument('--hero')
    ap.add_argument('--min', type=int, default=3, help="nombre minimal de mains en erreur pour lister une main")
    a = ap.parse_args()
    hero = a.hero or A.query("""select p.player_name from cash_hand_player_statistics s join player p on p.id_player = s.id_player
                                group by 1 order by count(*) desc limit 1""")[0]['player_name']
    var = {'hero': hero, 'since': a.since, 'stakes': a.stakes, 'parlim': '0'}
    refs = references(site_ranges())
    data = {k: A.query(q(v), **var) for k, v in SPOTS.items()}
    items = []   # (position, spot, villain, catégorie, nb mains, coût bb, mains)
    for spot, rows in data.items():
        groups = {}
        for x in rows:
            p, v = POSN.get(x['p']), (POSN.get(x['v']) if x['v'] != -1 else None)
            if not p or (x['v'] != -1 and not v): continue
            groups.setdefault((p, v), []).append(x)
        for (p, v), rs in groups.items():
            chart = refs.get((spot, p, v))
            if chart is None: continue
            nf = sum(x['n'] - x['r'] - x['c'] for x in rs)
            fold_ev = sum(x['ev_f'] for x in rs) / nf if nf else 0
            E = analyse_spot(rs, chart, fold_ev)
            tot = sum(x['n'] for x in rs)
            for cat, val in E.items():
                cnt = val[0]
                if cnt < 1: continue
                hands = sorted(val[-1], reverse=True)
                cost = (val[1], val[2]) if cat == 'trop' else None
                items.append((p, spot, v, cat, cnt, tot, cost, hands))
    act = lambda s: ACT[s]
    CAT = {'trop': lambda s: 'joue en trop' if s != 'open' else 'ouvre en trop', 'fold': lambda s: 'folde en trop',
           'r_au_lieu_c': lambda s: f'{act(s)[0]} au lieu de {act(s)[1]}', 'c_au_lieu_r': lambda s: f'{act(s)[1]} au lieu de {act(s)[0]}'}
    L = [f'# Inventaire des erreurs préflop — {datetime.date.today().isoformat()}', '',
         f"Héros : {hero} · tables 6-max pleines · limites « {a.stakes} » · depuis {a.since}", '',
         'Références : chart vs. reg (open, 3bet, défense BB, défense vs 3bet), GTO Wizard NL50 (défense vs 4bet), '
         'site gto (squeeze), site profil 5-28 (iso, hors BB). « Mains en erreur » = nombre de fois où ton action '
         's\'écarte de la référence ; coût = EV réelle des mains jouées que la référence ne joue jamais, moins le coût moyen d\'un fold dans le spot '
         '(estimation bruitée : un open se gagne ou se perd souvent de 10 bb).', '']
    for pos in ['LJ', 'HJ', 'CO', 'BU', 'SB', 'BB']:
        its = sorted([i for i in items if i[0] == pos], key=lambda i: -i[4])
        if not its: continue
        L += [f'## {pos}', '', '| Spot | Erreur | Mains en erreur (sur) | Coût mesuré | Mains principales |', '|---|---|---|---|---|']
        for p, spot, v, cat, cnt, tot, cost, hands in its[:12]:
            spotname = LABEL[spot] + (f' vs {v}' if v else '')
            c = '—' if not cost or not cost[1] else f'{cost[0]:+.0f} bb ({cost[0] / cost[1]:+.1f}/main, {cost[1]})'
            hs = ', '.join(f'{h} {100 * f:.0f}%→{100 * want:.0f}% ({n})' if cat in ('trop', 'fold') else f'{h} {round(k)}×'
                           for k, h, n, f, want in hands if k >= a.min)[:400]
            L.append(f'| {spotname} | {CAT[cat](spot)} | {cnt:.0f} ({tot}) | {c} | {hs or "dispersé"} |')
        L.append('')
    md = '\n'.join(L) + '\n'
    d = os.path.join(A.OUT_DIR, datetime.date.today().isoformat()); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'erreurs.md'), 'w', encoding='utf-8').write(md)
    print(md)


if __name__ == '__main__':
    main()
