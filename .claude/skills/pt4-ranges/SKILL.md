---
name: pt4-ranges
description: Analyse la base PokerTracker 4 locale (PostgreSQL) pour comparer le field, GTO Wizard NL50, le chart vs. reg et le jeu réel du héros, spot par spot, puis proposer des modifications des ranges préflop 6-max. À utiliser quand l'utilisateur veut analyser ses mains / sa base PT4 / ses stats, trouver les leaks du field ou les siens, ou ajuster ses ranges avec ses données.
---

# Ajuster les ranges avec la base PT4

Plus la base grossit, plus les écarts deviennent fiables : relancer l'analyse régulièrement et comparer avec la précédente.

## 1. Lancer l'analyse

```
python -I -X utf8 .claude/skills/pt4-ranges/scripts/analyse.py [--since AAAA-MM-JJ] [--stakes REGEX] [--par-limite] [--hero PSEUDO]
```

- Connexion : PostgreSQL local de PT4 (`localhost:5432`, base `PT4 DB`, utilisateur `postgres`, mot de passe par défaut de l'installateur PT4). Variables `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PT4_DB` pour changer. Lecture seule : uniquement des `SELECT`, ne jamais écrire dans la base.
- Héros : le joueur qui a le plus de mains (sinon `--hero`). Tables 6-max pleines seulement (`cnt_players = 6`).
- `--stakes` filtre les limites (regex sur le nom PT4, ex. `0\.10|0\.25`), `--since` les mains récentes, `--par-limite` sépare les limites. Par défaut tout est agrégé : préciser à l'utilisateur que le field de NL2–NL10 n'est pas celui de NL50.
- Sortie : `analyse-pt4/AAAA-MM-JJ/rapport.md` + `stats.json` (dossier non versionné : il contient le pseudo du héros). Durée ~30 s.

Le rapport contient, pour chaque spot, le field (tous les vilains, puis Reg / Fish), GTO Wizard (`rm/preflop/GTOW.rm`), le chart (`rm/preflop/NL50.rm`) et le héros :
- opens (RFI) et limp du field par position ;
- face à un open sans caller : relance / call par couple ouvreur × répondant ;
- ouvreur face au 3bet : fold / call / 4bet ; 3betteur face au 4bet ;
- écarts significatifs du field vs GTOW (n ≥ 150, écart ≥ 2 pts, |z| ≥ 2,5) et du héros vs chart ;
- mains jouées loin du chart (n ≥ 8 par main, écart ≥ 40 pts) ;
- bb/100 du héros par position (réel et EV all-in).

Conventions du chart reprises par le script : 3bet IP / SB comptés « sans fish » (une main 3bettée = 3bet + call, le call seul = cold call avec fish en blinde, donc fold) ; défense BB lue en stratégie pola (et linéaire à côté) : une main 3bettée dans une seule stratégie passe en call dans l'autre. Profils des vilains (stats sur toute la base, à partir de 50 mains, sinon inconnu) : nit = VPIP < 15 %, fish = VPIP ≥ 38 % ou VPIP − PFR ≥ 15 pts, reg = VPIP ≤ 32 % et PFR ≥ 0,65 × VPIP, passif = VPIP ≤ 32 % et PFR plus bas (weak-tight, profil « vs. passif » de Kill Tilt). Seuils dans la requête `BASE` du script. La section « Ce qui arrive à ton open » combine les répondants d'un même profil : % où tout le monde folde, où quelqu'un 3bette, où au moins un joueur paie — c'est la base pour régler les opens par profil.

Visualiser ses opens réels : `python -I -X utf8 .claude/skills/pt4-ranges/scripts/opens_ev.py [--stakes REGEX] [--since AAAA-MM-JJ]` écrit `analyse-pt4/PT4 opens EV.rm` (un onglet par position, fréquence = fréquence d'open réelle, couleur = tranche d'EV par open, label = EV en bb par open, bordure grise sous 10 opens) et un dossier « Par famille » (chaque main prend l'EV de sa famille — paires, Axs, Kxs, connecteurs suited, broadways offsuit… —, marge d'erreur à 95 % de chaque famille dans la description, bordure grise au-delà de ± 2 bb). Par défaut : NL10 et plus ; `--stakes . --out "PT4 opens EV (toutes limites).rm"` pour toute la base. Avec 16 familles × 5 positions, quelques écarts « significatifs » sont dus au hasard : ne retenir que les signaux qui se répètent (plusieurs positions, NL10+ et toutes limites).

Borders des opens : `python -I -X utf8 .claude/skills/pt4-ranges/scripts/borders.py [--profil field|reg] [--stakes-field REGEX] [--stakes-hero REGEX]` écrit `analyse-pt4/AAAA-MM-JJ/borders.md` et `borders.json`. Pour LJ à SB : (1) borders = mains où GTO Wizard et Kill Tilt vs. reg (couches « Vs aggro » + « Stratégie de base ») divergent, mains mixtes chez GTOW, couches KT vs fish / vs nit, mains mixtes du chart ; (2) % visé = modèle d'une main marginale (1,5 × fold de tout le monde − 2,5 × 3bet + calls × valeur postflop déduite de l'EV GTOW) rejoué avec les réactions du field (NL10+ par défaut, profil field ou regs), sur une échelle d'EV où une main mixte vaut −0,1 + 0,2 × sa fréquence GTOW ; (3) tri des borders par EV du modèle + bonus KT + écart de tes résultats (toutes limites, ajusté all-in) à l'EV GTO, mis en commun avec les mains voisines de la grille et rétréci selon l'échantillon ; (4) range rendue linéaire (kicker : 87s ≥ 86s ; même écart : 98s ≥ 87s ≥ 76s ; suited ≥ offsuit ; paires ; As roue A2-A5 à part) et emboîtée LJ ⊂ HJ ⊂ CO ⊂ BU. Ne jamais ajuster par grandes familles de mains (connecteurs, « autres suited »…) : elles traversent la grille et cassent la linéarité.

Inventaire de ses erreurs préflop : `python -I -X utf8 .claude/skills/pt4-ranges/scripts/erreurs.py [--stakes REGEX] [--since AAAA-MM-JJ]` (toutes limites par défaut) écrit `analyse-pt4/AAAA-MM-JJ/erreurs.md` : par position et par spot (open, 3bet / défense BB, défense vs 3bet, défense vs 4bet vs GTO Wizard, squeeze vs site gto, iso vs profil 5-28), mains jouées ou foldées en trop et relance / call inversés, avec le coût mesuré des mains que la référence ne joue jamais. Les références sont les charts actuels : une main ajoutée récemment au chart ressort en « folde en trop » sur l'historique.

## 2. Lire le rapport

- Taille d'échantillon d'abord : une fréquence sur moins de 500 situations n'appuie qu'une petite retouche ; une main isolée (adhérence) n'est qu'un signal, jamais une preuve théorique.
- Pour les ranges vs. reg, s'appuyer sur la colonne **Reg** ; la colonne **Fish** sert aux profils fish ; **Field** = ce qu'on rencontre réellement à la table.
- GTO Wizard Simplified n'a pas de cold call : un call du field face à un open est toujours un écart par rapport à GTOW.
- Les bb/100 par position ne servent que de contexte (variance énorme sous ~50 000 mains par position).

## 3. Traduire les leaks en ajustements

| Leak constaté (n suffisant) | Ajustement |
|---|---|
| Le field 3bette moins que GTOW face à une position | Ouvrir plus large depuis cette position, avec des mains jouables (suited, paires) ; sa range de 3bet est plus forte : moins de 4bet light face à elle |
| Beaucoup de cold calls / flats (pots multiway) | Privilégier suited et paires, éviter les offsuit dominées ; 3bet plus linéaire (value) face aux opens |
| La BB continue plus que GTOW | Moins de vols avec des mains poubelles (surtout SB / BU offsuit), plus de value postflop |
| Fold au 3bet du field < GTOW | 3bet linéaire / value, moins de bluffs offsuit sans jouabilité |
| Fold au 3bet du field > GTOW | Plus de 3bet bluff (suited avec bloqueur As) |
| Fold au 4bet du field < GTOW | 4bet value plus large, moins de 4bet light |
| Le field ouvre plus large que GTOW depuis une position | Défendre / 3better plus large contre elle, surtout en value |
| Le héros s'écarte du chart | Soit le chart doit suivre (écart voulu et rentable), soit c'est à travailler au drill (mode et spot correspondants sur le site) : poser la question à l'utilisateur |

Pour choisir les combos : fréquences et EV de GTO Wizard (`labels` des onglets de `GTOW.rm`), couches Kill Tilt (`Masterclass KT 2026.rm`, non versionné), et les préférences de l'utilisateur : ranges faciles à retenir (bordures nettes, ex. « A2–A4 puis K5–K7 »), couverture de board, bluffs As progressifs selon la position, mains EV 0 laissées à son choix.

## 4. Proposer, puis appliquer seulement après validation

- Proposition par spot : la stat qui la justifie (valeur, n, référence), le changement, le % de range avant → après, les combos ajoutés / retirés et pourquoi. Ne rien modifier sans accord.
- Appliquer dans `rm/preflop/NL50.rm` par script Python (JSON minifié `separators=(',', ':')`, `ensure_ascii=False`, UTF-8 sans BOM, `newline=''`), après une sauvegarde dans le scratchpad. Demander à l'utilisateur de fermer le fichier dans Range Manager avant (Range Manager réécrit sa version en mémoire et a déjà écrasé des modifications) et de le recharger après.
- Vérifier ensuite : aucune main au-dessus de 100 %, opens emboîtés LJ ⊂ HJ ⊂ CO ⊂ BU, défense vs 3bet incluse dans la range d'open, noms d'actions avec sizing intacts.
- Opens en couches de profil : un onglet Opening de `NL50.rm` peut avoir les actions « vs. aggro » / « vs. reg » / « vs. fish » (couches emboîtées, faites par l'utilisateur selon l'EV GTOW de chaque main ; LJ à SB depuis le 18/12/2026). Les scripts (`analyse.open_range`, donc `analyse.py`, `borders.py`, `erreurs.py` et le débrief `pt4-session`) lisent la range vs. reg = aggro + reg et ignorent la couche fish ; `port_site.py` écrit aussi les profils `aggro` (couche aggro) et `fish` (les trois) de l'open du site. Un onglet qui n'a que « vs. reg » est une range simple.
- Le site (`js/ranges.js`) n'est mis à jour que si l'utilisateur le demande : `python -I -X utf8 .claude/skills/pt4-ranges/scripts/port_site.py --write` reporte tout le profil vs. reg du fichier `.rm` (profil `gto` du site : open, 3bet, défense BB, défense vs 3bet, squeeze) et les ranges iso (dossier Iso : vs. 5-28 → `limp528`, vs. 0-50 → `limp050`, BB vs. SB → `limp037` / `limp1660` / `limp0100`).

## 5. Garder la trace

Ajouter à `analyse-pt4/journal.md` : date, nombre de mains, filtres, stats qui ont motivé chaque changement, changements faits. À l'analyse suivante, relire le journal et vérifier si les écarts qui avaient justifié un changement se confirment avec plus de mains. Le rapport indique déjà le nombre de mains ajoutées depuis l'analyse précédente.

Confidentialité : ne montrer que des agrégats, jamais les pseudos des vilains ni des historiques de mains.
