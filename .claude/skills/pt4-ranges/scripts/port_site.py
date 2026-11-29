"""Reporte les ranges vs. reg de rm/preflop/MC26+W25 vs. reg.rm dans js/ranges.js (profil gto) :
opens LJ à SB, 3bet (callfish en marque), défense BB (3bpol / 3blin / call), défense vs 3bet (4bet / 4betlight / call).
Usage : python -I -X utf8 .claude/skills/pt4-ranges/scripts/port_site.py [--write]  (sans --write : aperçu)
"""
import json, os, re, sys
NOTES = {}   # chemin de l'onglet -> lignes de notes
RANKS = 'AKQJT98765432'


def w(x):
    h, _, f = x.partition(':'); return h, float(f or 1)


def grid(h):
    i, j = RANKS.index(h[0]), RANKS.index(h[1])
    return (i, j) if len(h) == 2 or h[2] == 's' else (j, i)


def runs(idx):
    out = []
    for i in sorted(idx):
        if out and i == out[-1][-1] + 1: out[-1].append(i)
        else: out.append([i])
    return out


def compress(full):
    out = []
    for r in runs([RANKS.index(h[0]) for h in full if len(h) == 2]):
        hi, lo = RANKS[r[0]] * 2, RANKS[r[-1]] * 2
        out.append(lo + '+' if r[0] == 0 and len(r) > 1 else (hi if len(r) == 1 else f'{hi}-{lo}'))
    for suit in 's', 'o':
        for a in range(13):
            for r in runs([RANKS.index(h[1]) for h in full if len(h) == 3 and h[2] == suit and h[0] == RANKS[a]]):
                X = RANKS[a]; hi, lo = X + RANKS[r[0]] + suit, X + RANKS[r[-1]] + suit
                out.append(lo + '+' if r[0] == a + 1 and len(r) > 1 else (hi if len(r) == 1 else f'{hi}-{lo}'))
    return out


def notation(d):
    full = [h for h, f in d.items() if f >= 0.9999]
    mixed = sorted([h for h, f in d.items() if f < 0.9999], key=grid)
    return ', '.join(compress(full) + [f'{h}:{d[h]:g}' for h in mixed])


ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..')) + '/'
ch = json.load(open(ROOT + 'rm/preflop/MC26+W25 vs. reg.rm', encoding='utf-8'))
C, R = ch['categories'], ch['ranges']


def tab(*path):
    node = C['root']
    for n in path[:-1]:
        node = C[next(k for k in node['children'] if C[k]['name'] == n)]
    t = next(node['tabs'][t] for t in node['tabList'] if node['tabs'][t]['name'] == path[-1])
    NOTES[path] = notes_of(t.get('description'))
    d = {}
    for r in t['rangeList']:
        a = R[r['id']]['name']
        for h, f in map(w, r['hands']): d.setdefault(h, {})[a] = d.get(h, {}).get(a, 0) + f
    return d


def notes_of(desc):
    """Lignes de la description de l'onglet (sans la ligne de sizing seule, déjà affichée par le site)."""
    lines = [l.strip() for l in (desc or '').splitlines() if l.strip()]
    return [l for l in lines if not re.fullmatch(r'4bet [\d.,]+bb', l)]


def key(a): return f"'{a}':" if a[0].isdigit() else f'{a}:'


def block(ind, size, actions, extra=None, notes=None):
    p = ' ' * ind
    L = [f'{p}gto: {{', f'{p}  size: {size:g},']
    for k, v in (extra or {}).items(): L.append(f'{p}  {k}: {v},')
    if notes:
        L.append(f'{p}  notes: [')
        L += [f'{p}    {json.dumps(n, ensure_ascii=False)},' for n in notes]
        L.append(f'{p}  ],')
    L.append(f'{p}  actions: {{')
    for a, d in actions:
        d = {h: round(min(f, 1), 4) for h, f in d.items() if f > 1e-9}
        if d: L.append(f"{p}    {key(a):<8} '{notation(d)}',")
    L += [f'{p}  }},', f'{p}}},']
    return '\n'.join(L) + '\n'


ENTRIES = []   # (section, hero, villain|None, indent, texte)
OPENERS = ['LJ', 'HJ', 'CO', 'BU', 'SB']
for p in OPENERS:
    d = tab('Opening', p)
    ENTRIES.append(('open', p, None, 6, block(6, 3 if p == 'SB' else 2.5, [('raise', {h: sum(x.values()) for h, x in d.items()})],
                                              notes=NOTES[('Opening', p)])))
for hero in ['HJ', 'CO', 'BU', 'SB']:
    for op in OPENERS[:OPENERS.index(hero)]:
        d = tab('3Bet', hero, f'vs. {op}')
        three, fish = {}, {}
        for h, x in d.items():
            r = sum(f for a, f in x.items() if a.startswith('3bet')); c = sum(f for a, f in x.items() if a.startswith('Call'))
            if r: three[h] = r + c          # sans fish : la main 3bettée est 3bettée à 100 % de sa fréquence jouée
            if c: fish[h] = 1
        ENTRIES.append(('threebet', hero, op, 8, block(8, 10 if hero == 'SB' else 7.5, [('3bet', three)],
                                                        {'callfish': f"'{notation(fish)}'"} if fish else None, NOTES[('3Bet', hero, f'vs. {op}')])))
for op in OPENERS:
    d = tab('3Bet', 'BB', f'vs. {op}')
    pol = {h: sum(f for a, f in x.items() if 'pola' in a) for h, x in d.items()}
    lin = {h: sum(f for a, f in x.items() if 'lin' in a) for h, x in d.items()}
    cal = {h: sum(f for a, f in x.items() if a.startswith('Call')) for h, x in d.items()}
    sp, sl = (11, 9) if op == 'SB' else (13, 11)
    ENTRIES.append(('threebet', 'BB', op, 8, block(8, sl, [('3bpol', pol), ('3blin', lin), ('call', cal)],
                                                   {'sizes': f"{{ '3blin': {sl}, '3bpol': {sp} }}"}, NOTES[('3Bet', 'BB', f'vs. {op}')])))
for i, o in enumerate(OPENERS):
    for t in ['HJ', 'CO', 'BU', 'SB', 'BB'][i:]:
        cn = tab('Défense 3Bet', o, f'vs. {t}')
        size = None; val, light, cal = {}, {}, {}
        for h, x in cn.items():
            for a, f in x.items():
                if a.startswith('4bet light'): light[h] = light.get(h, 0) + f
                elif a.startswith('4bet'): val[h] = val.get(h, 0) + f
                elif a.startswith('Call'): cal[h] = cal.get(h, 0) + f
                if a.startswith('4bet'): size = float(a.split('(')[1].split('bb')[0].replace(',', '.'))
        ENTRIES.append(('vs3bet', o, t, 8, block(8, size, [('4bet', val), ('4betlight', light), ('call', cal)],
                                                 notes=NOTES[('Défense 3Bet', o, f'vs. {t}')])))

src = open(ROOT + 'js/ranges.js', encoding='utf-8').read()


def span(s, header, lo, hi, closing):
    a = s.index(header, lo, hi)
    return a, s.index(closing, a) + len(closing)


for section, hero, vil, ind, text in ENTRIES:
    s0, s1 = span(src, f'\n  {section}: {{\n', 0, len(src), '\n  },\n')
    h0, h1 = span(src, f'\n    {hero}: {{\n', s0, s1, '\n    },\n')
    b0, b1 = (h0, h1) if vil is None else span(src, f'\n      {vil}: {{\n', h0, h1, '\n      },\n')
    p = ' ' * ind
    g0 = src.find(f'\n{p}gto: {{\n', b0, b1)
    if g0 < 0:
        ins = src.index('\n', b0 + 1) + 1
        src = src[:ins] + text + src[ins:]
    else:
        g1 = src.index(f'\n{p}}},\n', g0) + len(f'\n{p}}},\n')
        src = src[:g0 + 1] + text + src[g1:]
if '--write' in sys.argv:
    open(ROOT + 'js/ranges.js', 'w', encoding='utf-8', newline='').write(src)
    print(len(ENTRIES), 'blocs gto écrits')
else:
    print(ENTRIES[0][4], ENTRIES[5][4], ENTRIES[-12][4], ENTRIES[-1][4], sep='\n')
