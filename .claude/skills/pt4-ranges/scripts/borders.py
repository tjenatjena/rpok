"""Mains « border » des opens LJ à SB : % d'open visé selon les écarts du field, puis tri des borders selon tes résultats.

1. Borders : mains où GTO Wizard NL50 et Kill Tilt (vs. reg = couches « Vs aggro » + « Stratégie de base ») ne sont pas
   d'accord, mains mixtes chez GTO Wizard, mains des couches KT vs fish / vs nit, mains mixtes ou hors des deux dans le chart.
   Les autres mains sont fixées (ouvertes par les deux, ou foldées par les deux).
2. % visé : modèle simple d'une main marginale (elle folde au 3bet) : EV = 1,5 x P(tout le monde folde) - 2,5 x P(3bet)
   + P(call sans 3bet) x valeur postflop. La valeur postflop de chaque main est déduite de son EV GTO Wizard face aux
   réactions GTO, puis rejouée face aux réactions du field (PT4) : EV field = A + r x EV GTO, r = calls field / calls GTO.
   Une main est ouverte si son EV field > 0 ; sous le dernier combo ouvert par GTOW (EV inconnue), on extrapole la
   densité de combos par bb observée entre 0 et +0,2 bb.
3. Tri : score = EV field du modèle + petit bonus Kill Tilt + écart de tes résultats (bb/open ajusté all-in, base PT4)
   par rapport à l'EV GTO, mis en commun avec les mains voisines dans la grille (même type, cartes à un cran près) et
   rétréci vers 0 selon la taille d'échantillon. Le score est rendu
   linéaire : une main ne doit jamais passer devant une main qui la domine (voir dominators) ; et toute main ouverte à
   la position précédente (LJ -> HJ -> CO -> BU) est gardée ;
   un couple qui viole cet ordre prend la moyenne de ses deux scores (pondérée par les combos), jusqu'à ce qu'il n'en reste plus.
   On remplit le % visé par score linéaire décroissant (une main à 50 % au plus, à la limite).

Usage : python -I -X utf8 .claude/skills/pt4-ranges/scripts/borders.py [--profil reg|field] [--stakes-field REGEX]
        [--stakes-hero REGEX] [--hero PSEUDO]
Sortie : analyse-pt4/AAAA-MM-JJ/borders.md (+ borders.json : décision par main et position).
"""
import argparse, datetime, json, math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import analyse as A
from opens_ev import family

POS = ['LJ', 'HJ', 'CO', 'BU', 'SB']
KT_TAB = {'LJ': 'LJ', 'HJ': 'HJ', 'CO': 'CO', 'BU': 'BTN', 'SB': 'SB'}
KT_TIER = {'Vs aggro': 1, 'Stratégie de base': 2, 'Vs Fish passif': 3, 'Vs nit': 4, 'Vs super nit': 5}
KT_BONUS = {1: 0.03, 2: 0.03, 3: 0.0, 4: -0.02, 5: -0.03, None: -0.04}   # bb : KT vs. reg / vs fish / vs nit / absent
# Échelle d'EV GTO estimée (bb) : main pure = 0,1 + EV GTOW ; main mixte = -0,1 + 0,2 x fréquence GTOW (une main jouée à 10 %
# est presque un fold, une main à 90 % presque un open) ; main foldée par GTOW = -0,15 si ouverte une position plus tard,
# -0,3 deux positions plus tard, sinon -0,5.
PURE, MIX_LO, MIX_SPAN = 0.1, -0.1, 0.2
FOLD_EV = {1: -0.15, 2: -0.3}
FOLD_FAR = -0.5
TAU_FAM, TAU_HAND = 0.4, 0.4        # écart réel plausible (bb/open) d'une famille / d'une main par rapport au modèle
NL10 = r'0\.(10|20|25|30|50)|[1-9]\.[0-9]'
N = A.N
pc = lambda x: f'{100 * x:.1f}'
FIXED = 10.0     # score d'une main ouverte par GTOW et par Kill Tilt (hors borders)
RK = 'AKQJT98765432'


def strength(h):
    """Clé de tri : une main dominante passe toujours avant les mains qu'elle domine."""
    return (RK.index(h[0]) + RK.index(h[1]), len(h) == 3 and h[2] == 'o')


def dominators(h):
    """Mains qui doivent être au moins aussi jouées que h (linéarité) : même carte haute avec un kicker d'un cran
    plus haut (sauf A5 -> A6 : les As roue restent à part), même écart avec les deux cartes d'un cran plus hautes
    (87s -> 98s, 86s -> 97s), version suited d'une main offsuit, paire du dessus."""
    i, j = RK.index(h[0]), RK.index(h[1])
    if len(h) == 2: return [RK[i - 1] * 2] if i else []
    t, out = h[2], []
    if j - 1 > i and not (h[0] == 'A' and h[1] == '5'): out.append(h[0] + RK[j - 1] + t)
    if i > 0: out.append(RK[i - 1] + RK[j - 1] + t)
    if t == 'o': out.append(h[0] + h[1] + 's')
    return out


def gtow_open(gw, p):
    t = A.tab_of(gw, ['Opening', p]); raw = A.load_rm('NL50GTOWiz.rm')
    C = raw['categories']; node = C[next(k for k in C['root']['children'] if C[k]['name'] == 'Opening')]
    tab = next(node['tabs'][x] for x in node['tabList'] if node['tabs'][x]['name'] == p)
    g = {h: sum(f for a, f in x.items() if A.bucket(a) == 'r') for h, x in t.items()}
    ev = {h: float(v) for h, v in tab.get('labels', {}).items() if v not in ('', None)}
    return g, ev


def kt_tiers(kt, p):
    C = kt['categories']
    node = next(n for n in C.values() if n.get('name') == 'Open 2.5x')
    tab = next(node['tabs'][x] for x in node['tabList'] if node['tabs'][x]['name'] == KT_TAB[p])
    out = {}
    for r in tab['rangeList']:
        tier = KT_TIER.get(kt['ranges'][r['id']]['name'])
        for x in r['hands']:
            h = x.partition(':')[0]
            if tier and (h not in out or tier < out[h]): out[h] = tier
    return out


def field_reactions(st, prof):
    """{ouvreur: (P tout le monde folde, P 3bet, P call sans 3bet)} pour le profil, et GTOW."""
    out = {}
    for i, o in enumerate(POS):
        res = []
        for src in (st, None):
            pf = p3 = pcl = 1.0
            for r in A.ORDER[i + 1:]:
                x = (REF['gtow'].get(f'face_open|{o}|{r}') if src is None else src[prof].get(f'tout|face_open|{o}|{r}'))
                pf *= x['f']; p3 *= 1 - x['r']; pcl *= 1 - x['c']
            t = 1 - p3; res.append((pf, t, 1 - pf - t))
        out[o] = res
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--profil', default='field', choices=['reg', 'field'])
    ap.add_argument('--stakes-field', default=NL10); ap.add_argument('--stakes-hero', default='.')
    ap.add_argument('--hero')
    a = ap.parse_args()
    hero = a.hero or A.query("""select p.player_name from cash_hand_player_statistics s join player p on p.id_player = s.id_player
                                group by 1 order by count(*) desc limit 1""")[0]['player_name']
    global REF
    REF = A.references('MC26+W25 vs. reg.rm')
    data = {'face_open': A.query(A.Q['face_open'], hero=hero, since='1900-01-01', stakes=a.stakes_field, parlim='0'),
            'open': [], 'face_3b': [], 'face_4b': []}
    st = A.collect(data)
    react = field_reactions(st, a.profil)
    rows = A.query(A.BASE + f"""select position, h.hole_cards hand, count(*) opp, sum(flg_p_open::int) n,
        sum(case when flg_p_open then amt_expected_won / amt_bb else 0 end) ev,
        sum(case when flg_p_open then (amt_expected_won / amt_bb) ^ 2 else 0 end) ev2
        from s {A.HC} where who = 'hero' and flg_p_open_opp group by 1, 2""", hero=hero, since='1900-01-01', stakes=a.stakes_hero, parlim='0')
    gw, kt, ch = A.load_rm('NL50GTOWiz.rm'), A.load_rm('Masterclass KT 2026.rm'), A.load_rm('MC26+W25 vs. reg.rm')
    G = {p: gtow_open(gw, p) for p in POS}
    hands = A.all_hands()
    L = [f'# Borders des opens — {datetime.date.today().isoformat()}', '',
         f'Réactions à l\'open : profil **{a.profil}**, limites « {a.stakes_field} » ; tes résultats : limites « {a.stakes_hero} », tables 6-max pleines, EV ajustée all-in.',
         'EV GTO estimée (bb, échelle de classement) : main pure = 0,1 + EV GTOW contre le fold ; main mixte = -0,1 + 0,2 × fréquence GTOW ; '
         'main foldée par GTOW = -0,15 si ouverte une position plus tard, -0,3 deux positions plus tard, sinon -0,5.', '']
    out_json, summary = {}, []
    decided, prev = {}, {}
    for p in POS:
        code = next(k for k, v in A.POS.items() if v == p)
        g, ev = G[p]
        kti = kt_tiers(kt, p)
        chart = A.open_range(A.tab_of(ch, ['Opening', p]))
        rs = {r['hand']: r for r in rows if r['position'] == code}
        (fF, tF, cF), (fG, tG, cG) = react[p]
        r_ = cF / cG
        Acst = 1.5 * fF - 2.5 * tF - r_ * (1.5 * fG - 2.5 * tG)
        e_star = -Acst / r_
        # EV GTO estimée
        later = POS[POS.index(p) + 1:]
        def e_hat(h):
            gg = g.get(h, 0)
            if gg >= 0.999: return PURE + ev.get(h, 0.0)
            if gg > 0: return MIX_LO + MIX_SPAN * gg
            for k, q in enumerate(later, 1):
                if G[q][0].get(h, 0) > 0: return FOLD_EV.get(k, FOLD_FAR)
            return FOLD_FAR
        # % visé (modèle seul)
        comb = lambda pred: sum(N(h) for h in hands if pred(h))
        gto_pct = sum(N(h) * g.get(h, 0) for h in hands) / 1326
        # % visé : combos d'EV GTO estimée > seuil ; sous la dernière main mixte, densité extrapolée
        dens = comb(lambda h: MIX_LO < e_hat(h) <= MIX_LO + 0.2) / 0.2
        target = comb(lambda h: e_hat(h) > max(e_star, MIX_LO)) + (dens * (MIX_LO - e_star) if e_star < MIX_LO else 0)
        target = min(target, 1326)
        kt_pct = comb(lambda h: kti.get(h, 9) <= 2) / 1326
        chart_pct = sum(N(h) * f for h, f in chart.items()) / 1326
        # tes résultats : écart à l'EV GTO, base = moyenne de la position
        fold0 = 0.5 if p == 'SB' else 0.0
        opened = {h: r for h, r in rs.items() if r['n'] > 0}
        nt = sum(r['n'] for r in opened.values())
        mean = sum(r['ev'] for r in opened.values()) / nt
        sd = math.sqrt(max(sum(r['ev2'] for r in opened.values()) / nt - mean ** 2, 1))
        d = {h: (r['ev'] / r['n'] + fold0) - e_hat(h) for h, r in opened.items()}
        comp = [h for h in d if e_hat(h) <= PURE + 0.5]    # base de comparaison : mains non premium
        rho = sum(d[h] * opened[h]['n'] for h in comp) / sum(opened[h]['n'] for h in comp)
        fam = {}
        for h, r in opened.items():
            x = fam.setdefault(family(h), [0, 0.0]); x[0] += r['n']; x[1] += (d[h] - rho) * r['n']
        famR = {f: (x[1] / x[0], x[0], x[0] / (x[0] + (sd / TAU_FAM) ** 2)) for f, x in fam.items()}
        def neigh(h):
            """h et ses voisins de même type dans la grille (cartes à un cran près)."""
            i, j = RK.index(h[0]), RK.index(h[1]); t = h[2:] if len(h) == 3 else ''
            out = []
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    x, y = i + di, j + dj
                    if not (0 <= x < 13 and 0 <= y < 13): continue
                    if t == '' and x == y: out.append(RK[x] * 2)
                    elif t and x < y: out.append(RK[x] + RK[y] + t)
            return out
        def data_adj(h):
            nb = [x for x in neigh(h) if x in opened]
            npool = sum(opened[x]['n'] for x in nb)
            if not npool: return 0.0, 0, None
            pooled = sum((d[x] - rho) * opened[x]['n'] for x in nb) / npool
            w = npool / (npool + (sd / TAU_FAM) ** 2)
            n = opened[h]['n'] if h in opened else 0
            return w * pooled, n, (opened[h]['ev'] / n + fold0) if n else None
        # borders
        def is_border(h):
            gg, kk, cc = g.get(h, 0), kti.get(h, 9), chart.get(h, 0)
            gin, kin = gg > 0, kk <= 2
            return (0 < gg < 1) or (gin != kin) or kk in (3, 4, 5) or (0 < cc < 1) or ((cc > 0) != gin and (cc > 0) != kin)
        fixed_in = [h for h in hands if not is_border(h) and g.get(h, 0) > 0]
        border = [h for h in hands if is_border(h)]
        info = {}
        for h in hands:
            eh = e_hat(h); adj, n, evh = data_adj(h)
            model = Acst + r_ * eh
            raw = FIXED if h in fixed_in or prev.get(h, 0) > 0 else model + KT_BONUS[kti.get(h)] + adj
            info[h] = dict(e=eh, model=model, kt=kti.get(h), adj=adj, n=n, ev=evh, raw=raw)
        # linéarité : une main ne peut pas passer devant une main qui la domine
        sc_ = {h: info[h]['raw'] for h in hands}
        edges = [(dm, h) for h in hands for dm in dominators(h)]
        for _ in range(2000):                                   # moyenne des couples qui violent la dominance
            bad = False
            for dm, h in edges:
                if sc_[dm] < sc_[h] - 1e-9:
                    m = (N(dm) * sc_[dm] + N(h) * sc_[h]) / (N(dm) + N(h)); sc_[dm] = sc_[h] = m; bad = True
            if not bad: break
        for h in hands: info[h]['score'] = sc_[h]
        cands = sorted(hands, key=lambda h: (-round(info[h]['score'], 6), strength(h)))   # égalité : la main dominante d'abord
        cum, dec, half_used = 0.0, {}, False
        for h in cands:
            if cum + N(h) <= target + N(h) / 4: dec[h] = 1.0; cum += N(h)
            elif not half_used and cum + N(h) / 2 <= target + N(h) / 4: dec[h] = 0.5; cum += N(h) / 2; half_used = True
            else: dec[h] = 0.0
        order = [h for h in cands if h in border or (h not in fixed_in and dec[h] > 0) or (h in fixed_in and dec[h] < 1)]
        decided[p] = dec
        prev = dec if p in ('LJ', 'HJ', 'CO') else {}           # emboîtement LJ ⊂ HJ ⊂ CO ⊂ BU
        new_pct = sum(N(h) * f for h, f in dec.items()) / 1326
        # rapport
        L += [f'## {p}', '',
              f'| | Tout le monde folde | 3bet | Call sans 3bet |', '|---|---|---|---|',
              f'| GTOW | {pc(fG)} | {pc(tG)} | {pc(cG)} |', f'| {a.profil} PT4 | {pc(fF)} | {pc(tF)} | {pc(cF)} |', '',
              f'Main marginale : EV field = {Acst:+.3f} + {r_:.2f} × EV GTO → seuil EV GTO = {e_star:+.3f} bb '
              f'({"plus large" if e_star < 0 else "plus serré"} que GTO). Densité près du seuil : {dens:.0f} combos/bb.', '',
              f'**% d\'open** : GTOW {pc(gto_pct)} · Kill Tilt vs. reg {pc(kt_pct)} · chart actuel {pc(chart_pct)} · **visé {pc(target / 1326)}** · proposé {pc(new_pct)}', '',
              f'Tes opens ({a.stakes_hero}) : {nt} opens, {mean + fold0:+.2f} bb/open contre le fold ; écart moyen à l\'EV GTO {rho:+.2f} bb (base de comparaison) ; écart-type {sd:.1f} bb/open.', '',
              '| Main | GTOW | EV GTO | KT | Chart | Tes opens | Ton EV | Ajust. données | Score | Score linéaire | Proposé | |', '|---|---|---|---|---|---|---|---|---|---|---|---|']
        ktn = {1: 'base', 2: 'base', 3: 'fish', 4: 'nit', 5: 'super nit', None: '—'}
        for h in order:
            x = info[h]; c = chart.get(h, 0); nw = dec[h]
            mark = '' if abs(nw - c) < 0.01 else ('**+**' if nw > c else '**−**')
            evs = '—' if x['ev'] is None else f"{x['ev']:+.1f}"
            sc = lambda v: 'fixée' if v >= FIXED / 2 else f'{v:+.2f}'
            L.append(f"| {h} | {g.get(h, 0):.2f} | {x['e']:+.2f} | {ktn[x['kt']]} | {c:.2f} | {x['n']} | "
                     f"{evs} | {x['adj']:+.2f} | {sc(x['raw'])} | {sc(x['score'])} | {nw:.2f} | {mark} |")
        L += ['', 'Familles (écart à l\'EV GTO moins la base, opens, poids donné aux données) : ' +
              ' ; '.join(f'{f} {v[0]:+.2f} ({v[1]}, {v[2]:.0%})' for f, v in sorted(famR.items(), key=lambda kv: kv[1][0])), '']
        adds = [h for h in order if dec[h] > chart.get(h, 0) + 0.01]
        cuts = [h for h in order if dec[h] < chart.get(h, 0) - 0.01]
        summary.append(f"| {p} | {pc(gto_pct)} | {pc(kt_pct)} | {pc(chart_pct)} | {pc(target / 1326)} | {pc(new_pct)} | "
                       f"{', '.join(f'{h} {dec[h]:g}' if dec[h] < 1 else h for h in adds) or '—'} | {', '.join(f'{h} {dec[h]:g}' if dec[h] else h for h in cuts) or '—'} |")
        out_json[p] = {h: f for h, f in dec.items() if f}
    # emboîtement
    viol = []
    for i, p in enumerate(POS[:3]):
        q = POS[i + 1]
        viol += [f'{h} ({p} {decided[p].get(h, 0):g} > {q} {decided[q].get(h, 0):g})' for h in hands if decided[p].get(h, 0) > decided[q].get(h, 0) + 0.01]
    head = ['## Résumé', '', '| Position | GTOW | KT vs. reg | Chart | Visé | Proposé | Ajouts | Retraits |', '|---|---|---|---|---|---|---|---|'] + summary
    head += ['', 'Emboîtement LJ ⊂ HJ ⊂ CO ⊂ BU : ' + ('; '.join(viol) if viol else 'respecté'), '']
    L[5:5] = head
    d = os.path.join(A.OUT_DIR, datetime.date.today().isoformat()); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'borders.md'), 'w', encoding='utf-8').write('\n'.join(L))
    json.dump(out_json, open(os.path.join(d, 'borders.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    print('\n'.join(L))


if __name__ == '__main__':
    main()
