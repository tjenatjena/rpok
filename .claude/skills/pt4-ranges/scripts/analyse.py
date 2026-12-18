"""Analyse de la base PokerTracker 4 pour ajuster les ranges préflop (6-max).

Compare, spot par spot : le field (tous les vilains, puis par profil reg / fish / nit), GTO Wizard NL50
(rm/preflop/GTOW.rm), le chart vs. reg (rm/preflop/NL50.rm) et le jeu réel du héros.
Écrit analyse-pt4/AAAA-MM-JJ/rapport.md et stats.json (dossier non versionné), et affiche le rapport.

Usage : python -I -X utf8 .claude/skills/pt4-ranges/scripts/analyse.py [--hero PSEUDO] [--since AAAA-MM-JJ]
        [--stakes REGEX] [--par-limite] [--chart FICHIER.rm]
Connexion : variables PGHOST / PGPORT / PGUSER / PGPASSWORD / PT4_DB (défauts : localhost, 5432, postgres,
mot de passe par défaut de l'installateur PT4, « PT4 DB »).
"""
import argparse, csv, datetime, glob, io, json, math, os, shutil, subprocess, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
RM_DIR = os.path.join(ROOT, 'rm', 'preflop')
OUT_DIR = os.path.join(ROOT, 'analyse-pt4')
POS = {3: 'LJ', 2: 'HJ', 1: 'CO', 0: 'BU', 9: 'SB', 8: 'BB'}
ORDER = ['LJ', 'HJ', 'CO', 'BU', 'SB', 'BB']
OPENERS = ORDER[:-1]
RANKS = 'AKQJT98765432'
PROFILS = ['reg', 'passif', 'fish', 'nit', 'inconnu']
N = lambda h: 6 if len(h) == 2 else (4 if h[2] == 's' else 12)
# Seuils de signalement : écart >= 2 points et |z| >= 2,5 ; échantillon minimal pour signaler.
MIN_N, MIN_GAP, MIN_Z = 150, 0.02, 2.5
HAND_MIN_N, HAND_MIN_GAP = 8, 0.4
TEXT_COLS = {'hand', 'who', 'grp', 'hero', 'player_name', 'debut', 'fin'}

# ---------------------------------------------------------------- base PT4
def psql_path():
    exe = shutil.which('psql')
    if exe: return exe
    found = sorted(glob.glob(r'C:\Program Files\PostgreSQL\*\bin\psql.exe'))
    if not found: sys.exit('psql introuvable (PostgreSQL installé par PT4 ?)')
    return found[-1]

def query(sql, **var):
    env = dict(os.environ)
    env.setdefault('PGPASSWORD', 'dbpass')   # mot de passe par défaut de l'installateur PokerTracker 4
    cmd = [psql_path(), '-h', env.get('PGHOST', 'localhost'), '-p', env.get('PGPORT', '5432'),
           '-U', env.get('PGUSER', 'postgres'), '-d', env.get('PT4_DB', 'PT4 DB'), '--csv', '-q', '-X', '-v', 'ON_ERROR_STOP=1']
    for k, v in var.items(): cmd += ['-v', f'{k}={v}']
    r = subprocess.run(cmd, input=sql, capture_output=True, text=True, encoding='utf-8', env=env)
    if r.returncode: sys.exit(r.stderr)
    rows = list(csv.DictReader(io.StringIO(r.stdout)))
    for row in rows:
        for k, v in row.items():
            if k in TEXT_COLS: continue   # « 99 » est une main, pas un nombre
            try: row[k] = float(v) if '.' in v else int(v)
            except (ValueError, TypeError): pass
    return rows

BASE = """
with hero as (select id_player from player where player_name = :'hero'),
pl as (select id_player, count(*) n, avg(flg_vpip::int) vpip, avg((cnt_p_raise > 0)::int) pfr
       from cash_hand_player_statistics where cnt_players >= 5 group by id_player),
prof as (select id_player, case when n < 50 then 'inconnu'
                                when vpip < 0.15 then 'nit'
                                when vpip >= 0.38 or vpip - pfr >= 0.15 then 'fish'
                                when vpip <= 0.32 and pfr >= 0.65 * vpip then 'reg'
                                when vpip <= 0.32 then 'passif'
                                else 'inconnu' end as prof from pl),
s as (select st.*, l.amt_bb, case when :'parlim' = '1' then l.limit_name else 'tout' end as grp,
             case when st.id_player in (select id_player from hero) then 'hero' else coalesce(pr.prof, 'inconnu') end as who
      from cash_hand_player_statistics st
      join cash_limit l on l.id_limit = st.id_limit
      join cash_hand_summary hs on hs.id_hand = st.id_hand
      left join prof pr on pr.id_player = st.id_player
      where st.cnt_players = 6 and hs.date_played >= :'since'::timestamp and l.limit_name ~ :'stakes')
"""
FACE_OPEN = "flg_p_3bet_opp and not flg_p_squeeze_opp and cnt_p_face_limpers = 0 and val_p_raise_aggressor_pos in (3,2,1,0,9)"
FACE_3B = "flg_p_first_raise and flg_p_3bet_def_opp and cnt_p_face_limpers = 0"
HC = "join lookup_hole_cards h on h.id_holecard = s.id_holecard and h.id_gametype = 1"
Q = {
    'info': BASE + """select (select player_name from player where id_player in (select id_player from hero)) hero,
        count(distinct id_hand) mains, count(distinct id_player) joueurs,
        (select min(date_played) from cash_hand_summary hs2 where hs2.id_hand in (select id_hand from s)) debut,
        (select max(date_played) from cash_hand_summary hs2 where hs2.id_hand in (select id_hand from s)) fin from s""",
    'profils': BASE + "select who, count(distinct id_player) joueurs, count(*) mains from s group by who",
    'open': BASE + """select grp, who, position, count(*) n, sum(flg_p_open::int) open, sum(flg_p_limp::int) limp
        from s where flg_p_open_opp group by 1,2,3""",
    'face_open': BASE + f"""select grp, who, val_p_raise_aggressor_pos agg, position, count(*) n, sum(flg_p_3bet::int) r,
        sum((not flg_p_3bet and cnt_p_call > 0)::int) c from s where {FACE_OPEN} group by 1,2,3,4""",
    'face_3b': BASE + f"""select grp, who, position, val_p_raise_aggressor_pos agg, count(*) n,
        sum((enum_p_3bet_action = 'R')::int) r, sum((enum_p_3bet_action = 'C')::int) c
        from s where {FACE_3B} group by 1,2,3,4""",
    'face_4b': BASE + """select grp, who, position, count(*) n, sum((enum_p_4bet_action = 'R')::int) r,
        sum((enum_p_4bet_action = 'C')::int) c from s where flg_p_3bet and flg_p_4bet_def_opp group by 1,2,3""",
    'hero_open': BASE + f"""select position, h.hole_cards hand, count(*) n, sum(flg_p_open::int) r
        from s {HC} where who = 'hero' and flg_p_open_opp group by 1,2""",
    'hero_face_open': BASE + f"""select val_p_raise_aggressor_pos agg, position, h.hole_cards hand, count(*) n,
        sum(flg_p_3bet::int) r, sum((not flg_p_3bet and cnt_p_call > 0)::int) c
        from s {HC} where who = 'hero' and {FACE_OPEN} group by 1,2,3""",
    'hero_face_3b': BASE + f"""select position, val_p_raise_aggressor_pos agg, h.hole_cards hand, count(*) n,
        sum((enum_p_3bet_action = 'R')::int) r, sum((enum_p_3bet_action = 'C')::int) c
        from s {HC} where who = 'hero' and {FACE_3B} group by 1,2,3""",
    'hero_result': BASE + """select position, count(*) n, sum(amt_won / amt_bb) bb, sum(amt_expected_won / amt_bb) bb_ev
        from s where who = 'hero' and amt_bb > 0 group by 1""",
}

# ---------------------------------------------------------------- fichiers Range Manager
def load_rm(name):
    return json.load(open(os.path.join(RM_DIR, name), encoding='utf-8'))

def tab_of(rm, path):
    C = rm['categories']; node = C['root']
    for name in path[:-1]:
        k = next((k for k in node.get('children', []) if C[k].get('name') == name), None)
        if k is None: return None
        node = C[k]
    if not node.get('tabList'):   # NL50.rm : onglets d'open rangés dans Opening/GTO (à côté de Exploit, Stack)
        k = next((k for k in node.get('children', []) if C[k].get('name') == 'GTO'), None)
        if k is not None: node = C[k]
    t = next((node['tabs'][t] for t in node.get('tabList', []) if node['tabs'][t]['name'] == path[-1]), None)
    if t is None: return None
    d = {}
    for r in t['rangeList']:
        a = rm['ranges'][r['id']]['name']
        for x in r['hands']:
            h, _, f = x.partition(':'); d.setdefault(h, {})[a] = d.get(h, {}).get(a, 0) + float(f or 1)
    return d

def bucket(a):
    a = a.lower()
    if a.startswith('call'): return 'c'
    if a.startswith('fold') or a.startswith('open fold'): return None
    return 'r'

def simple(d):
    """{main: {action: f}} -> {main: {'r': f, 'c': f}}"""
    out = {}
    for h, x in (d or {}).items():
        for a, f in x.items():
            b = bucket(a)
            if b: out.setdefault(h, {}); out[h][b] = out[h].get(b, 0) + f
    return out

def chart_3b(d):
    """3bet IP / SB du chart, stratégie sans fish : main 3bettée = 3bet + call ; call seul = fold."""
    out = {}
    for h, x in (d or {}).items():
        if any(bucket(a) == 'r' for a in x): out[h] = {'r': min(1, sum(x.values()))}
    return out

def chart_bb(d, strat):
    """Défense BB du chart : pola et linéaire superposées (une main 3bettée dans une seule stratégie
    passe en call dans l'autre)."""
    out = {}
    for h, x in (d or {}).items():
        pol = sum(f for a, f in x.items() if 'pola' in a); lin = sum(f for a, f in x.items() if 'lin' in a)
        call = sum(f for a, f in x.items() if bucket(a) == 'c')
        mine, other = (pol, lin) if strat == 'pola' else (lin, pol)
        r = pol + lin if mine > 0 else 0
        c = call + (other if mine == 0 else 0)
        if r or c: out[h] = {'r': r, 'c': c}
    return out

def freq(d, weights=None):
    """fréquences r / c d'une range (pondérées par une range de départ, ex. range d'open)"""
    if weights is None: weights = {h: 1 for h in all_hands()}
    tot = sum(N(h) * f for h, f in weights.items())
    r = sum(N(h) * weights.get(h, 0) * x.get('r', 0) for h, x in d.items())
    c = sum(N(h) * weights.get(h, 0) * x.get('c', 0) for h, x in d.items())
    return {'r': r / tot, 'c': c / tot, 'f': 1 - (r + c) / tot} if tot else None

def all_hands():
    out = []
    for i, a in enumerate(RANKS):
        for j, b in enumerate(RANKS):
            out.append(a + b if i == j else (a + b + 's' if i < j else b + a + 'o'))
    return out

# Onglets Opening du chart en couches de profil (actions « vs. aggro », « vs. reg », « vs. fish ») :
# range vs. reg = couches aggro + reg ; la couche fish (mains ouvertes en plus face aux fish) est ignorée.
FISH_LAYER = ('vs. fish', 'vs fish', 'vs. nit', 'vs nit')   # couches exploit hors chart vs. reg

def open_range(d):
    d = {h: {a: f for a, f in x.items() if not a.lower().startswith(FISH_LAYER)} for h, x in (d or {}).items()}
    return {h: sum(x.get(b, 0) for b in ('r',)) for h, x in simple(d).items()}

def references(chart_name):
    gw, ch = load_rm('GTOW.rm'), load_rm(chart_name)
    ref = {'gtow': {}, 'chart': {}, 'chart_hands': {}}
    G, Cc, H = ref['gtow'], ref['chart'], ref['chart_hands']
    gopen = {p: open_range(tab_of(gw, ['Opening', p])) for p in OPENERS}
    copen = {p: open_range(tab_of(ch, ['Opening', p])) for p in OPENERS}
    for p in OPENERS:
        G[f'open|{p}'] = {'r': freq({h: {'r': f} for h, f in gopen[p].items()})['r']}
        Cc[f'open|{p}'] = {'r': freq({h: {'r': f} for h, f in copen[p].items()})['r']}
        H[f'open|{p}'] = {h: {'r': f} for h, f in copen[p].items()}
    for i, o in enumerate(OPENERS):
        for r in ORDER[i + 1:]:
            if r == 'BB':
                g = simple(tab_of(gw, ['Défense BB', f'vs. {o}']))
                c = tab_of(ch, ['3Bet', 'BB', f'vs. {o}'])
                if c:
                    Cc[f'face_open|{o}|BB'] = freq(chart_bb(c, 'pola'))
                    Cc[f'face_open|{o}|BB|lin'] = freq(chart_bb(c, 'lin'))
                    H[f'face_open|{o}|BB'] = chart_bb(c, 'pola')
            else:
                g = simple(tab_of(gw, ['3Bet', r, f'vs. {o}']))
                c = tab_of(ch, ['3Bet', r, f'vs. {o}'])
                if c:
                    Cc[f'face_open|{o}|{r}'] = freq(chart_3b(c)); H[f'face_open|{o}|{r}'] = simple(c)
            if g: G[f'face_open|{o}|{r}'] = freq(g)
            g3 = simple(tab_of(gw, ['Défense vs. 3b', o, f'vs. {r}']))
            if g3: G[f'face_3b|{o}|{r}'] = freq(g3, gopen[o])
            c3 = simple(tab_of(ch, ['Défense 3Bet', o, f'vs. {r}']))
            if c3: Cc[f'face_3b|{o}|{r}'] = freq(c3, copen[o]); H[f'face_3b|{o}|{r}'] = c3
            # 3betteur r face au 4bet de l'ouvreur o
            g4 = simple(tab_of(gw, ['Défense vs. 4b', r, f'vs. {o}']))
            g3r = g if g else None
            if g4 and g3r:
                w = {h: x.get('r', 0) for h, x in g3r.items()}
                G[f'face_4b|{r}|{o}'] = freq(g4, w)
    return ref

# ---------------------------------------------------------------- agrégation
def agg(rows, keyf, who_set):
    out = {}
    for row in rows:
        if row['who'] not in who_set: continue
        k = keyf(row); x = out.setdefault(k, {'n': 0, 'r': 0, 'c': 0})
        x['n'] += row['n']; x['r'] += row.get('r', row.get('open', 0)); x['c'] += row.get('c', 0)
    return {k: {'n': x['n'], 'r': x['r'] / x['n'], 'c': x['c'] / x['n'], 'f': 1 - (x['r'] + x['c']) / x['n']} for k, x in out.items() if x['n']}

WHO = {'field': set(PROFILS), 'reg': {'reg'}, 'passif': {'passif'}, 'fish': {'fish'}, 'nit': {'nit'}, 'hero': {'hero'}}

def collect(data):
    st = {}
    for who, ws in WHO.items():
        st[who] = {}
        for row in data['open']:
            if row['who'] in ws and row['position'] in POS:
                k = f"{row['grp']}|open|{POS[row['position']]}"; x = st[who].setdefault(k, {'n': 0, 'r': 0, 'limp': 0})
                x['n'] += row['n']; x['r'] += row['open']; x['limp'] += row['limp']
        for k, x in list(st[who].items()):
            st[who][k] = {'n': x['n'], 'r': x['r'] / x['n'], 'limp': x['limp'] / x['n']}
        for name, keyf in (('face_open', lambda r: f"{r['grp']}|face_open|{POS.get(r['agg'])}|{POS.get(r['position'])}"),
                           ('face_3b', lambda r: f"{r['grp']}|face_3b|{POS.get(r['position'])}|{POS.get(r['agg'])}"),
                           ('face_4b', lambda r: f"{r['grp']}|face_4b|{POS.get(r['position'])}")):
            st[who].update(agg(data[name], keyf, ws))
    return st

# ---------------------------------------------------------------- rapport
pc = lambda x: '—' if x is None else f'{100 * x:.1f}'
def cell(s, k, field='r'):
    x = s.get(k)
    return '—' if not x else f"{pc(x[field])} ({x['n']})"

def z(p, ref, n):
    v = max(ref * (1 - ref), 1e-4) / n
    return (p - ref) / math.sqrt(v)

def flag(label, p, ref, n, out, what):
    if p is None or ref is None or n < MIN_N: return
    if abs(p - ref) >= MIN_GAP and abs(z(p, ref, n)) >= MIN_Z:
        out.append(f"- **{label}** — {what} : {pc(p)} % contre {pc(ref)} % (n = {n}, écart {100 * (p - ref):+.1f} pts)")

def hand_gaps(rows, key, chart_hands, acts=('r', 'c')):
    out = []
    for row in rows:
        if row['n'] < HAND_MIN_N: continue
        h = row['hand']; ch = chart_hands.get(h, {})
        for a in acts:
            real = row.get(a, 0) / row['n']; want = min(1, ch.get(a, 0))
            if abs(real - want) >= HAND_MIN_GAP:
                out.append((abs(real - want), f"{h} {'raise' if a == 'r' else 'call'} {pc(real)} % au lieu de {pc(want)} % (n = {row['n']})"))
    return [t for _, t in sorted(out, reverse=True)]

def report(info, profils, st, ref, data, grps, prev):
    G, Cc, H = ref['gtow'], ref['chart'], ref['chart_hands']
    L = [f"# Analyse PT4 — {datetime.date.today().isoformat()}", '',
         f"Héros : **{info['hero']}** · {info['mains']} mains 6-max ({info['debut']} → {info['fin']}) · {info['joueurs']} joueurs", '',
         'Profils des vilains (stats sur toute la base, ≥ 50 mains, sinon inconnu ; nit VPIP < 15, fish VPIP ≥ 38 ou VPIP − PFR ≥ 15, '
         'reg VPIP ≤ 32 et PFR ≥ 0,65 × VPIP, passif VPIP ≤ 32 et PFR plus bas) : ' +
         ', '.join(f"{p['who']} {p['joueurs']} joueurs / {p['mains']} mains" for p in sorted(profils, key=lambda p: -p['mains'])), '']
    if prev:
        L += [f"Depuis l'analyse du {prev['date']} : {info['mains'] - prev['info']['mains']:+d} mains.", '']
    flags_field, flags_hero = [], []
    for g in grps:
        if len(grps) > 1: L += [f'## Limite : {g}', '']
        f, rg, fi, hr, ps = st['field'], st['reg'], st['fish'], st['hero'], st['passif']
        L += ['## Opens (RFI %)', '', '| Position | Field | Reg | Passif | Fish | Limp field | GTOW | Chart | Toi |', '|---|---|---|---|---|---|---|---|---|']
        for p in OPENERS:
            k = f'{g}|open|{p}'
            L.append(f"| {p} | {cell(f, k)} | {cell(rg, k)} | {cell(ps, k)} | {cell(fi, k)} | {cell(f, k, 'limp')} | {pc(G[f'open|{p}']['r'])} | {pc(Cc[f'open|{p}']['r'])} | {cell(hr, k)} |")
            if f.get(k): flag(f'Open {p}', f[k]['r'], G[f'open|{p}']['r'], f[k]['n'], flags_field, 'field vs GTOW')
            if hr.get(k): flag(f'Open {p}', hr[k]['r'], Cc[f'open|{p}']['r'], hr[k]['n'], flags_hero, 'toi vs chart')
        # ce qui arrive à un open : tout le monde folde / quelqu'un 3bette / au moins un call (répondants supposés du même profil)
        L += ['', "## Ce qui arrive à ton open (% : tout le monde folde / quelqu'un 3bette / au moins un call)", '',
              '| Ouvreur | Field | Reg | Passif | Fish | GTOW |', '|---|---|---|---|---|---|']
        for i, o in enumerate(OPENERS):
            cells = []
            for s in (f, rg, ps, fi, None):
                pf = p3 = pcl = 1; ok = True
                for r in ORDER[i + 1:]:
                    x = G.get(f'face_open|{o}|{r}') if s is None else s.get(f'{g}|face_open|{o}|{r}')
                    if not x: ok = False; break
                    pf *= x['f']; p3 *= 1 - x['r']; pcl *= 1 - x['c']
                cells.append(f'{pc(pf)} / {pc(1 - p3)} / {pc(1 - pcl)}' if ok else '—')
            L.append(f"| {o} | {' | '.join(cells)} |")
        L += ['', '## Face à un open (relance / call, %)', '',
              '| Spot | Field R / C | Reg R / C | Passif R / C | Fish R / C | GTOW R / C | Chart R / C | Toi R / C |', '|---|---|---|---|---|---|---|---|']
        for i, o in enumerate(OPENERS):
            for r in ORDER[i + 1:]:
                k, rk = f'{g}|face_open|{o}|{r}', f'face_open|{o}|{r}'
                rc = lambda s: '—' if not s.get(k) else f"{pc(s[k]['r'])} / {pc(s[k]['c'])} ({s[k]['n']})"
                gg, cc = G.get(rk), Cc.get(rk)
                cl = '' if r != 'BB' or not Cc.get(rk + '|lin') else f" · lin {pc(Cc[rk + '|lin']['r'])} / {pc(Cc[rk + '|lin']['c'])}"
                L.append(f"| {r} vs {o} | {rc(f)} | {rc(rg)} | {rc(ps)} | {rc(fi)} | {pc(gg and gg['r'])} / {pc(gg and gg['c'])} | "
                         f"{pc(cc and cc['r'])} / {pc(cc and cc['c'])}{cl} | {rc(hr)} |")
                if f.get(k) and gg:
                    flag(f'{r} vs {o}', f[k]['r'], gg['r'], f[k]['n'], flags_field, 'relance du field vs GTOW')
                    flag(f'{r} vs {o}', 1 - f[k]['f'], 1 - gg['f'], f[k]['n'], flags_field, 'continue du field vs GTOW')
                if hr.get(k) and cc:
                    flag(f'{r} vs {o}', hr[k]['r'], cc['r'], hr[k]['n'], flags_hero, 'ta relance vs chart')
                    flag(f'{r} vs {o}', 1 - hr[k]['f'], 1 - cc['f'], hr[k]['n'], flags_hero, 'ta continue vs chart')
        L += ['', '## Ouvreur face au 3bet (fold / call / 4bet, %)', '',
              '| Spot | Field F / C / 4b | Reg F / C / 4b | GTOW F / C / 4b | Chart F / C / 4b | Toi F / C / 4b |', '|---|---|---|---|---|---|']
        for i, o in enumerate(OPENERS):
            for t in ORDER[i + 1:]:
                k, rk = f'{g}|face_3b|{o}|{t}', f'face_3b|{o}|{t}'
                fcr = lambda s: '—' if not s.get(k) else f"{pc(s[k]['f'])} / {pc(s[k]['c'])} / {pc(s[k]['r'])} ({s[k]['n']})"
                gg, cc = G.get(rk), Cc.get(rk)
                tri = lambda x: '—' if not x else f"{pc(x['f'])} / {pc(x['c'])} / {pc(x['r'])}"
                L.append(f"| {o} vs {t} | {fcr(f)} | {fcr(rg)} | {tri(gg)} | {tri(cc)} | {fcr(hr)} |")
                if f.get(k) and gg: flag(f'{o} vs 3bet {t}', f[k]['f'], gg['f'], f[k]['n'], flags_field, 'fold du field au 3bet vs GTOW')
                if hr.get(k) and cc: flag(f'{o} vs 3bet {t}', hr[k]['f'], cc['f'], hr[k]['n'], flags_hero, 'ton fold au 3bet vs chart')
        L += ['', '## 3betteur face au 4bet (fold / call / 5bet, %)', '', '| 3betteur | Field | Reg | GTOW (moy.) | Toi |', '|---|---|---|---|---|']
        for t in ORDER[1:]:
            k = f'{g}|face_4b|{t}'
            gs = [G[x] for x in G if x.startswith(f'face_4b|{t}|')]
            gm = None if not gs else {a: sum(x[a] for x in gs) / len(gs) for a in ('f', 'c', 'r')}
            fcr = lambda s: '—' if not s.get(k) else f"{pc(s[k]['f'])} / {pc(s[k]['c'])} / {pc(s[k]['r'])} ({s[k]['n']})"
            L.append(f"| {t} | {fcr(f)} | {fcr(rg)} | {'—' if not gm else f'{pc(gm['f'])} / {pc(gm['c'])} / {pc(gm['r'])}'} | {fcr(hr)} |")
            if f.get(k) and gm: flag(f'{t} vs 4bet', f[k]['f'], gm['f'], f[k]['n'], flags_field, 'fold du field au 4bet vs GTOW (moyenne)')
    L += ['', '## Écarts significatifs du field (à exploiter)', ''] + (flags_field or ['- aucun écart significatif'])
    L += ['', '## Écarts significatifs entre ton jeu et le chart', ''] + (flags_hero or ['- aucun écart significatif'])
    # adhérence main par main
    L += ['', f'## Mains jouées loin du chart (n ≥ {HAND_MIN_N}, écart ≥ {int(100 * HAND_MIN_GAP)} pts)', '']
    by = {}
    for row in data['hero_open']:
        if row['position'] in POS: by.setdefault(f"open|{POS[row['position']]}", []).append(row)
    for row in data['hero_face_open']:
        if row['position'] in POS and row['agg'] in POS: by.setdefault(f"face_open|{POS[row['agg']]}|{POS[row['position']]}", []).append(row)
    for row in data['hero_face_3b']:
        if row['position'] in POS and row['agg'] in POS: by.setdefault(f"face_3b|{POS[row['position']]}|{POS[row['agg']]}", []).append(row)
    anyg = False
    for k in sorted(by):
        if k not in H: continue
        gaps = hand_gaps(by[k], k, H[k], ('r',) if k.startswith('open') else ('r', 'c'))
        if gaps:
            anyg = True; L.append(f"- **{k.replace('|', ' ')}** : " + ' ; '.join(gaps[:12]))
    if not anyg: L.append('- rien à signaler')
    L += ['', '## Tes résultats par position (bb/100)', '', '| Position | Mains | Réel | EV all-in |', '|---|---|---|---|']
    for row in sorted(data['hero_result'], key=lambda r: ORDER.index(POS[r['position']]) if r['position'] in POS else 9):
        if row['position'] in POS:
            L.append(f"| {POS[row['position']]} | {row['n']} | {100 * row['bb'] / row['n']:+.1f} | {100 * row['bb_ev'] / row['n']:+.1f} |")
    return '\n'.join(L) + '\n'

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--hero'); ap.add_argument('--since', default='1900-01-01'); ap.add_argument('--stakes', default='.')
    ap.add_argument('--par-limite', action='store_true'); ap.add_argument('--chart', default='NL50.rm')
    a = ap.parse_args()
    hero = a.hero or query("""select p.player_name from cash_hand_player_statistics s join player p on p.id_player = s.id_player
                              group by 1 order by count(*) desc limit 1""")[0]['player_name']
    var = {'hero': hero, 'since': a.since, 'stakes': a.stakes, 'parlim': '1' if a.par_limite else '0'}
    data = {k: query(sql, **var) for k, sql in Q.items()}
    info = data.pop('info')[0]; profils = data.pop('profils')
    st = collect(data); ref = references(a.chart)
    grps = sorted({r['grp'] for r in data['open']})
    os.makedirs(OUT_DIR, exist_ok=True)
    snaps = sorted(glob.glob(os.path.join(OUT_DIR, '*', 'stats.json')))
    prev = json.load(open(snaps[-1], encoding='utf-8')) if snaps else None
    today = datetime.date.today().isoformat()
    if prev and prev.get('date') == today: prev = json.load(open(snaps[-2], encoding='utf-8')) if len(snaps) > 1 else None
    md = report(info, profils, st, ref, data, grps, prev)
    d = os.path.join(OUT_DIR, today); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'rapport.md'), 'w', encoding='utf-8').write(md)
    json.dump({'date': today, 'args': vars(a), 'info': info, 'profils': profils, 'stats': st, 'references': {k: v for k, v in ref.items() if k != 'chart_hands'}},
              open(os.path.join(d, 'stats.json'), 'w', encoding='utf-8'), ensure_ascii=False, default=str)
    print(md)
    print(f'Rapport écrit dans {os.path.join(d, "rapport.md")}')

if __name__ == '__main__':
    main()
