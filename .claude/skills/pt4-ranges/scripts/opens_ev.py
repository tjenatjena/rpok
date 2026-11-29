"""Fichier Range Manager des opens réels du héros (base PT4), par position, coloré selon l'EV gagnée
ou perdue par open (bb, ajustée all-in) ; l'EV est dans le label de chaque case.

Deux dossiers : « Main par main » (EV de chaque main) et « Par famille » (chaque main prend l'EV de sa
famille : paires basses, Axs roue, connecteurs suited…, bien plus d'opens par case donc moins de bruit ;
la description liste chaque famille avec sa marge d'erreur à 95 %).

Usage : python -I -X utf8 .claude/skills/pt4-ranges/scripts/opens_ev.py [--stakes REGEX] [--since AAAA-MM-JJ] [--hero PSEUDO] [--out NOM.rm]
Sortie : analyse-pt4/<NOM.rm> (dossier non versionné ; défaut « PT4 opens EV.rm », NL10 et plus).
"""
import argparse, datetime, hashlib, json, math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import analyse as A

ID = lambda name: hashlib.md5(('pt4-opens-ev/' + name).encode()).hexdigest()   # identifiants stables au format Range Manager
# Tranches d'EV (bb par open) : du meilleur au pire.
BUCKETS = [(3, 'EV ≥ +3 bb', '#1e8449'), (1, 'EV +1 à +3 bb', '#52be80'), (0, 'EV 0 à +1 bb', '#abebc6'),
           (-1, 'EV -1 à 0 bb', '#f5b7b1'), (-3, 'EV -3 à -1 bb', '#e74c3c'), (None, 'EV < -3 bb', '#922b21')]
LOW_N = 10          # main par main : bordure sous ce nombre d'opens
LOW_CI = 2.0        # par famille : bordure si la marge d'erreur à 95 % dépasse ± 2 bb
RANKS = 'AKQJT98765432'
POSITIONS = ['LJ', 'HJ', 'CO', 'BU', 'SB']


def family(h):
    """Famille d'une main (ordre d'affichage = ordre de la liste FAMILIES)."""
    r = lambda c: RANKS.index(c)
    if len(h) == 2:
        return 'Paires hautes (TT+)' if r(h[0]) <= r('T') else 'Paires moyennes (66-99)' if r(h[0]) <= r('6') else 'Petites paires (22-55)'
    a, b, s = h[0], h[1], h[2] == 's'
    if s:
        if a == 'A': return 'Axs hautes (AJs+)' if r(b) <= r('J') else 'Axs moyennes (ATs-A6s)' if r(b) <= r('6') else 'Axs roue (A5s-A2s)'
        if a == 'K': return 'Kxs hautes (KTs+)' if r(b) <= r('T') else 'Kxs faibles (K9s-K2s)'
        if a in 'QJ' and b in 'JT': return 'Broadways suited (QJs, QTs, JTs)'
        if r(b) - r(a) == 1: return 'Connecteurs suited (T9s-32s)'
        return 'Autres suited (Qxs, Jxs, gappers)'
    if a == 'A': return 'AKo, AQo' if b in 'KQ' else 'Axo moyennes (AJo-ATo)' if b in 'JT' else 'Axo faibles (A9o-A2o)'
    if a in 'KQJ' and b in 'QJT': return 'Broadways offsuit (KQo-JTo)'
    return 'Autres offsuit'


FAMILIES = ['Paires hautes (TT+)', 'Paires moyennes (66-99)', 'Petites paires (22-55)', 'Axs hautes (AJs+)',
            'Axs moyennes (ATs-A6s)', 'Axs roue (A5s-A2s)', 'Kxs hautes (KTs+)', 'Kxs faibles (K9s-K2s)',
            'Broadways suited (QJs, QTs, JTs)', 'Connecteurs suited (T9s-32s)', 'Autres suited (Qxs, Jxs, gappers)',
            'AKo, AQo', 'Axo moyennes (AJo-ATo)', 'Broadways offsuit (KQo-JTo)', 'Axo faibles (A9o-A2o)', 'Autres offsuit']


def bucket(ev):
    for i, (lo, _, _) in enumerate(BUCKETS):
        if lo is None or ev >= lo: return i


def tab(name, cells, labels, low, desc):
    """cells : {main: (fréquence, ev)}"""
    cats = {i: [] for i in range(len(BUCKETS))}
    for h in sorted(cells, key=A.all_hands().index):
        f, ev = cells[h]
        cats[bucket(ev)].append(h if f >= 0.9995 else f'{h}:{f:.4f}')
    rl = [{'id': ID(f'ev{i}'), 'hands': hs} for i, hs in cats.items() if hs]
    if low: rl.append({'id': ID('low'), 'hands': sorted(low, key=A.all_hands().index)})
    return {'name': name, 'rangeList': rl, 'labels': labels, 'description': desc}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--stakes', default=r'0\.(10|20|25|30|50)|[1-9]\.[0-9]'); ap.add_argument('--since', default='1900-01-01')
    ap.add_argument('--hero'); ap.add_argument('--out', default='PT4 opens EV.rm')
    a = ap.parse_args()
    hero = a.hero or A.query("""select p.player_name from cash_hand_player_statistics s join player p on p.id_player = s.id_player
                                group by 1 order by count(*) desc limit 1""")[0]['player_name']
    var = {'hero': hero, 'since': a.since, 'stakes': a.stakes, 'parlim': '0'}
    rows = A.query(A.BASE + f"""select position, h.hole_cards hand, count(*) opp, sum(flg_p_open::int) n,
        sum(case when flg_p_open then amt_expected_won / amt_bb else 0 end) ev,
        sum(case when flg_p_open then (amt_expected_won / amt_bb) ^ 2 else 0 end) ev2
        from s {A.HC} where who = 'hero' and flg_p_open_opp group by 1, 2""", **var)
    ranges = {ID(f'ev{i}'): {'color': c, 'name': n, 'type': 'color'} for i, (_, n, c) in enumerate(BUCKETS)}
    ranges[ID('low')] = {'color': '#7f8c8d', 'name': 'Échantillon faible', 'type': 'border'}
    filt = f'Filtres : limites « {a.stakes} », depuis {a.since} ; généré le {datetime.date.today().isoformat()}'
    hand_tabs, fam_tabs, summary = {}, {}, []
    for pos in POSITIONS:
        code = next(k for k, v in A.POS.items() if v == pos)
        rs = {r['hand']: r for r in rows if r['position'] == code and r['n'] > 0}
        opp_all = sum(r['opp'] for r in rows if r['position'] == code)
        n = sum(r['n'] for r in rs.values()); tot = sum(r['ev'] for r in rs.values())
        played = sum(A.N(h) * r['n'] / r['opp'] for h, r in rs.items()) / 13.26
        head = [f'Opens réels {pos} (PT4, tables 6-max pleines) : {n} opens sur {opp_all} occasions avec cartes connues, range jouée ≈ {played:.1f} %',
                f'EV moyenne : {tot / n:+.2f} bb par open, {tot:+.0f} bb au total (ajustée all-in)' if n else 'Aucun open']
        sb = ' ; en SB, folder coûte -0,5 bb' if pos == 'SB' else ''
        summary.append(f'{pos} : {n} opens, {played:.1f} % joués, {tot / n if n else 0:+.2f} bb/open')
        # main par main
        cells = {h: (r['n'] / r['opp'], r['ev'] / r['n']) for h, r in rs.items()}
        hand_tabs[ID(f'tab{pos}')] = tab(pos, cells, {h: f'{ev:+.1f}' for h, (_, ev) in cells.items()},
            [h for h, r in rs.items() if r['n'] < LOW_N],
            '\n'.join(head + ['Couleur et label = EV par open de la main ; fréquence de la case = ta fréquence d\'open',
                              f'Bordure grise : moins de {LOW_N} opens (EV très bruitée){sb}', filt]))
        # par famille
        fam = {}
        for h, r in rs.items():
            x = fam.setdefault(family(h), {'n': 0, 'ev': 0.0, 'ev2': 0.0, 'hands': []})
            x['n'] += r['n']; x['ev'] += r['ev']; x['ev2'] += r['ev2']; x['hands'].append(h)
        lines, fcells, flabels, flow = [], {}, {}, []
        for name in FAMILIES:
            x = fam.get(name)
            if not x: continue
            m = x['ev'] / x['n']
            sd = math.sqrt(max(x['ev2'] / x['n'] - m * m, 0)) * math.sqrt(x['n'] / max(x['n'] - 1, 1))
            ci = 1.96 * sd / math.sqrt(x['n'])
            lines.append(f'- {name} : {m:+.2f} bb ± {ci:.1f} ({x["n"]} opens)')
            for h in x['hands']:
                fcells[h] = (rs[h]['n'] / rs[h]['opp'], m); flabels[h] = f'{m:+.1f}'
                if ci > LOW_CI: flow.append(h)
        fam_tabs[ID(f'fam{pos}')] = tab(pos, fcells, flabels, flow,
            '\n'.join(head + ['Couleur et label = EV par open de la famille de la main ; fréquence de la case = ta fréquence d\'open',
                              f'Bordure grise : famille dont la marge d\'erreur à 95 % dépasse ± {LOW_CI:g} bb{sb}', 'Familles (EV ± marge à 95 %) :']
                             + lines + [filt]))
    ref = A.load_rm('MC26+W25 vs. reg.rm')
    C = {'root': {'children': [ID('opens'), ID('familles')]},
         ID('opens'): {'name': 'Main par main', 'tabList': list(hand_tabs), 'tabs': hand_tabs},
         ID('familles'): {'name': 'Par famille', 'tabList': list(fam_tabs), 'tabs': fam_tabs}}
    rm = {'categories': C, 'config': ref['config'], 'ranges': ranges, 'colors': ref['colors']}
    os.makedirs(A.OUT_DIR, exist_ok=True)
    out = os.path.join(A.OUT_DIR, a.out)
    open(out, 'w', encoding='utf-8', newline='').write(json.dumps(rm, separators=(',', ':'), ensure_ascii=False))
    print('\n'.join(summary)); print('écrit :', out)
    return fam_tabs


if __name__ == '__main__':
    main()
