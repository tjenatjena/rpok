---
name: pt4-session
description: Contrôle les décisions préflop des sessions de la veille (ou d'une journée donnée) dans la base PokerTracker 4 locale, main par main, contre les ranges de référence (chart vs. reg, GTO Wizard, site), et liste les erreurs avec le numéro de main. À utiliser quand l'utilisateur demande « débrief de la session d'hier » (sa formule habituelle), veut vérifier sa session d'hier / de la veille / d'un jour précis, savoir s'il a fait des erreurs préflop récemment, ou faire son débrief de session.
---

# Débrief préflop d'une session (base PT4)

## 1. Lancer le contrôle

```
python -I -X utf8 .claude/skills/pt4-session/scripts/session.py --tag [--date AAAA-MM-JJ] [--tz Europe/Paris] [--hero PSEUDO]
```

Toujours avec `--tag` pour un débrief : l'utilisateur veut retrouver les mains relevées dans PT4 sans avoir à le demander (voir plus bas). Sans `--tag` seulement pour un contrôle qui n'est pas un débrief (test du script, autre analyse).

- Journée contrôlée : la veille par défaut, de 6 h à 6 h heure locale (une session de nuit reste entière). Sans main ce jour-là, le script contrôle la dernière journée jouée et le dit en tête du rapport. `--date` pour un autre jour.
- Les heures PT4 sont lues en UTC puis converties dans `--tz`. Si les heures affichées semblent décalées d'une heure ou deux par rapport à la session réelle, le signaler à l'utilisateur.
- Connexion, héros et profils des vilains : ceux du skill `pt4-ranges` (le script importe `pt4-ranges/scripts/analyse.py` et `erreurs.py`). Lecture seule : uniquement des `SELECT`, sauf avec `--tag`.
- `--tag` (automatique à chaque débrief) : ajoute le tag de main PT4 « Débrief Claudie » (créé s'il n'existe pas, `lookup_tags`, icône orange) aux mains relevées (`tags`), en une transaction. Ajout seulement : les tags existants ne sont jamais modifiés, une main déjà taguée n'est pas doublée (relançable sans risque). Dans PT4 : liste des mains, filtre par tag ; redémarrer PT4 s'il était ouvert pendant l'écriture pour qu'il voie le nouveau tag. Si une correction du script change la liste des erreurs, relancer avec `--tag` : les nouvelles mains sont ajoutées, mais une main sortie de la liste garde son tag (le script ne retire jamais rien) ; le signaler à l'utilisateur. Dire dans le débrief combien de mains ont été taguées.
- Tables de 5 et 6 joueurs (en 5 joueurs, les positions suivent le bouton : le premier à parler est HJ). Décisions ignorées : tapis effectif < 60 bb (ranges 100 bb non applicables) et spots sans référence (multiway, limp-raise, relance face à un iso…). Tapis effectif = min(héros, vilain du spot) : relanceur face à un open / 3bet / 4bet / squeeze, limpeur sur l'iso ; sur l'open, valeur PT4. Il est affiché pour chaque erreur : entre 60 et ~90 bb, la référence 100 bb est approximative, le signaler.
- 3bet après un cold call (squeeze sur l'open du héros) ou 3bet payé par un autre joueur avant le héros : pas une défense vs 3bet heads-up, ignoré. Squeeze avec deux callers ou plus : ignoré (références à un seul caller). Référence squeeze choisie par (héros, ouvreur, caller) : un trio absent du site (ex. BB vs CO + SB) n'est pas couvert. Iso avec une BB postée hors position qui parle avant le héros (`flg_blind_db`) : multiway, ignoré.
- Détail des mains : en fin de rapport, l'historique de chaque erreur (table `cash_hand_histories` ; formats Winamax, Unibet, PokerStars, Betclic, iPoker), pseudos remplacés par les positions, montants en bb ; le n° de main du tableau y renvoie. PT4 n'a pas de ligne de commande pour ouvrir un Hand Detail : relire ce détail pour repérer un spot mal classé avant de présenter le débrief.
- Limps : une main avec un limper n'est jamais une défense vs open, un 3bet, une défense vs 3bet ni un squeeze (le champ PT4 `cnt_p_face_limpers` vaut 0 pour un joueur qui fait face à une relance, d'où le comptage des limpers de la main).
- Sortie : `analyse-pt4/sessions/AAAA-MM-JJ.md` (dossier non versionné : contient le pseudo du héros et les numéros de mains). Durée ~10 s.

## 2. Ce qui est contrôlé

Chaque décision préflop du héros : open (fold / open / limp), face à un open (3bet / call / fold, défense BB comprise), défense vs 3bet, défense vs 4bet, squeeze, iso sur limp. Références (identiques à `pt4-ranges/scripts/erreurs.py`) :
- chart vs. reg `rm/preflop/NL50.rm` : open, 3bet IP / SB (call seulement si un fish est en blinde, vérifié main par main), défense BB (stratégies pola et linéaire réunies : une main jouée dans l'une n'est pas une erreur), défense vs 3bet ;
- GTO Wizard NL50 `rm/preflop/GTOW.rm` : défense vs 4bet ;
- site `js/ranges.js` : squeeze (profil gto), iso (profil 5-28, ou 0-50 si le limpeur est fish ; pas de BB).

Verdict : fréquence de l'action jouée dans la référence. 100 % = juste, entre 0 et 100 % = mixte (juste, compté à part), 0 % = erreur. Coût d'un fold à tort = EV GTO Wizard de la main (`js/ev.js`) quand elle existe ; le coût d'une main jouée à tort n'est pas chiffré. Les références sont les charts actuels : une session jouée avant une retouche de chart peut sortir des « erreurs » qui n'en étaient pas à l'époque (vérifier `analyse-pt4/journal.md`).

## 3. Présenter le débrief

1. Contexte en une ligne : journée, horaires, mains, limites, résultat (bb et EV all-in). Ne pas commenter le résultat d'une seule session (variance).
2. Bilan : nombre d'erreurs et taux, par spot.
3. Les erreurs groupées par thème (ex. « opens HJ trop serrés : K4s, Q8s, 55, QTo, A9o foldés »), avec heure et numéro de main pour les retrouver dans PT4. Séparer :
   - les vraies erreurs contre des regs ou des inconnus ;
   - les écarts contre un fish ou un nit (colonne Vilain), qui peuvent être des exploits voulus : demander plutôt que condamner ;
   - les mains qui ne sont des erreurs que parce que le chart a changé depuis la session.
4. Ce qu'il faut travailler : les 2 ou 3 spots qui reviennent, avec le mode du drill du site et les verrous à poser (héros, vilain), ex. « Drill Open, héros HJ verrouillé ».

Confidentialité : ne jamais citer les pseudos des vilains (le script ne les sort pas), seulement leur profil.
