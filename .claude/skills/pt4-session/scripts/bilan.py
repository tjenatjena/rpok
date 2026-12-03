"""Bilans de session : analyse-pt4/sessions/bilans.json (une entrée par journée) et js/bilans.js, lu par la page
bilan.html du site (fichier ignoré par git : résultats et numéros de main restent en local).

Entrée d'une journée :
  auto              chiffres écrits par session.py à chaque contrôle (mains, résultat, note et sous-notes, erreurs, stats…)
  ressenti          cool down (feuille PokerDoc33) : variance, jeu, concentration, emotions (sur 10) et notes libres
  questions         questions techniques du débrief : [{spot, main_no, question, reponse, avis}]
  points            points clés du débrief (2 ou 3 phrases)
  objectifs_session objectifs fixés pour la session SUIVANTE : [{texte, mesure?, min?, max?}]
  bilan_objectifs   calculé : objectifs de la session précédente évalués sur celle-ci (atteint / manqué / à évaluer),
                    statut manuel possible via « statuts » : {texte: 'atteint' | 'manqué'}
Racine : objectifs_travail = [{texte, drill?, statut: 'à faire' | 'en cours' | 'fait', depuis}] (objectifs de fond).

Mesures d'objectif : err (taux d'erreurs préflop, %), note, note.pre / note.post / note.disc…, stat:<clé> (ex. stat:tb,
en %), spot:<libellé du bilan> (nombre d'erreurs du spot, ex. « spot:Face à un open »).

Usage : python -I -X utf8 .claude/skills/pt4-session/scripts/bilan.py [--merge FICHIER.json]
  --merge : fusionne un JSON {"date": "AAAA-MM-JJ", "ressenti": {...}, "questions": [...], "points": [...],
            "objectifs_session": [...], "statuts": {...}, "objectifs_travail": [...]} (objectifs_travail remplace la liste)
Sans option : régénère js/bilans.js.
"""
import argparse, json, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
DATA = os.path.join(ROOT, 'analyse-pt4', 'sessions', 'bilans.json')
JS = os.path.join(ROOT, 'js', 'bilans.js')


def load():
    try: return json.load(open(DATA, encoding='utf-8'))
    except (OSError, ValueError): return {'sessions': {}, 'objectifs_travail': []}


def measure(auto, m):
    """Valeur d'une mesure d'objectif dans les chiffres d'une session (None si absente)."""
    if not auto or not m: return None
    if m == 'err': return auto['err']['taux']
    if m == 'note': return auto['note']
    if m.startswith('note.'): return auto['notes'].get(m[5:])
    if m.startswith('stat:'):
        v = auto['stats'].get(m[5:]); return v[0] if v and v[0] is not None else None
    if m.startswith('spot:'): return auto['err']['par_spot'].get(m[5:], 0)
    return None


def evaluate(data):
    """bilan_objectifs de chaque session : objectifs fixés à la session précédente, évalués sur celle-ci."""
    days = sorted(data['sessions'])
    for prev, day in zip(days, days[1:]):
        p, s = data['sessions'][prev], data['sessions'][day]
        manual = s.get('statuts', {})
        out = []
        for o in p.get('objectifs_session', []):
            v = measure(s.get('auto'), o.get('mesure'))
            if o['texte'] in manual: st = manual[o['texte']]
            elif v is None: st = 'à évaluer'
            else: st = 'atteint' if (o.get('min') is None or v >= o['min']) and (o.get('max') is None or v <= o['max']) else 'manqué'
            out.append({'texte': o['texte'], 'statut': st, 'valeur': v})
        s['bilan_objectifs'] = out
    if days: data['sessions'][days[0]].setdefault('bilan_objectifs', [])


def save(data):
    evaluate(data)
    data['sessions'] = dict(sorted(data['sessions'].items()))
    os.makedirs(os.path.dirname(DATA), exist_ok=True)
    json.dump(data, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    with open(JS, 'w', encoding='utf-8', newline='\n') as f:
        f.write('/* Généré par .claude/skills/pt4-session/scripts/bilan.py (ignoré par git : données personnelles). */\n')
        f.write('window.RPOK_BILANS = ' + json.dumps(data, ensure_ascii=False) + ';\n')


def save_auto(day, auto):
    """Chiffres d'une journée (session.py), sans toucher au ressenti, aux questions ni aux objectifs."""
    data = load()
    data['sessions'].setdefault(day, {})['auto'] = auto
    save(data)
    return data


def merge(path):
    m = json.load(open(path, encoding='utf-8'))
    data = load()
    if 'objectifs_travail' in m: data['objectifs_travail'] = m['objectifs_travail']
    if m.get('date'):
        s = data['sessions'].setdefault(m['date'], {})
        for k in ('ressenti', 'questions', 'points', 'objectifs_session', 'statuts'):
            if k in m: s[k] = m[k]
    save(data)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--merge')
    a = ap.parse_args()
    if a.merge: merge(a.merge)
    else: save(load())
    d = load()
    print(f"{len(d['sessions'])} session(s), {len(d['objectifs_travail'])} objectif(s) de travail -> {os.path.relpath(JS, ROOT)}")
