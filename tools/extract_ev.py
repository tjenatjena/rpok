"""Extrait les EV par main des fichiers Range Manager GTO Wizard vers js/ev.js (window.EV).

Usage (depuis la racine du dépôt) : python tools/extract_ev.py

Les `labels` de chaque onglet donnent l'EV de la main (bb) par rapport au fold : EV de la
meilleure action, 0 pour une main mixte indifférente ou foldée. Seules les EV > 0,005 bb sont
gardées (arrondies à 0,01).

Correspondance avec les spots du site :
  NL50GTOWiz.rm  Opening/<héros>               -> open[héros]            (LJ à SB)
                 3Bet/<héros>/vs. <ouvreur>     -> threebet[héros][ouvreur]
                 Défense BB/vs. <ouvreur>       -> threebet[BB][ouvreur]
                 Défense vs. 3b/<héros>/vs. <3betteur> -> vs3bet[héros][3betteur]
  Live_GTO.rm    Opening/UTG, UTG1, UTG2       -> open[UTG…]             (9max live)
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREFLOP = os.path.join(ROOT, 'rm', 'preflop')
OUT = os.path.join(ROOT, 'js', 'ev.js')


def tabs(path):
    """(chemin des dossiers, nom de l'onglet, labels) pour chaque onglet du fichier."""
    with open(path, encoding='utf-8') as f:
        cats = json.load(f)['categories']

    def walk(cid, folders):
        c = cats[cid]
        here = folders + ([c['name']] if cid != 'root' else [])
        for t in c.get('tabList', []):
            tab = c['tabs'][t]
            yield here, tab['name'], tab.get('labels', {})
        for ch in c.get('children', []):
            yield from walk(ch, here)

    yield from walk('root', [])


def evs(labels):
    out = {}
    for hand, v in labels.items():
        try:
            x = round(float(v), 2)
        except ValueError:
            continue
        if x > 0.005:
            out[hand] = x
    return out


def vs(name):
    return name.replace('vs.', '').strip()


ev = {'open': {}, 'threebet': {}, 'vs3bet': {}}
for folders, tab, labels in tabs(os.path.join(PREFLOP, 'NL50GTOWiz.rm')):
    top = folders[0] if folders else ''
    if top == 'Opening':
        ev['open'][tab] = evs(labels)
    elif top == '3Bet':
        ev['threebet'].setdefault(folders[1], {})[vs(tab)] = evs(labels)
    elif top == 'Défense BB':
        ev['threebet'].setdefault('BB', {})[vs(tab)] = evs(labels)
    elif top == 'Défense vs. 3b':
        ev['vs3bet'].setdefault(folders[1], {})[vs(tab)] = evs(labels)
for folders, tab, labels in tabs(os.path.join(PREFLOP, 'Live_GTO.rm')):
    if folders and folders[0] == 'Opening' and tab in ('UTG', 'UTG1', 'UTG2'):
        ev['open'][tab] = evs(labels)

lines = [
    '/* Généré par tools/extract_ev.py depuis rm/preflop/NL50GTOWiz.rm (6-max NL50) et',
    '   rm/preflop/Live_GTO.rm (opens UTG à UTG2, 9-max live) : ne pas modifier à la main.',
    '   EV GTO Wizard de chaque main (bb) par rapport au fold, mains à EV nulle omises.',
    '   open[héros], threebet[héros][ouvreur] (BB = défense BB), vs3bet[héros][3betteur]. */',
    'window.EV = {',
]
for spot in ('open', 'threebet', 'vs3bet'):
    lines.append('  ' + spot + ': {')
    for hero, data in ev[spot].items():
        lines.append('    ' + json.dumps(hero) + ': ' + json.dumps(data, separators=(',', ':')) + ',')
    lines.append('  },')
lines.append('};')
with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(lines) + '\n')
print('js/ev.js :', {k: len(v) for k, v in ev.items()})
