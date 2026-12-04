"""Contrôle préflop d'une journée de jeu (par défaut la veille) : chaque décision préflop du héros dans la base PT4
est comparée aux ranges de référence, main par main.

Références (les mêmes que pt4-ranges/scripts/erreurs.py) : chart vs. reg (rm/preflop/NL50.rm) pour l'open,
le 3bet / la défense BB et la défense vs 3bet ; GTO Wizard NL50 pour la défense vs 4bet ; site (js/ranges.js) pour le
squeeze (gto) et l'iso (profil 5-28, ou 0-50 face à un limpeur fish ; hors BB). Verdict selon la fréquence de l'action jouée dans la référence :
100 % = juste, entre 0 et 100 % = mixte (juste), 0 % = erreur. Coût d'un fold à tort = EV GTO Wizard de la main
(js/ev.js : open, 3bet / défense BB, défense vs 3bet) ; le coût d'une main jouée à tort n'est pas connu.

Journée = de 6 h à 6 h (heure locale), pour garder une session de nuit entière. Les heures PT4 sont lues en UTC.
Sans main ce jour-là, la dernière journée jouée est contrôlée (et le rapport le dit).

Usage : python -I -X utf8 .claude/skills/pt4-session/scripts/session.py [--date AAAA-MM-JJ] [--tz Europe/Paris] [--hero PSEUDO]
Sortie : analyse-pt4/sessions/AAAA-MM-JJ.md (dossier non versionné) + affichage.
"""
import argparse, datetime, json, os, re, subprocess, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pt4-ranges', 'scripts'))
import analyse as A
import erreurs as E
sys.path.insert(0, os.path.dirname(__file__))
import quality as QL
import bilan as BL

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
       s.amt_before / s.amt_bb hero_stack, s.amt_bb bb,
       (select o.flg_p_squeeze from s o where o.id_hand = s.id_hand and o.position = s.val_p_raise_aggressor_pos and o.who <> 'hero' limit 1) agg_sq,
       (select o.amt_before / o.amt_bb from s o where o.id_hand = s.id_hand and o.position = s.val_p_raise_aggressor_pos and o.who <> 'hero' limit 1) agg_stack,
       (select o.amt_before / o.amt_bb from s o where o.id_hand = s.id_hand and o.flg_p_limp and o.who <> 'hero' limit 1) limp_stack,
       (select count(*) from s o where o.id_hand = s.id_hand and o.flg_p_limp and o.who <> 'hero') n_limp,
       (select count(*) from s o where o.id_hand = s.id_hand and o.flg_blind_db and o.who <> 'hero'
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            < (case s.position when 9 then 8 when 8 then 9 else 7 - s.position end)) n_post_before,
       (select count(*) from s o where o.id_hand = s.id_hand and o.flg_p_ccall and o.who <> 'hero'
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            < (case s.position when 9 then 8 when 8 then 9 else 7 - s.position end)
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            > (case s.val_p_raise_aggressor_pos when 9 then 8 when 8 then 9 else 7 - s.val_p_raise_aggressor_pos end)) n_ccall_before,
       (select o.position from s o where o.id_hand = s.id_hand and o.flg_p_ccall and o.who <> 'hero'
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            < (case s.position when 9 then 8 when 8 then 9 else 7 - s.position end)
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            > (case s.val_p_raise_aggressor_pos when 9 then 8 when 8 then 9 else 7 - s.val_p_raise_aggressor_pos end)
          limit 1) caller_pos,
       (select count(*) from s o where o.id_hand = s.id_hand and o.cnt_p_call > 0 and o.who <> 'hero'
          and (case o.position when 9 then 8 when 8 then 9 else 7 - o.position end)
            > (case s.val_p_raise_aggressor_pos when 9 then 8 when 8 then 9 else 7 - s.val_p_raise_aggressor_pos end)) n_call_after_agg,
       (select count(*) from s o where o.id_hand = s.id_hand and o.flg_blind_db and o.who <> 'hero') n_post,
       (select count(*) from s o where o.id_hand = s.id_hand and o.cnt_p_call > 0 and o.who <> 'hero'
          and o.position <> s.val_p_raise_aggressor_pos) n_call_others,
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


def squeeze_refs():
    """Squeeze du site (profil gto) par (héros, ouvreur, caller) : la position du caller compte (ex. BB vs CO + BU
    n'est pas BB vs CO + SB). Un trio absent du site n'a pas de référence."""
    js = ("global.window={};require('./js/ranges.js');const S=window.RANGES.squeeze;const o={};"
          "for(const h in S)for(const op in S[h])for(const c in S[h][op]){const g=S[h][op][c].gto;if(g)o[h+'|'+op+'|'+c]=g.actions}"
          "console.log(JSON.stringify(o))")
    raw = json.loads(subprocess.run(['node', '-e', js], cwd=A.ROOT, capture_output=True, text=True, encoding='utf-8', check=True).stdout)
    return {tuple(k.split('|')): E.chart_from_site(acts, {'squeeze'}, {'call'}) for k, acts in raw.items()}


def decisions(x):
    """Décisions préflop du héros dans une main : (spot, vilain ou None, action 'r' / 'c' / 'f' / 'limp')."""
    # n_limp : limpers de la main (hors héros). cnt_p_face_limpers ne suffit pas : PT4 le met à 0 pour un joueur
    # qui fait face à une relance (ex. BB face à limp + iso du BU, qui passait pour une défense BB vs open).
    out, agg, limped = [], x['agg'], (x['n_limp'] or 0) > 0
    if t(x['flg_p_open_opp']):
        # une blinde postée hors position (flg_blind_db) est une BB de plus, vivante : pot et range d'open différents
        out.append(('open_post' if x['n_post'] else 'open', None, 'r' if t(x['flg_p_open']) else 'limp' if t(x['flg_p_limp']) else 'f'))
    if t(x['flg_p_3bet_opp']) and not t(x['flg_p_squeeze_opp']) and x['cnt_p_face_limpers'] == 0 and agg in OPENERS and not t(x['flg_p_first_raise']):
        act = 'r' if t(x['flg_p_3bet']) else 'c' if x['cnt_p_call'] > 0 else 'f'
        out.append(('face_iso', None, act) if limped else ('face_open', POS.get(agg), act))   # face à un iso : sans référence
    if t(x['flg_p_squeeze_opp']) and x['cnt_p_face_limpers'] == 0 and not limped:
        # références squeeze : un seul caller ; deux ou plus = multiway, sans référence
        out.append(('squeeze_multi' if (x['n_ccall_before'] or 0) > 1 else 'squeeze', POS.get(agg), 'r' if t(x['flg_p_squeeze']) else 'c' if x['cnt_p_call'] > 0 else 'f'))
    if x['cnt_p_face_limpers'] == 1 and not t(x['flg_p_face_raise']) and x['position'] != 8:
        # une BB postée hors position, parlant avant le héros, est un limper de plus (iso multiway : sans référence)
        out.append(('iso_multi' if x['n_post_before'] else 'iso', None, 'r' if t(x['flg_p_first_raise']) else 'c' if x['cnt_p_call'] > 0 else 'f'))
    if t(x['flg_p_first_raise']) and t(x['flg_p_3bet_def_opp']) and x['cnt_p_face_limpers'] == 0 and not limped:
        a = x['enum_p_3bet_action']
        act = {'R': 'r', 'C': 'c'}.get(a, 'f')
        # 3bet après un cold call = squeeze sur l'open du héros (multiway) : sans référence
        # 3bet payé par un autre joueur avant le héros (il parle entre le 3betteur et le héros) : multiway, sans référence
        out.append(('face_sqz', None, act) if t(x['agg_sq']) else ('face_3b_multi', None, act) if x['n_call_after_agg']
                   else ('face_3b', POS.get(agg), act))
    if t(x['flg_p_3bet']) and t(x['flg_p_4bet_def_opp']) and not limped:
        a = x['enum_p_4bet_action']
        # un autre joueur a payé (le 3bet du héros, ou l'open avant lui) : 4bet multiway, sans référence (GTOW heads-up)
        out.append(('face_4b_multi' if x['n_call_others'] else 'face_4b', POS.get(agg), {'R': 'r', 'C': 'c'}.get(a, 'f')))
    return out


def eff_stack(x, spot):
    """Tapis effectif (bb) du héros contre le vilain du spot : relanceur (open, 3bet, 4bet, squeeze) ou limpeur (iso) ;
    sur l'open, valeur PT4 (plus gros tapis encore à parler)."""
    v = x['limp_stack'] if spot == 'iso' else None if spot == 'open' else x['agg_stack']
    if v is None or x['hero_stack'] is None: return x['stack']
    return min(x['hero_stack'], v)


SEAT_RE = re.compile(r'^Seat (\d+): (.+?) \(\s*[€$£]?\s*([\d.,]+)\s*[€$£]?(?: in chips)?\)(.*)$')
MONEY_RE = re.compile(r'[€$£]\s?(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s?[€$£]')
POST_RE = re.compile(r'^(?:\d\d:\d\d:\d\d - )?(.+?):? [Pp]osts? (small blind|big blind|SB|BB)\b')
CARD_RE = re.compile(r'\b([HDCS])(10|[2-9TJQKA])\b')            # cartes iPoker : H10, CK…
START_RE = re.compile(r'^\*\*\* ?(ANTE/BLINDS|Blinds and button|HOLE CARDS|Hole cards|PRE-?FLOP|Preflop)', re.I)
END_RE = re.compile(r'^\*\*\* ?SUMMARY', re.I)
SKIP_RE = re.compile(r'^(Dealt in |Table Info|Uncalled|Main pot|Player Info)')
LATE = ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO', 'BU']   # positions avant les blindes, la dernière au bouton


def hand_detail(history, hero, bb):
    """Historique lisible pour le rapport (Winamax, Unibet, PokerStars, Betclic, iPoker) : pseudos remplacés par la
    position (héros marqué), montants en bb, cartes normalisées. None si le format n'est pas reconnu."""
    lines = [ln.strip() for ln in history.replace('\r', '').split('\n')]
    seats, button, hero_name = {}, None, None
    for ln in lines:                       # sièges : avant le résumé de fin de main
        if END_RE.match(ln): break
        m = SEAT_RE.match(ln)
        if m:
            n, extra = m.group(2), m.group(4)
            seats[int(m.group(1))] = (n, float(m.group(3).replace(',', '.')))
            if 'DEALER' in extra or 'BTN' in extra: button = int(m.group(1))
            if 'Hero' in extra: hero_name = n
        b = re.search(r'Seat #(\d+) is the button', ln)
        if b: button = int(b.group(1))
        b = re.match(r'^(.+) has the button$', ln)
        if b: button = next((k for k, v in seats.items() if v[0] == b.group(1)), button)
    if not hero_name:
        d = next((re.match(r'^Dealt to (.+?) \[', ln) for ln in lines if re.match(r'^Dealt to .+? \[', ln)), None)
        hero_name = d.group(1) if d else None
    posts = [(m.group(1), m.group(2)) for m in (POST_RE.match(ln) for ln in lines if 'out of position' not in ln) if m]
    sb = next((n for n, k in posts if k in ('small blind', 'SB')), None)
    bbp = next((n for n, k in posts if k in ('big blind', 'BB')), None)
    if not seats or button is None or bbp is None: return None
    body = [ln for ln in lines if not ln.startswith('Seat ')]
    seats = {k: v for k, v in seats.items() if any(v[0] + ' ' in ln or v[0] + ':' in ln for ln in body)}   # sans les absents
    order = sorted(seats)                  # sens horaire, en partant du siège après le bouton
    names = [seats[s][0] for s in [s for s in order if s > button] + [s for s in order if s <= button]]
    first = sb if sb in names else bbp
    if first not in names: return None
    i = names.index(first); names = names[i:] + names[:i]
    blinds = ['SB', 'BB'] if first == sb else ['BB']
    rest = names[len(blinds):]
    pos = dict(zip(names, blinds + (LATE[-len(rest):] if rest else [])))
    label = {n: (f'Héros ({p})' if n == hero_name else p) for n, p in pos.items()}
    stacks = {n: st for n, st in seats.values()}
    def cards(m): return '[' + CARD_RE.sub(lambda c: ('T' if c.group(2) == '10' else c.group(2)) + c.group(1).lower(), m.group(1)) + ']'
    def money(m):
        v = float((m.group(1) or m.group(2)).replace(',', '.')); return f'{v / bb:.1f} bb'
    def clean(s):
        s = re.sub(r'^\d\d:\d\d:\d\d - ', '', s)
        s = re.sub(r'\[([^\]]*)\]', cards, s)
        for n in sorted(label, key=len, reverse=True): s = s.replace(n, label[n])
        return MONEY_RE.sub(money, s)
    out = ['Tapis : ' + ' · '.join(f"{label[n]} {stacks[n] / bb:.0f}" for n in names if n in label)]
    started = False
    for ln in lines:
        if END_RE.match(ln): break
        if START_RE.match(ln): started = True
        if not started or not ln or SKIP_RE.match(ln): continue
        if ln.startswith('Dealt to ') and not (hero_name and ln.startswith(f'Dealt to {hero_name} [')): continue
        out.append(clean(ln))
    return out


TAG = 'Débrief Claudie'


def tag_hands(ids):
    """Seule écriture du script (option --tag) : crée le tag de main TAG dans PT4 s'il n'existe pas, puis l'ajoute aux mains
    données. Ajout seulement : les tags déjà posés ne sont ni modifiés ni retirés, une main déjà taguée n'est pas doublée."""
    arr = ','.join(str(int(i)) for i in ids)
    lit = "'" + TAG.replace("'", "''") + "'"   # en littéral : psql -v transmet l'accent dans l'encodage Windows
    r = A.query(f"""SET client_encoding = 'UTF8';
BEGIN;
LOCK TABLE lookup_tags IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO lookup_tags (id_tag, enum_type, tag, icon)
  SELECT (SELECT coalesce(max(id_tag), 0) + 1 FROM lookup_tags), 'H', {lit}, 'tag_orange.png'
  WHERE NOT EXISTS (SELECT 1 FROM lookup_tags WHERE enum_type = 'H' AND tag = {lit});
INSERT INTO tags (id_x, enum_type, flg_tournament, id_tag, flg_auto)
  SELECT h, 'H', false, t.id_tag, false FROM unnest(array[{arr}]::int[]) h, lookup_tags t
  WHERE t.enum_type = 'H' AND t.tag = {lit}
    AND NOT EXISTS (SELECT 1 FROM tags x WHERE x.id_x = h AND x.enum_type = 'H' AND x.id_tag = t.id_tag AND NOT coalesce(x.flg_tournament, false));
COMMIT;
SELECT t.id_tag, count(x.id_x) n FROM lookup_tags t LEFT JOIN tags x ON x.id_tag = t.id_tag AND x.enum_type = 'H' AND x.id_x = ANY(array[{arr}]::int[])
  WHERE t.enum_type = 'H' AND t.tag = {lit} GROUP BY 1;""")
    return r[0] if r else None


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
    ap.add_argument('--tag', action='store_true', help=f'ajoute le tag de main « {TAG} » aux mains relevées dans PT4 (écriture)')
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
    SQZ = squeeze_refs()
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
    ctx_end = len(L)
    stats, errors, mixed, skipped = {}, [], 0, {'tapis court': 0, 'spot non couvert': 0}
    checks = []   # [indice de la main, erreur ?] pour chaque décision contrôlée (discipline, quality.py)
    for i, x in enumerate(rows):
        pos = POS.get(x['position'])
        if not pos: continue
        fish_blinds = 'fish' in (x['blinds_prof'] or '')
        for spot, vil, act in decisions(x):
            ref = refs.get((spot, pos, vil))
            if spot == 'squeeze':
                caller = POS.get(x['caller_pos'])
                ref = SQZ.get((pos, vil, caller)); vil = f'{vil} + {caller}'
            iso_note = ''
            if spot == 'iso' and x['limp_prof'] == 'fish' and pos in ISO_FISH:
                ref, iso_note = ISO_FISH[pos], 'référence iso = profil 0-50 (limpeur fish)'
            if ref is None or (spot != 'open' and spot != 'iso' and not vil): skipped['spot non couvert'] += 1; continue
            eff = eff_stack(x, spot)
            if eff is not None and eff < SHORT: skipped['tapis court'] += 1; continue
            hr = dict({'r': 0, 'c': 0}, **ref.get(x['hand'], {}))
            if ref and next(iter(ref.values()), {}).get('fishcall'): hr['fishcall'] = True
            if ref and next(iter(ref.values()), {}).get('union'): hr['union'] = True
            f, note = verdict(hr, act, fish_blinds)
            st = stats.setdefault(spot, [0, 0, 0]); st[0] += 1
            checks.append([i, f <= 0])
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
            errors.append(dict(x=x, spot=spot, pos=pos, vil=vil, act=act, ref=hr, cost=cost, vprof=vprof, note=note, eff=eff))
    tot = sum(v[0] for v in stats.values()); nerr = sum(v[2] for v in stats.values())
    qres = QL.section(A, var, rows, checks, nerr, tot, BL.load()['sessions'], day.isoformat())
    big = qres['big'] if qres else []
    if qres: L[ctx_end:ctx_end] = qres['lines']
    L += ['## Bilan préflop', '', '| Spot | Décisions | Mixtes | Erreurs | Drill |', '|---|---|---|---|---|']
    for spot in LABEL:
        if spot in stats:
            n, m, e = stats[spot]; L.append(f'| {LABEL[spot]} | {n} | {m} | {e} | {DRILL[spot]} |')
    L += [f'| **Total** | {tot} | {mixed} | **{nerr}** ({100 * nerr / tot:.1f} %) | |' if tot else '| Total | 0 | | | |', '']
    ign = ', '.join(f'{v} {k}' for k, v in skipped.items() if v)
    if ign: L += [f'Décisions ignorées : {ign} (tapis effectif < {SHORT} bb, ou spot sans référence : multiway, limp-raise, 5-max sans équivalent…).', '']
    costs = [e['cost'] for e in errors if e['cost']]
    if costs: L += [f'EV GTO perdue en folds à tort : {sum(costs):.2f} bb (le coût des mains jouées à tort n\'est pas chiffré).', '']
    if errors:
        L += ['## Erreurs', '', '| Heure | Main n° | Limite | Spot | Main | Joué | Référence | Vilain | Tapis eff. | Coût fold (EV GTO) | Résultat | Note |',
              '|---|---|---|---|---|---|---|---|---|---|---|---|']
        order = list(LABEL)
        for e in sorted(errors, key=lambda e: (order.index(e['spot']), e['pos'], -(e['cost'] or 0))):
            x = e['x']; a_, b_ = ACTNAME[e['spot']]
            played = {'r': a_, 'c': b_, 'f': 'fold', 'limp': 'limp'}[e['act']]
            spotn = f"{e['pos']} {LABEL[e['spot']].lower()}" + (f" vs {e['vil']}" if e['vil'] else '')
            if x['cnt_players'] == 5: spotn += ' (5 joueurs)'
            cost = '—' if e['cost'] is None else f"{e['cost']:+.2f} bb"
            effs = '—' if e['eff'] is None else f"{e['eff']:.0f} bb"
            L.append(f"| {x['heure']} | [{x['hand_no']}](#m{x['hand_no']}) | {x['limit_name']} | {spotn} | {x['hand']} | {played} | {fmt_ref(e['ref'], e['spot'])} | "
                     f"{PROF.get(e['vprof'], e['vprof'])} | {effs} | {cost} | {x['won']:+.1f} bb | {e['note']} |")
        L.append('')
        rep = {}
        for e in errors: k = (e['pos'], e['spot'], e['vil']); rep[k] = rep.get(k, 0) + 1
        top = sorted(rep.items(), key=lambda kv: -kv[1])[:3]
        L += ['## À travailler', ''] + [f"- {p} {LABEL[s].lower()}{' vs ' + v if v else ''} : {n} erreur(s) → drill « {DRILL[s]} » en verrouillant le héros {p}" + (f' et le vilain {v}' if v else '') for (p, s, v), n in top] + ['']
    else:
        L += ['Aucune erreur préflop : toutes les décisions contrôlées suivent la référence (ou une fréquence mixte).', '']
    L += ['Références : chart vs. reg (open, 3bet, défense BB, défense vs 3bet), GTO Wizard NL50 (défense vs 4bet), site gto (squeeze), '
          'site profil 5-28 (iso, hors BB ; profil 0-50 face à un limpeur fish). 3bet IP / SB : call seulement avec un fish en blinde. Un écart volontaire contre un fish ou un nit '
          'n\'est pas forcément une erreur : regarder la colonne Vilain.', '']
    # historique de chaque main relevée (erreurs préflop, gros pots perdus), anonymisé, montants en bb ; une entrée par main
    err_ids = {e['x']['id_hand'] for e in errors}
    items = [('err', e['x'], e) for e in errors]
    seen = set()
    for x in big:
        if x['id_hand'] not in err_ids and x['id_hand'] not in seen: items.append(('big', x, None)); seen.add(x['id_hand'])
    big_ids = {x['id_hand'] for x in big}
    if items:
        ids = sorted({x['id_hand'] for _, x, _ in items})
        hist = {r['id_hand']: r['history'] for r in A.query(
            f"select id_hand, history from cash_hand_histories where id_hand in ({','.join(str(int(i)) for i in ids)})")}
        L += ['## Détail des mains', '']
        done = set()
        for kind, x, e in sorted(items, key=lambda it: it[1]['heure'] if it[1]['heure'] >= f'{CUTOFF:02d}' else '~' + it[1]['heure']):
            if x['id_hand'] in done: continue    # deux erreurs dans la même main : une seule entrée
            done.add(x['id_hand'])
            lost = f" · gros pot perdu ({x['won']:+.1f} bb, EV {x['ev']:+.1f} bb)" if x['id_hand'] in big_ids else ''
            if kind == 'err':
                a_, b_ = ACTNAME[e['spot']]
                played = {'r': a_, 'c': b_, 'f': 'fold', 'limp': 'limp'}[e['act']]
                title = (f"### {x['heure']} · {e['pos']} {LABEL[e['spot']].lower()}{' vs ' + e['vil'] if e['vil'] else ''} · {x['hand']} → {played} "
                         f"(référence : {fmt_ref(e['ref'], e['spot'])}){lost}")
            else:
                title = f"### {x['heure']} · {POS.get(x['position'], '?')} · {x['hand']}{lost}"
            L += [f"<a id=\"m{x['hand_no']}\"></a>", '', title, '',
                  f"Main n° {x['hand_no']} · {x['limit_name']} · table {x['table_name']}", '']
            det = hand_detail(hist.get(x['id_hand'], ''), hero, float(x['bb']))
            L += (['```'] + det + ['```'] if det else ['_Historique non lisible (format de room non géré)._']) + ['']
    if a.tag and errors:
        ids = sorted({e['x']['id_hand'] for e in errors})
        before = A.query(f"select x.id_x, string_agg(t.tag, ', ') tags from tags x join lookup_tags t on t.id_tag = x.id_tag "
                         f"where x.enum_type = 'H' and x.id_x in ({','.join(str(int(i)) for i in ids)}) group by 1")
        res = tag_hands(ids)
        L += [f"Tag PT4 « {TAG} » (id {res['id_tag']}) : {res['n']} main(s) sur {len(ids)} taguée(s)"
              + (f" ; tags déjà présents conservés : {len(before)} main(s)" if before else '') + '.', '']
    if qres:   # chiffres de la journée pour la page bilan.html (bilans.json -> js/bilans.js)
        def err_item(e):
            x = e['x']; a_, b_ = ACTNAME[e['spot']]
            return {'heure': x['heure'], 'main_no': str(x['hand_no']), 'spot': f"{e['pos']} {LABEL[e['spot']].lower()}"
                    + (f" vs {e['vil']}" if e['vil'] else ''), 'main': x['hand'],
                    'joue': {'r': a_, 'c': b_, 'f': 'fold', 'limp': 'limp'}[e['act']], 'ref': fmt_ref(e['ref'], e['spot']),
                    'vilain': PROF.get(e['vprof'], e['vprof']), 'cout': e['cost']}
        BL.save_auto(day.isoformat(), {
            'debut': rows[0]['heure'], 'fin': rows[-1]['heure'], 'mains': hands, 'tables': tables, 'limites': stakes,
            'won': qres['won'], 'ev': qres['ev'], 'note': qres['note'], 'notes': qres['parts'], 'stats': qres['stats'],
            'base': qres['base'],
            'err': {'taux': round(100 * nerr / tot, 1) if tot else 0, 'n': nerr, 'tot': tot,
                    'par_spot': {LABEL[s]: v[2] for s, v in stats.items()}},
            'erreurs': [err_item(e) for e in sorted(errors, key=lambda e: e['x']['heure'] if e['x']['heure'] >= f'{CUTOFF:02d}' else '~' + e['x']['heure'])],
            'gros_pots': [{'heure': x['heure'], 'main_no': str(x['hand_no']), 'pos': POS.get(x['position'], '?'), 'main': x['hand'],
                           'won': round(x['won'], 1), 'ev': round(x['ev'], 1)} for x in big]})
    md = '\n'.join(L) + '\n'
    d = os.path.join(A.OUT_DIR, 'sessions'); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, f'{day.isoformat()}.md'), 'w', encoding='utf-8').write(md)
    print(md)


if __name__ == '__main__':
    main()
