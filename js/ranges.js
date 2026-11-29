/*
 * Ranges de poker — Texas Hold'em 6-max, 100 BB effectifs.
 *
 * Pour modifier une range, éditer les chaînes ci-dessous.
 *
 * Notation (séparée par des virgules) :
 *   "AA"          une paire
 *   "22+"         toutes les paires de 22 à AA
 *   "99-66"       les paires de 99 à 66
 *   "AKs" / "AKo" main suited / offsuit ("AK" = les deux)
 *   "A2s+"        A2s, A3s, ... AKs (le kicker monte jusqu'à la carte haute - 1)
 *   "T8s+"        T8s, T9s
 *   "K9s-K6s"     K9s, K8s, K7s, K6s
 *   ":0.5"        fréquence optionnelle (0 à 1), ex. "A5o:0.5"
 *
 * Toute main absente d'une action est jouée "fold" pour la fréquence restante.
 *
 * Chaque position a une entrée par profil de joueurs à la table (voir CLAUDE.md) :
 *   aggro : vs. aggro       gto : vs. reg (stratégie de base)    lin : vs. reg linéaire
 *   fish  : vs. fish / nit  nit : vs. nit                         supernit : vs. super nit
 * (les opens n'ont plus que aggro, gto et fish : passif et nit y sont fusionnés dans fish)
 * Positions : UTG, UTG1, UTG2 (9-max seulement), puis LJ, HJ, CO, BU, SB, BB (6-max et 9-max).
 * Un profil absent n'est pas proposé dans le menu pour ce spot (la range gto est affichée à la place).
 *
 * Sections :
 *   open     : RANGES.open[héros][profil]                 (premier à parler)
 *   threebet : RANGES.threebet[héros][ouvreur][profil]    (un vilain a ouvert avant le héros)
 *   vs3bet   : RANGES.vs3bet[héros][3betteur][profil]     (le héros a ouvert, un vilain après lui 3bet)
 *   iso      : RANGES.iso[héros][profil]                   (un vilain limp avant le héros ; même range
 *                                                            quel que soit le limpeur, action 'iso')
 *   squeeze  : RANGES.squeeze[héros][ouvreur][caller][profil] (un vilain ouvre, un autre call, avant le héros)
 * "size" = taille de la relance du héros en BB (open, 3bet, 4bet ou squeeze).
 * "notes" (facultatif) = lignes affichées dans l'encart de notes du panneau (profil gto, reprises des
 * descriptions des onglets de MC26+W25 vs. reg.rm par .claude/skills/pt4-ranges/scripts/port_site.py).
 * '5bet' (dans threebet) = main 3bet puis 5bet all-in face à un 4bet ; à placer avant '3bet'.
 * Les actions sont appliquées dans l'ordre : une main à "AQs:0.5" en 3bet puis "AQs" en call
 * est 3bet 50 % / call 50 %.
 *
 * Marques (bordure sur la case, en plus des actions) : un spot peut avoir une clé de MARKS,
 * ex. call4bet: 'AA, AQs' = mains à call face à un 4bet (les fréquences sont ignorées).
 */

window.ACTIONS = {
  // "text" = couleur du texte sur l'étiquette du siège (blanc par défaut).
  raise: { label: 'Raise', color: '#e3b31b', text: '#1d232b' },
  '3bet': { label: '3bet',  color: '#e3b31b', text: '#1d232b' },
  '5bet': { label: '3bet / 5bet all-in', color: '#d32f2f' },
  // Variantes de 3bet (BB) : comptent comme un 3bet dans le drill. Le sizing affiché dans la
  // légende vient du champ "sizes" du spot.
  '3bvalue': { label: '3b value', color: '#d32f2f' },
  '3blin':   { label: '3b linéaire', color: '#e3b31b', text: '#1d232b' },
  '3bpol':   { label: '3b polarisé', color: '#c39bd3', text: '#1d232b' },
  '4bet': { label: '4bet',  color: '#e0523f' },
  // 4bet bluff (défense vs 3bet) : compte comme un 4bet dans le drill.
  '4betlight': { label: '4bet light', color: '#f2994a', text: '#1d232b' },
  squeeze: { label: 'Squeeze', color: '#d93b3b' },
  iso:   { label: 'Iso',   color: '#9b1c1c' },
  // "sizedLabel" : libellé dans la légende quand le spot donne un sizing propre (champ "sizes").
  large: { label: 'Large', sizedLabel: 'Iso', color: '#f2d024', text: '#1d232b' },
  call:  { label: 'Call',  color: '#3fa96b' },
  callwhale: { label: 'Call si baleine en blindes', color: '#4f6df5' },
  callsmall: { label: 'Call si 3b petit', color: '#f2d024', text: '#1d232b' },
  jam: { label: '4bet All-in', color: '#8e44ad' },
  limp:  { label: 'Limp',  color: '#3fa96b' },
  fold:  { label: 'Fold',  color: '#2f3a48' },
  // Défense vs 3bet uniquement : portion du fold qui correspond à une main réellement ouverte
  // puis foldée au 3bet (par opposition aux mains jamais open-raise, en gris foncé ci-dessus).
  fold3bet: { label: 'Fold au 3bet', color: '#3c4759' },
};

window.MARKS = {
  call4bet: { label: 'Call 4bet', color: '#4f6df5' },
  // 3bet IP / SB vs. reg : mains à cold call (au lieu de 3bet ou fold) quand un fish est en blinde.
  callfish: { label: 'Call si fish en blinde', color: '#2ec4b6' },
};

// BU face à un open LJ et un call (HJ ou CO) : chart « BU vs Early ».
const SQUEEZE_BU_VS_EARLY = {
  gto: {
    size: 13,
    actions: {
      squeeze:   'QQ+, AKs, AKo, AQo, A5s, A4s, JJ:0.5, AQs:0.5, AJs:0.5, ATs:0.5, KQs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, ' +
                 'KQo:0.5, 76s:0.5, 65s:0.5',
      callwhale: 'JJ-66, AQs, AJs, ATs, KQs, KJs, KTs, QJs, QTs, JTs',
    },
  },
};

window.RANGES = {
  // Profil gto (vs. reg) de LJ à SB, 3bet, défense BB et défense vs 3bet : repris de
  // rm/preflop/MC26+W25 vs. reg.rm (retravaillé à la main, ajusté avec la base PT4 du 28/11/2026).
  // Opens aggro / fish repris de MC26+W25.rm (fusion Kill Tilt × GTO Wizard NL50, une main présente
  // d'un seul côté est à 50 % ; aggro : vs aggro KT vs EV ≥ 0,05 ; fish : vs nit KT vs toute main
  // ouverte par GTOW, à plus de 25 % en LJ, HJ et CO). UTG, UTG1 et UTG2 n'existent qu'en 9-max ; LJ à SB servent aux deux formats.
  open: {
    UTG: {
      aggro: {
        size: 2.5,
        actions: {
          raise: 'TT+, ' +
                 'ATs+, KQs, ' +
                 'AKo',
        },
      },
      gto: {
        size: 2.5,
        actions: {
          raise: 'TT+, ' +
                 'ATs+, KJs+, ' +
                 'AQo+',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '88+, ' +
                 'A5s+, K8s+, QTs+, JTs, ' +
                 'AJo+, KQo',
        },
      },
    },
    UTG1: {
      aggro: {
        size: 2.5,
        actions: {
          raise: 'TT+, ' +
                 'ATs+, A5s, KJs+, ' +
                 'AQo+',
        },
      },
      gto: {
        size: 2.5,
        actions: {
          raise: '99+, ' +
                 'A5s+, KTs+, QTs+, ' +
                 'AQo+',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '77+, ' +
                 'A4s+, K5s+, QTs+, JTs, ' +
                 'ATo+, KJo+',
        },
      },
    },
    UTG2: {
      aggro: {
        size: 2.5,
        actions: {
          raise: '99+, ' +
                 'A5s+, KTs+, QTs+, ' +
                 'AQo+',
        },
      },
      gto: {
        size: 2.5,
        actions: {
          raise: '88+, ' +
                 'A4s+, KTs+, QTs+, JTs, ' +
                 'AJo+, KQo',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '66+, ' +
                 'A3s+, K5s+, QTs+, JTs, ' +
                 'ATo+, KJo+',
        },
      },
    },
    LJ: {
      aggro: {
        size: 2.5,
        actions: {
          raise: '99+, ' +
                 'A8s+, A5s, KTs+, ' +
                 'AQo+, KQo, ' +
                 'A7s:0.5, A6s:0.5, A4s:0.5, A3s:0.5, QJs:0.5, QTs:0.5, AJo:0.5, JTs:0.5, 88:0.5',
        },
      },
      gto: {
        size: 2.5,
        notes: [
          "Open visé : 17,2 % | GTO Wizard : 17,8 % | Kill Tilt vs. reg : 14,2 % | regs NL10+ : 17,5 %",
          "- Field face à l'open : tout le monde folde 33 % / 3bet 24 % / call 43 %, contre 53 / 34 / 13 en GTO -> moins de 3bets mais beaucoup de calls : les deux se compensent, range proche de GTO",
          "- Borders du 29/11/2026 : 55 à 100 % (+0,4 bb sur 49 opens, paires voisines gagnantes), KJo à 100 % (GTOW 100 %) ; QJo reste foldée (GTOW 54 %, -1,8 bb sur 20 opens)",
          "- 66 gardé malgré GTOW 35 % (+2,5 bb sur 40 opens) ; connecteurs suited foldés (perdants en early dans ta base)",
          "Source : analyse des borders du 29/11/2026 (borders.py : GTO Wizard × Kill Tilt, réactions du field PT4 NL10+, tes résultats toutes limites 6-max, range rendue linéaire : kicker, écart et suited). Field = tous les vilains, regs = VPIP ≤ 32 et PFR ≥ 0,65 × VPIP.",
        ],
        actions: {
          raise:   '55+, A2s+, K5s+, Q9s+, JTs, ATo+, KJo+',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '66+, ' +
                 'A2s+, K5s+, Q9s+, JTs, T9s, 76s, 65s, ' +
                 'ATo+, KTo+, QJo, ' +
                 '98s:0.5, 87s:0.5, 55:0.5, 54s:0.5, 44:0.5',
        },
      },
    },
    HJ: {
      aggro: {
        size: 2.5,
        actions: {
          raise: '88+, ' +
                 'A3s+, KTs+, QTs+, JTs, ' +
                 'AJo+, KQo, ' +
                 'A2s:0.5, 77:0.5',
        },
      },
      gto: {
        size: 2.5,
        notes: [
          "Open visé : 22,0 % | GTO Wizard : 21,8 % | Kill Tilt vs. reg : 19,5 % | regs NL10+ : 21,8 %",
          "- Field face à l'open : tout le monde folde 38 % / 3bet 21 % / call 40 %, contre 53 / 33 / 14 en GTO -> moins de 3bets : un peu plus large que GTO",
          "- Borders du 29/11/2026 : KTo et K4s à 100 % (GTOW 91 / 39 %, base KT), QTo et A9o ajoutés (GTOW 65 / 54 %), 55 à 100 % (ouvert en LJ) ; A5o laissé de côté (GTOW 34 %)",
          "- Connecteurs suited 54s-98s foldés : ta pire famille en HJ (-2,9 bb/open par rapport à GTO sur 124 opens)",
          "Source : analyse des borders du 29/11/2026 (borders.py : GTO Wizard × Kill Tilt, réactions du field PT4 NL10+, tes résultats toutes limites 6-max, range rendue linéaire : kicker, écart et suited). Field = tous les vilains, regs = VPIP ≤ 32 et PFR ≥ 0,65 × VPIP.",
        ],
        actions: {
          raise:   '55+, A2s+, K4s+, Q8s+, J9s+, T9s, A9o+, KTo+, QTo+',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '66+, ' +
                 'A2s+, K4s+, Q8s+, J9s+, T9s, 76s, 65s, 54s, ' +
                 'A9o+, KTo+, QTo+, ' +
                 'K3s:0.5, 98s:0.5, A8o:0.5, 87s:0.5, A5o:0.5, 55:0.5, 44:0.5, 33:0.5',
        },
      },
    },
    CO: {
      aggro: {
        size: 2.5,
        actions: {
          raise: '66+, ' +
                 'A2s+, KTs+, QTs+, JTs, ' +
                 'ATo+, KJo+, QJo, ' +
                 'K9s:0.5, K8s:0.5, Q9s:0.5, J9s:0.5, KTo:0.5, T9s:0.5',
        },
      },
      gto: {
        size: 2.5,
        notes: [
          "Open visé : 30,0 % | GTO Wizard : 29,0 % | Kill Tilt vs. reg : 25,0 % | regs NL10+ : 26,6 %",
          "- Field face à l'open : tout le monde folde 42 % / 3bet 20 % / call 37 %, contre 53 / 31 / 16 en GTO -> moins de 3bets : un peu plus large que GTO",
          "- Borders du 29/11/2026 : A8o à 100 %, A5o (GTOW 82 %, bloqueur + roue), K9o (GTOW 43 %), K2s, Q4s, connecteurs 87s, 76s, 65s (GTOW 33-35 %, pris dans l'ordre 87s > 76s > 65s)",
          "- Restent foldés : 22, 33 (GTOW 38-39 %, petites paires négatives), 97s, 86s, T7s, A7o, A6o, 54s",
          "Source : analyse des borders du 29/11/2026 (borders.py : GTO Wizard × Kill Tilt, réactions du field PT4 NL10+, tes résultats toutes limites 6-max, range rendue linéaire : kicker, écart et suited). Field = tous les vilains, regs = VPIP ≤ 32 et PFR ≥ 0,65 × VPIP.",
        ],
        actions: {
          raise:   '44+, A2s+, K2s+, Q4s+, J7s+, T8s+, 98s, 87s, 76s, 65s, A8o+, A5o, K9o+, QTo+, JTo',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '22+, ' +
                 'A2s+, K2s+, Q6s+, J7s+, T8s+, 97s+, 87s, 76s, 65s, 54s, ' +
                 'A7o+, A5o, K9o+, QTo+, JTo, ' +
                 'Q5s:0.5, T7s:0.5, A6o:0.5',
        },
      },
    },
    BU: {
      aggro: {
        size: 2.5,
        actions: {
          raise: '44+, ' +
                 'A2s+, K8s+, Q9s+, J9s+, T9s, 98s, 87s, ' +
                 'A9o+, KTo+, QTo+, JTo, ' +
                 'K7s:0.5, K6s:0.5, K5s:0.5, K4s:0.5, K3s:0.5, K2s:0.5, Q8s:0.5, Q7s:0.5, Q6s:0.5, J8s:0.5, T8s:0.5, T7s:0.5, 97s:0.5, A8o:0.5, 76s:0.5, 65s:0.5, 33:0.5, 22:0.5',
        },
      },
      gto: {
        size: 2.5,
        notes: [
          "Open visé : 45,4 % | GTO Wizard : 41,6 % | Kill Tilt vs. reg : 41,5 % | regs NL10+ : 38,6 %",
          "- Field face à l'open : tout le monde folde 49 % / 3bet 17,5 % / call 33 %, contre 52 / 27,5 / 20 en GTO -> beaucoup moins de 3bets : vol rentable",
          "- BB vs BU : défend comme GTO (37 % contre 38 %) mais 3bette 9 % contre 14 % ; SB vs BU 3bette 9,5 % contre 15,5 %",
          "- Borders du 29/11/2026 : suited ajoutés T5s, T4s, 95s, 85s, 64s, 53s, 43s, J3s, J2s (KT vs fish, peu de 3bets au BU ; GTOW n'en ouvre aucun sauf T5s 19 % et 85s 10 %) ; K7o gardé (GTOW 25 %) ; T8o, J8o, 98o laissés de côté (GTOW 47 / 20 / 18 %) ; A2o retiré (GTOW 0 %)",
          "Source : analyse des borders du 29/11/2026 (borders.py : GTO Wizard × Kill Tilt, réactions du field PT4 NL10+, tes résultats toutes limites 6-max, range rendue linéaire : kicker, écart et suited). Field = tous les vilains, regs = VPIP ≤ 32 et PFR ≥ 0,65 × VPIP.",
        ],
        actions: {
          raise:   '22+, A2s+, K2s+, Q2s+, J2s+, T4s+, 95s+, 85s+, 75s+, 64s+, 53s+, 43s, A3o+, K7o+, Q9o+, J9o+, T9o',
        },
      },
      fish: {
        size: 2.5,
        actions: {
          raise: '22+, ' +
                 'A2s+, K2s+, Q2s+, J4s+, T5s+, 96s+, 85s+, 75s+, 65s, 54s, ' +
                 'A3o+, K7o+, Q8o+, J8o+, T8o+, 98o, ' +
                 'J3s:0.5, J2s:0.5, T4s:0.5, T3s:0.5, 95s:0.5, Q7o:0.5, J7o:0.5, T7o:0.5, 97o:0.5, 87o:0.5, 74s:0.5, K6o:0.5, Q6o:0.5, 76o:0.5, 64s:0.5, K5o:0.5, 65o:0.5, 53s:0.5, K4o:0.5, 43s:0.5, K3o:0.5, A2o:0.5, K2o:0.5',
        },
      },
    },
    SB: {
      aggro: {
        size: 3,
        actions: {
          raise: '22+, ' +
                 'A2s+, K8s+, Q9s+, J9s+, T9s, 98s, 87s, 76s, 65s, ' +
                 'A9o+, KTo+, QTo+, JTo, ' +
                 'K7s:0.5, K6s:0.5, K5s:0.5, K4s:0.5, K3s:0.5, K2s:0.5, Q8s:0.5, Q7s:0.5, Q6s:0.5, Q5s:0.5, J8s:0.5, J7s:0.5, T8s:0.5, T7s:0.5, K9o:0.5, 97s:0.5, A8o:0.5, 86s:0.5, A7o:0.5, A5o:0.5',
        },
      },
      gto: {
        size: 3,
        notes: [
          "Open visé : 57,5 % (open 3x) | GTO Wizard : 43,7 % | Kill Tilt vs. reg : 41,8 % | regs NL10+ : 45,5 %",
          "- BB vs SB (field) : fold 60 % contre 51 % en GTO, 3bet 10,5 % contre 21 % -> le vol passe souvent et on est peu puni : une main marginale gagne ~0,37 bb de plus qu'en GTO",
          "- Borders du 29/11/2026 : ajouts J3s, J2s, T5s, T4s, T3s, 95s, 94s, 84s, 74s, 43s, K6o-K2o, Q8o-Q7o, J8o, 87o (tes offsuit faibles en SB : +1 à +3 bb contre le fold) ; Qxo et Jxo plus faibles laissés de côté pour une range plus naturelle",
          "- Plus grosse déviation par rapport à GTO : à revoir si les BB se mettent à 3better davantage",
          "Source : analyse des borders du 29/11/2026 (borders.py : GTO Wizard × Kill Tilt, réactions du field PT4 NL10+, tes résultats toutes limites 6-max, range rendue linéaire : kicker, écart et suited). Field = tous les vilains, regs = VPIP ≤ 32 et PFR ≥ 0,65 × VPIP.",
        ],
        actions: {
          raise:   '22+, A2s+, K2s+, Q2s+, J2s+, T3s+, 94s+, 84s+, 74s+, 64s+, 53s+, 43s, A2o+, K2o+, Q7o+, J8o+, T8o+, 98o, 87o',
        },
      },
      fish: {
        size: 3,
        actions: {
          raise: '22+, ' +
                 'A2s+, K2s+, Q2s+, J3s+, T5s+, 95s+, 85s+, 74s+, 64s+, 53s+, ' +
                 'A2o+, K7o+, Q8o+, J8o+, T8o+, 98o, 87o, ' +
                 'J2s:0.5, T4s:0.5, T3s:0.5, T2s:0.5, 94s:0.5, 84s:0.5, Q7o:0.5, J7o:0.5, T7o:0.5, 97o:0.5, K6o:0.5, Q6o:0.5, 86o:0.5, 76o:0.5, K5o:0.5, 75o:0.5, 65o:0.5, K4o:0.5, 54o:0.5, 43s:0.5, K3o:0.5, K2o:0.5',
        },
      },
    },
  },
  // Seuls les profils définis ici sont proposés dans le menu pour le spot.
  threebet: {
    HJ: {
      LJ: {
        gto: {
          size: 7.5,
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : AQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'JJ+, AJs+, KJs+, AQo+, A5s:0.5',
          },
        },
        aggro: {
          size: 7.5,
          actions: {
            '3bet': 'JJ+, AJs+, KQs, AKo, KJs:0.5, AQo:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '3bet': 'TT+, ATs+, A5s-A4s, KTs+, AQo+, A9s:0.5, A8s:0.5, A7s:0.5, A6s:0.5, KQo:0.5, QJs:0.5',
          },
        },
      },
    },
    CO: {
      LJ: {
        gto: {
          size: 7.5,
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : AQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'JJ+, AJs+, KJs+, AQo+, A5s:0.5, QJs:0.5',
          },
        },
        aggro: {
          size: 7.5,
          actions: {
            '3bet': 'JJ+, AJs+, KJs+, AKo, A5s:0.5, AQo:0.5, QJs:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '3bet': 'TT+, ATs+, A5s-A4s, KTs+, QJs, AQo+, KQo, A9s:0.5, A8s:0.5, A7s:0.5, A6s:0.5, 99:0.5',
          },
        },
      },
      HJ: {
        gto: {
          size: 7.5,
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : KQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'TT+, ATs+, A5s, KJs+, QJs, AQo+, KQo, KTs:0.5',
          },
        },
        aggro: {
          size: 7.5,
          actions: {
            '3bet': 'TT+, AJs+, KJs+, QJs, AKo, ATs:0.5, AQo:0.5, KQo:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '3bet': '99+, A8s+, A5s-A4s, KTs+, QJs, AJo+, KQo, A7s:0.5, A6s:0.5, A3s:0.5, QTs:0.5',
          },
        },
      },
    },
    BU: {
      LJ: {
        gto: {
          size: 7.5,
          callfish: '99-88, AJs-ATs, KTs+, QJs, JTs',
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : KQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'TT+, AJs+, A5s, KJs+, QJs, AKo, KQo, AQo:0.5',
          },
        },
        aggro: {
          size: 7.5,
          actions: {
            '3bet': 'QQ+, AQs+, AKo, A5s:0.5, A4s:0.5, AQo:0.5, KQo:0.5, QTs:0.5, JJ:0.5, TT:0.25',
            call:   'AJs, KJs+, QJs, ATs:0.5, KTs:0.5, JJ:0.5, JTs:0.5, TT:0.25, 99:0.5, 88:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '3bet': 'QQ+, ATs+, A5s-A4s, KTs+, QTs+, AQo+, KQo, A9s:0.5, A8s:0.5, A7s:0.5, A6s:0.5, A3s:0.5, JJ:0.5, JTs:0.5, TT:0.5, 99:0.5, 88:0.5',
            call:   'JJ:0.5, TT:0.5',
          },
        },
      },
      HJ: {
        gto: {
          size: 7.5,
          callfish: '99-88, AJs-ATs, KTs+, QJs, JTs',
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : KQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'TT+, ATs+, A5s, KTs+, QJs, AQo+, KQo, A4s:0.5, QTs:0.5',
          },
        },
        aggro: {
          size: 7.5,
          actions: {
            '3bet': 'QQ+, AJs+, KQs, AQo+, A9s:0.5, A5s:0.5, A4s:0.5, KQo:0.5',
            call:   'JJ-TT, ATs, KJs, QJs, KTs:0.5, JTs:0.5, 99:0.5, 88:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '3bet': '88+, A7s+, A5s-A3s, KTs+, QTs+, JTs, AJo+, KQo, A6s:0.5, K9s:0.5',
          },
        },
      },
      CO: {
        gto: {
          size: 7.5,
          callfish: '88-66, AJs-ATs, KTs+, QTs+, JTs',
          notes: [
            "Field (PT4) : ouvreur CO / BU face au 3bet : regs 55-66 % fold, 4bet 8-17 % (GTO 16-23) -> proche de la théorie ; leurs 4bets sont forts",
            "Changement du 28/11/2026 : AJo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  '99+, A9s+, A5s-A4s, KTs+, QTs+, JTs, AJo+, KQo, A8s:0.5, K9s:0.5',
          },
        },
        aggro: {
          size: 7.5,
          call4bet: 'AA, JJ-99, AQs-AJs, KQs',
          actions: {
            '5bet': 'QQ+, AKs, AKo, JJ:0.5',
            '3bet': 'TT, AQs, AQo, A9s:0.5, A8s:0.5, K9s:0.5, KQo:0.5, AJo:0.5, JJ:0.5',
            call:   '99, AJs-ATs, KTs+, QTs+, JTs, 88:0.5, 77:0.5, 66:0.5',
          },
        },
        fish: {
          size: 7.5,
          actions: {
            '5bet': 'QQ+, AKs, AKo, JJ:0.5',
            '3bet': 'TT-77, AQs-A3s, K9s+, QTs+, JTs, AQo-AJo, KJo+, A2s:0.5, K8s:0.5, K6s:0.5, Q9s:0.5, QJo:0.5, JJ:0.5, J9s:0.5, ATo:0.5, KTo:0.5, T9s:0.5, 76s:0.5, 65s:0.5, 54s:0.5',
            call:   '66',
          },
        },
      },
    },
    SB: {
      LJ: {
        gto: {
          size: 10,
          callfish: 'TT-99, AJs-ATs, KJs-KTs, QJs',
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'JJ+, AJs+, KJs+, QJs, AKo, ATs:0.66, KTs:0.66, TT:0.66',
          },
        },
        aggro: {
          size: 10,
          actions: {
            '3bet': 'JJ+, AQs+, KQs, AKo, AJs:0.5, ATs:0.25, KJs:0.5, KTs:0.25, QJs:0.5, TT:0.25',
            call:   'AJs:0.5, ATs:0.25, KJs:0.5, KTs:0.25, QJs:0.5, TT:0.25, 99:0.5',
          },
        },
        fish: {
          size: 10,
          actions: {
            '3bet': 'JJ+, AQs+, A5s, KQs, AKo, AJs:0.5, ATs:0.5, A4s:0.5, KJs:0.5, KTs:0.5, AQo:0.5, QJs:0.5, QTs:0.5, TT:0.5',
            call:   'AJs:0.5, ATs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, TT:0.5, 99:0.5',
          },
        },
      },
      HJ: {
        gto: {
          size: 10,
          callfish: 'TT-99, AJs-ATs, KJs-KTs, QJs',
          notes: [
            "Field (PT4) : l'ouvreur LJ / HJ face au 3bet : regs 56 % fold / 34 % call / 10 % 4bet (GTO 62-64 / 12-23 / 16-24) -> 3bet orienté value, bluffs suited seulement",
            "Face à un 4bet (rare, 10 %) : folder tout sauf QQ+ / AK",
            "Changement du 28/11/2026 : AQo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'TT+, ATs+, KJs+, QJs, AQo+, KTs:0.66',
          },
        },
        aggro: {
          size: 10,
          actions: {
            '3bet': 'JJ+, AQs+, KQs, AKo, AJs:0.5, ATs:0.25, KJs:0.5, KTs:0.25, AQo:0.5, QJs:0.5, TT:0.5',
            call:   'AJs:0.5, ATs:0.25, KJs:0.5, KTs:0.25, QJs:0.5, TT:0.5, 99:0.5',
          },
        },
        fish: {
          size: 10,
          actions: {
            '3bet': 'JJ+, AQs+, A5s, KQs, AQo+, KQo, AJs:0.5, ATs:0.5, A4s:0.5, KJs:0.5, KTs:0.5, QJs:0.5, QTs:0.5, TT:0.5',
            call:   '99, AJs:0.5, ATs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, TT:0.5',
          },
        },
      },
      CO: {
        gto: {
          size: 10,
          callfish: '88, AJs-ATs, KJs-KTs, QTs+, JTs',
          notes: [
            "Field (PT4) : ouvreur CO / BU face au 3bet : regs 55-66 % fold, 4bet 8-17 % (GTO 16-23) -> proche de la théorie ; leurs 4bets sont forts",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  'TT+, ATs+, KTs+, QTs+, JTs, AQo+, A5s:0.5, KQo:0.5, 99:0.5',
          },
        },
        aggro: {
          size: 10,
          actions: {
            '3bet': 'TT+, AQs+, KQs, AQo+, AJs:0.5, ATs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, 99:0.5',
            call:   'QTs, JTs, AJs:0.5, ATs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, 88:0.5',
          },
        },
        fish: {
          size: 10,
          actions: {
            '3bet': '99+, AQs+, A9s, A5s, KQs, AJo+, KQo, AJs:0.5, ATs:0.5, A4s:0.5, KJs:0.5, KTs:0.5, K9s:0.5, QJs:0.5, KJo:0.5',
            call:   '88, QTs, JTs, AJs:0.5, ATs:0.5, KJs:0.5, KTs:0.5, QJs:0.5',
          },
        },
      },
      BU: {
        gto: {
          size: 10,
          callfish: '99-66, ATs-A9s, KJs-KTs, QTs+, JTs',
          notes: [
            "Field (PT4) : ouvreur CO / BU face au 3bet : regs 55-66 % fold, 4bet 8-17 % (GTO 16-23) -> proche de la théorie ; leurs 4bets sont forts",
            "Changement du 28/11/2026 : KJo de 50 % à 100 % (value payée par pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bet':  '88+, A8s+, A5s-A4s, KTs+, QTs+, JTs, AJo+, KJo+, A7s:0.5, K9s:0.5, T9s:0.5',
          },
        },
        aggro: {
          size: 10,
          call4bet: 'AA, TT-99, AQs-AJs, KQs',
          actions: {
            '5bet': 'JJ+, AKs, AKo',
            '3bet': 'TT, AQs-AJs, A5s, KQs, AQo-AJo, KQo, ATs:0.5, A9s:0.5, A8s:0.5, A7s:0.5, A4s:0.5, KJs:0.5, KTs:0.5, K9s:0.5, QJs:0.5, QTs:0.5, KJo:0.5, JTs:0.5, ATo:0.5, 99:0.5, 88:0.5',
            call:   'ATs:0.5, A9s:0.5, KJs:0.5, KTs:0.5, QJs:0.5, QTs:0.5, JTs:0.5, 99:0.5, 88:0.5, 77:0.5, 66:0.5',
          },
        },
        fish: {
          size: 10,
          actions: {
            '5bet': 'JJ+, AKs, AKo',
            '3bet': 'TT, 77, AQs-AJs, A8s-A7s, A5s-A3s, KQs, K9s, Q9s, J9s, T9s, 65s, AQo-ATo, KTo+, ATs:0.5, A9s:0.5, A6s:0.5, A2s:0.5, KJs:0.5, KTs:0.5, K8s:0.5, QJs:0.5, QTs:0.5, QJo:0.5, JTs:0.5, T8s:0.5, 99:0.5, 88:0.5, 87s:0.5, 76s:0.5',
            call:   '66, ATs:0.5, A9s:0.5, KJs:0.5, KTs:0.5, QJs:0.5, QTs:0.5, JTs:0.5, 99:0.5, 88:0.5',
          },
        },
      },
    },
    BB: {
      LJ: {
        gto: {
          size: 11,
          sizes: { '3blin': 11, '3bpol': 13 },
          notes: [
            "- Strat pola : les mains 3b liné seules passent en call",
            "- Strat linéaire : les bluffs pola passent en call",
            "Field (PT4) : l'ouvreur LJ face au 3bet de la BB : regs 57 % fold / 34 % call (GTO 62 / 23) -> privilégier la stratégie linéaire, les bluffs pola rapportent moins",
            "Ton jeu : tes calls et 3bets hors chart en BB perdent (-2,1 bb/main) : suivre le chart",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bpol': 'A4s-A2s, K6s-K5s, Q9s, J8s, T7s, 65s, AA:0.5, AKs:0.5, AQs:0.5, AKo:0.5, KK:0.5, QQ:0.5, JJ:0.5, TT:0.5',
            '3blin': '99, AJs-ATs, KQs, AQo, AA:0.5, AKs:0.5, AQs:0.5, AKo:0.5, KK:0.5, QQ:0.5, JJ:0.5, TT:0.5',
            call:    '88-22, A9s-A5s, KJs-K7s, QTs+, J9s+, T8s+, 96s+, 86s+, 75s+, 64s, 53s+, 43s, AJo, KQo',
          },
        },
        aggro: {
          size: 12,
          actions: {
            '3bet': 'QQ+, AKs, AKo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K7s:0.25, K6s:0.25, QJs:0.5, Q9s:0.5, 65s:0.5',
            call:   'JJ-22, AJs-A5s, KJs-K9s, QTs, J9s+, T9s, 98s, 87s, 76s, 54s, AQo-AJo, KQo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K7s:0.25, K6s:0.25, QJs:0.5, Q9s:0.5, T8s:0.5, 97s:0.5, 86s:0.5, 75s:0.5, 65s:0.5, 64s:0.5, 53s:0.5, 43s:0.5',
          },
        },
        fish: {
          size: 12,
          actions: {
            '3bet': 'KK+, AKs, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, AKo:0.5, KQs:0.5, K7s:0.5, K6s:0.5, AQo:0.5, QQ:0.5, QJs:0.5, Q9s:0.5, JJ:0.5, 65s:0.5',
            call:   'TT-22, AJs-A5s, KJs-K8s, K5s-K4s, QTs, Q8s, J8s+, T8s+, 97s+, 86s+, 75s+, 64s, 53s+, 43s, AJo, KQo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, AKo:0.5, KQs:0.5, K7s:0.5, K6s:0.5, AQo:0.5, QQ:0.5, QJs:0.5, Q9s:0.5, KJo:0.5, JJ:0.5, ATo:0.5, T7s:0.5, 96s:0.5, 85s:0.5, 65s:0.5, 42s:0.5',
          },
        },
      },
      HJ: {
        gto: {
          size: 11,
          sizes: { '3blin': 11, '3bpol': 13 },
          notes: [
            "- Strat pola : les mains 3b liné seules passent en call",
            "- Strat linéaire : les bluffs pola passent en call",
            "Field (PT4) : l'ouvreur HJ face au 3bet de la BB : regs 57 % fold / 34 % call (GTO 62 / 23) -> privilégier la stratégie linéaire, les bluffs pola rapportent moins",
            "Ton jeu : tes calls et 3bets hors chart en BB perdent (-2,1 bb/main) : suivre le chart",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bpol': 'A4s-A2s, K7s-K5s, Q8s, J8s, T7s, 65s, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5',
            '3blin': '88, ATs, KJs+, AQo, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5',
            call:    '77-22, A9s-A5s, KTs-K8s, Q9s+, J9s+, T8s+, 96s+, 86s+, 75s+, 64s, 53s+, 43s, AJo-ATo, KJo+',
          },
        },
        aggro: {
          size: 12,
          actions: {
            '3bet': 'QQ+, AKs, AKo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K6s:0.5, K5s:0.25, KQo:0.5, QJs:0.5, QTs:0.5, Q8s:0.25, JJ:0.5, 65s:0.5',
            call:   'TT-22, AJs-A5s, KJs-K9s, Q9s, J9s+, T9s, 98s, 87s, 76s, 54s, AQo-AJo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K8s:0.5, K7s:0.5, K6s:0.5, K5s:0.25, KQo:0.5, QJs:0.5, QTs:0.5, Q8s:0.25, JJ:0.5, T8s:0.5, 97s:0.5, 86s:0.5, 75s:0.5, 65s:0.5, 64s:0.5, 53s:0.5, 43s:0.5',
          },
        },
        fish: {
          size: 12,
          actions: {
            '3bet': 'QQ+, AKs, AKo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K6s:0.5, K5s:0.5, AQo:0.5, KQo:0.5, QJs:0.5, QTs:0.5, Q8s:0.5, JJ:0.5, 65s:0.5',
            call:   'TT-22, AJs-A5s, KJs-K7s, K4s-K3s, Q9s, J8s+, T7s+, 96s+, 86s+, 75s+, 64s, 53s+, 43s, AJo-ATo, KJo, QJo, AQs:0.5, A4s:0.5, A3s:0.5, A2s:0.5, KQs:0.5, K6s:0.5, K5s:0.5, K2s:0.5, AQo:0.5, KQo:0.5, QJs:0.5, QTs:0.5, Q8s:0.5, Q6s:0.5, JJ:0.5, KTo:0.5, 85s:0.5, 74s:0.5, 65s:0.5, 63s:0.5, 52s:0.5, 42s:0.5',
          },
        },
      },
      CO: {
        gto: {
          size: 11,
          sizes: { '3blin': 11, '3bpol': 13 },
          notes: [
            "- Strat pola : les mains 3b liné seules passent en call",
            "- Strat linéaire : les bluffs pola passent en call",
            "Field (PT4) : l'ouvreur CO face au 3bet de la BB : regs 66 % fold, 4bet 8 % (GTO 64 / 16) -> pola et linéaire se valent ; leurs 4bets sont forts : folder les bluffs",
            "Ton jeu : tes calls et 3bets hors chart en BB perdent (-2,1 bb/main) : suivre le chart",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bpol': 'A3s-A2s, K3s-K2s, Q5s, J7s, T7s, 65s, 54s, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, KQs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5, 88:0.5',
            '3blin': '77, ATs-A9s, KJs-KTs, QJs, AJo, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, KQs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5, 88:0.5',
            call:    '66-22, A8s-A4s, K9s-K4s, QTs-Q6s, J8s+, T8s+, 96s+, 86s+, 75s+, 64s, 53s, 43s, ATo, KTo+, QJo',
          },
        },
        aggro: {
          size: 12,
          actions: {
            '3bet': 'JJ+, AQs+, A3s-A2s, K3s-K2s, Q4s, J7s, AKo, TT:0.5, AJo:0.5, KQo:0.5',
            call:   'TT-22, AJs-A4s, K4s+, Q8s+, J8s+, T8s+, 98s, 87s, 76s, 65s, 54s, AQo-ATo, KJo+',
          },
        },
        fish: {
          size: 12,
          actions: {
            '3bet': 'JJ+, AQs+, A3s-A2s, K3s-K2s, Q4s, J7s, AKo, TT:0.5, AQo-AJo:0.5, KQo:0.5',
            call:   'TT-22, AJs-A4s, K4s+, Q5s+, J8s+, T7s+, 96s+, 85s+, 75s+, 64s+, 53s+, 43s, AQo-A9o, KTo+, QTo+, JTo',
          },
        },
      },
      // 3b polarisé à 13bb, 3b linéaire à 11bb (vs SB : 11 / 9) ; une main à 50 % dans les deux est
      // jouée moitié pola, moitié liné (gto de LJ à SB : les deux stratégies superposées).
      BU: {
        gto: {
          size: 11,
          sizes: { '3blin': 11, '3bpol': 13 },
          notes: [
            "vs. BU reg (Open 42/44%)",
            "- On utilise 2 strat en fonction du profil",
            "- Polarisé : strat de base avec petit coeur de range en call pour board coverage",
            "- Linéaire : vs vilain qui défendent beaucoup",
            "- Strat pola : les mains 3b liné seules passent en call",
            "- Strat linéaire : les bluffs pola passent en call (sauf A4o : fold)",
            "Field (PT4) : l'ouvreur BU face au 3bet de la BB : regs 66 % fold, 4bet 8 % (GTO 64 / 16) -> pola et linéaire se valent ; leurs 4bets sont forts : folder les bluffs",
            "Ton jeu : tes calls et 3bets hors chart en BB perdent (-2,1 bb/main) : suivre le chart",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bpol': 'A5s, K2s, Q2s, J5s, T6s, 65s, 54s, A5o-A4o, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, KQs:0.5, KJs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5, 98s:0.5, 88:0.5, 87s:0.5, 77:0.5',
            '3blin': '66, ATs-A9s, KTs, QJs, JTs, T9s, AJo, KJo+, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, AKo:0.5, KK:0.5, KQs:0.5, KJs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, TT:0.5, 99:0.5, 98s:0.5, 88:0.5, 87s:0.5, 77:0.5',
            call:    '55-22, A8s-A6s, A4s-A2s, K9s-K3s, QTs-Q3s, J9s-J6s, T8s-T7s, 97s-96s, 86s-85s, 75s+, 64s, 53s, 43s, ATo-A6o, KTo-K9o, QTo+, JTo, 74s:0.5',
          },
        },
        aggro: {
          size: 11,
          sizes: { '3blin': 11, '3bpol': 13 },
          actions: {
            '3bpol': '99+:0.5, AQs+:0.5, T9s:0.5, 98s:0.5, 87s:0.5, AQo+:0.5, ' +
                     'A5s-A4s, 76s, 65s, 54s',
            '3blin': '99+:0.5, AQs+:0.5, T9s:0.5, 98s:0.5, 87s:0.5, AQo+:0.5, ' +
                     '88, AJs-ATs, KTs+, QJs, JTs, AJo, KJo+',
            call:    '77-22, A9s-A6s, A3s-A2s, K9s-K3s, QTs-Q4s, J9s-J6s, T8s-T7s, 97s, 86s, 75s, 64s, ATo-A8o, KTo, QJo-QTo, JTo',
          },
        },
        fish: {
          size: 11,
          sizes: { '3blin': 11 },
          actions: {
            '3blin': '77+, A9s+, KTs+, QTs+, JTs, T9s, AJo+, KJo+, J9s:0.5, T8s:0.5, 98s:0.5, 87s:0.5',
            call:    '66-22, A8s-A2s, K9s-K2s, Q9s-Q2s, J9s:0.5, J8s-J5s, T8s:0.5, T7s-T6s, 98s:0.5, 97s-96s, 87s:0.5, 86s-85s, ' +
                     '76s-75s, 65s-64s, 54s-53s, 43s, ATo-A3o, KTo-K9o, QJo-Q9o, JTo-J9o, T9o',
          },
        },
        nit: {
          size: 13,
          sizes: { '3bpol': 13 },
          actions: {
            '3bpol': 'JJ+, AQs+, KQs, Q3s-Q2s, J4s-J3s, AKo, A6o-A3o, K9o-K7o, QTo-Q9o',
            call:    'TT-22, AJs-A2s, KJs-K2s, Q4s+, J5s+, T7s+, T6s:0.5, 96s+, 85s+, 75s+, 64s+, 53s+, 43s, AQo-A7o, KTo+, QJo',
          },
        },
      },
      SB: {
        gto: {
          size: 9,
          sizes: { '3blin': 9, '3bpol': 11 },
          notes: [
            "- Strat pola : les mains 3b liné seules passent en call",
            "- Strat linéaire : les bluffs pola passent en call, sauf T3s-T5s, J2s-J4s, K7o-K8o, A2o-A3o : fold",
            "Field (PT4) : la SB face au 3bet de la BB : regs 69 % fold / 24 % call / 7 % 4bet (GTO 58 / 19 / 23) -> stratégie pola très rentable, garder A2o-A6o en bluff",
            "Ton jeu : tes calls et 3bets hors chart en BB perdent (-2,1 bb/main) : suivre le chart",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '3bpol': 'J4s-J2s, T5s-T3s, 54s, A6o-A2o, K9o-K7o, Q9o, J9o, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, A5s:0.5, A4s:0.5, AKo:0.5, KK:0.5, KQs:0.5, KJs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, JTs:0.5, TT:0.5, T9s:0.5, 99:0.5, 88:0.5, 77:0.5, 76s:0.5, 66:0.5, 65s:0.5',
            '3blin': '55, ATs-A6s, KTs-K9s, Q9s+, J9s, 98s, 87s, AJo-ATo, KJo+, QJo, AA:0.5, AKs:0.5, AQs:0.5, AJs:0.5, A5s:0.5, A4s:0.5, AKo:0.5, KK:0.5, KQs:0.5, KJs:0.5, AQo:0.5, QQ:0.5, JJ:0.5, JTs:0.5, TT:0.5, T9s:0.5, 99:0.5, 88:0.5, 77:0.5, 76s:0.5, 66:0.5, 65s:0.5',
            call:    '44-22, A3s-A2s, K8s-K2s, Q8s-Q2s, J8s-J5s, T8s-T6s, 97s-95s, 86s-85s, 75s-74s, 64s-63s, 53s, 43s, A9o-A7o, KTo, QTo, JTo, T9o',
          },
        },
        lin: {
          size: 9,
          actions: {
            '3bet': '88+, ATs+, A5s, KTs+, QJs, J9s+, T8s+, 98s, 87s, 76s, 65s, AJo+, KJo+',
            call: '77-22, A9s-A6s, A4s-A2s, K9s-K2s, QTs-Q2s, J8s-J2s, T7s-T3s, 97s-95s, 86s-85s, 75s-74s, 64s-63s, 53s+, 43s, ATo-A3o, KTo-K9o, Q9o+, J9o+, T9o',
          },
        },
        aggro: {
          size: 9,
          actions: {
            '3bet': 'TT+, AJs+, KQs, T9s, 98s, 87s, 76s, 65s, AQo+, J9s:0.5, T8s:0.5, 97s:0.5',
            call: '99-22, ATs-A2s, KJs-K2s, Q4s+, JTs, J9s:0.5, J8s-J5s, T8s:0.5, T7s-T6s, 97s:0.5, 86s, 75s, 64s, 54s, 43s, AJo-A8o, KTo+, QTo+, JTo',
          },
        },
        fish: {
          size: 9,
          actions: {
            '3bet': '77+, A9s+, K9s+, Q9s+, J9s+, T9s, AJo+, KJo+, QJo',
            call: '66-22, A8s-A2s, K8s-K2s, Q8s-Q2s, J8s-J2s, T8s-T3s, 95s+, 85s+, 74s+, 63s+, 53s+, 43s, ATo-A3o, KTo-K9o, QTo-Q9o, J9o+, T9o',
          },
        },
        nit: {
          size: 9,
          actions: {
            '3bet': 'TT+, AQs+, AKo, A5o-A2o, K8o-K5o, Q8o, J8o',
            call: '99-22, AJs-A2s, K2s+, Q2s+, J2s+, T3s+, 95s+, 85s+, 74s+, 63s+, 53s+, 43s, AQo-A6o, K9o+, Q9o+, J9o+, T9o',
          },
        },
        // SB 16-60 (16 % PR / 60 % limp) qui raise au lieu de limper.
        limp1660: {
          size: 9,
          actions: {
            '3bet': 'AA, KK, QQ, JJ, TT, 99, AKs, AQs, AKo, AQo',
            call:   'AJs, 88, ATs, A9s, A8s, KQs, 77, A7s, KJs, A6s, KTs, A5s, K9s, QJs, 66, A4s, K8s, QTs, ' +
                    'A3s, K7s, Q9s, A2s, JTs, K6s, Q8s, 55, J9s, K5s, K4s, AJo, K3s, T9s, 44, K2s, T8s, 98s, ' +
                    'KQo, 33, 97s, KJo, 87s, QJo, 22, 86s, 76s, 75s, 65s, 64s, 54s, 53s, 43s',
          },
        },
      },
    },
  },
  // Défense face à un 3bet : le héros a ouvert, un vilain placé après lui 3bet.
  // Seuls les profils définis ici sont proposés dans le menu pour le spot.
  // gto : 4bet value / 4bet light / call, size = 4bet GTO Wizard (20 vs IP, 22 vs CO-BU et vs SB,
  // 23 vs BB, 22,5 en SB vs BB) ; les autres profils gardent 27.
  vs3bet: {
    LJ: {
      HJ: {
        gto: {
          size: 20,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : KJs",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'QQ+, AKs, AKo',
            '4betlight': 'AJs, KQs',
            call:    'JJ-TT, AQs',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, AKo, AQo:0.5',
            call:   'JJ-99, AQs, AJs, ATs, KQs, KJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-99, AQs, AJs, KQs, AKo, 87s, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'AKo, QQ-88, AQs, AJs, ATs, KQs, KJs, KTs',
          },
        },
      },
      CO: {
        gto: {
          size: 20,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : ATs, KJs",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'QQ+, AKs, AKo',
            '4betlight': 'AJs, KQs',
            call:    'JJ-TT, AQs, 99:0.5',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, AKo, AQo:0.5',
            call:   'JJ-99, AQs, AJs, ATs, KQs, KJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-99, AQs, AJs, KQs, AKo, 87s, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'AKo, QQ-88, AQs, AJs, ATs, KQs, KJs, KTs',
          },
        },
      },
      BU: {
        gto: {
          size: 20,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : AQo, ATs, KJs",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'QQ+, AKs, AKo, JJ:0.5',
            '4betlight': 'AJs, KQs',
            call:    'TT-99, AQs, JJ:0.5',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ:0.5, AKs, AKo, AQo:0.5, KQo:0.5',
            call:   'JJ:0.5, TT-99, AQs, AJs, ATs, KQs, KJs, QJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-99, AQs, AJs, KQs, AKo, 87s, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'AKo, QQ-88, AQs, AJs, ATs, KQs, KJs, KTs, QJs',
          },
        },
      },
      SB: {
        gto: {
          size: 22,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : AKo en 4bet à 100 % (ils paient les 4bets avec pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'KK+, AKs, AKo',
            '4betlight': 'A5s, KJs',
            call:    'QQ-TT, AQs-AJs, KQs',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ:0.5, AKs, AKo, AQo:0.5',
            call:   'JJ:0.5, TT-99, AQs, AJs, ATs, KQs, KJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-99, AQs, AJs, KQs, AKo, 87s, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK',
            call:   'AKs, AKo, QQ-88, AQs, AJs, ATs, KQs, KJs, KTs',
          },
        },
      },
      BB: {
        gto: {
          size: 23,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : AKo en 4bet à 100 % (ils paient les 4bets avec pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'KK+, AKs, AKo',
            '4betlight': 'A5s, KJs',
            call:    'QQ-TT, AQs-AJs, KQs',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ:0.5, AKs, AKo, AQo:0.5',
            call:   'JJ:0.5, TT-99, AQs, AJs, ATs, KQs, KJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-99, AQs, AJs, KQs, AKo, 87s, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK',
            call:   'AKs, AKo, QQ-88, AQs, AJs, ATs, KQs, KJs, KTs',
          },
        },
      },
    },
    HJ: {
      CO: {
        gto: {
          size: 20,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : AQo, ATs, KTs ; passés en call : TT",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'AJs, KQs',
            call:    'TT-99, AQs, KJs',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ, AKs, AKo, AQo',
            call:   'TT-88, AQs, AJs, ATs, KQs, KJs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-88, AQs, AJs, KQs, AKo, 87s, 76s, 65s, 54s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs, AKo',
            call:   'QQ-77, AQs, AJs, ATs, KQs, KJs',
          },
        },
      },
      BU: {
        gto: {
          size: 20,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : AQo, ATs, KTs ; passés en call : TT",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'AJs, KQs',
            call:    'TT-88, AQs, KJs',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-77, AQs, AJs, ATs, KQs, KJs, KTs, QJs, QTs, AKo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-88, AQs, AJs, KQs, AKo, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ, AKs, AJs:0.5, ATs:0.5, KQs:0.5, AKo, AQo, AJo:0.5, KQo',
            call:   'TT-88, AQs, AJs:0.5, ATs:0.5, KQs:0.5, KJs, KTs, QJs, QTs',
          },
        },
      },
      SB: {
        gto: {
          size: 22,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : AKo en 4bet à 100 % (ils paient les 4bets avec pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'QQ+, AKs, AKo',
            '4betlight': 'A5s, KJs, AQo',
            call:    'JJ-99, AQs-AJs, KQs',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK',
            call:   'QQ-77, AKs, AQs, AJs, ATs, KQs, KJs, AKo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs, AKo',
            call:   'QQ-88, AQs, AJs, KQs, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ, AKs, AJs:0.5, KTs:0.5, AKo, AQo:0.5',
            call:   'TT-88, AQs, AJs:0.5, ATs, KQs, KJs',
          },
        },
      },
      BB: {
        gto: {
          size: 23,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : AKo en 4bet à 100 % (ils paient les 4bets avec pire)",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'KK+, AKs, AKo',
            '4betlight': 'A5s, KTs, AQo',
            call:    'QQ-99, AQs-ATs, KJs+, QJs:0.5',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK',
            call:   'QQ-77, AKs, AQs, AJs, ATs, KQs, KJs, AKo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs, AKo',
            call:   'QQ-88, AQs, AJs, KQs, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ, AKs, AJs:0.5, KTs:0.5, AKo, AQo:0.5',
            call:   'TT-88, AQs, AJs:0.5, ATs, KQs, KJs',
          },
        },
      },
    },
    CO: {
      BU: {
        gto: {
          size: 22,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : AJo, JTs, KTs ; passés en call : TT",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'ATs, A5s, AQo',
            call:    'TT-88, AQs-AJs, KJs+, QJs, 77:0.5',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, AKo',
            call:   'JJ-77, AQs, AJs, ATs, KQs, KJs, KTs, QJs, QTs, JTs',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, A9s, A5s, AKo, AQo',
            call:   'JJ-88, AQs, AJs, ATs, KQs, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ, TT, AKs, A9s:0.5, A5s:0.5, AKo, AQo, AJo, KQo',
            call:   '99, 88, AQs, AJs, ATs, KQs, KJs, KTs, QJs',
          },
        },
      },
      SB: {
        gto: {
          size: 22,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'ATs, A5s, KTs, AQo',
            call:    'TT-88, AQs-AJs, KJs+, JTs, QJs:0.5',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-77, AQs, AJs, ATs, KQs, KJs, KTs, AKo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs',
            call:   'JJ-88, AQs, AJs, KQs, AKo, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, KTs, AKo, AJo:0.5, KQo:0.5',
            call:   'JJ-88, AQs, AJs, ATs, KQs, KJs, AQo',
          },
        },
      },
      BB: {
        gto: {
          size: 23,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'QQ+, AKs, AKo',
            '4betlight': 'A9s, A5s, K9s, AQo',
            call:    'JJ-88, AQs-ATs, KTs+, QJs, JTs',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs',
            call:   'QQ-77, AQs, AJs, ATs, KQs, KJs, KTs, AKo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs',
            call:   'JJ-88, AQs, AJs, KQs, AKo, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, KTs, AKo, AJo:0.5, KQo:0.5',
            call:   'JJ-88, AQs, AJs, ATs, KQs, KJs, AQo',
          },
        },
      },
    },
    BU: {
      SB: {
        gto: {
          size: 22,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés :  ; passés en call : AJo, KQo",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'A8s',
            call:    'TT-66, AQs-A9s, A5s, KTs+, QTs+, JTs, T9s, 87s, 76s, AQo-AJo, KQo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, JJ:0.4987, AKs, A9s, A8s:0.4960, AKo, AQo:0.5',
            call:   'JJ:0.4987, TT, 99, AQs, AJs, 88, ATs, KQs, 77, KJs:0.5, AQo:0.5, 76s, 65s, 54s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs, AKo',
            call:   'QQ, JJ, TT, 99, AQs, AJs, 88, ATs, KQs, 77, 66, KJs, KTs, QJs, QTs, JTs, AQo, T9s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, A9s, A8s:0.5, QTs:0.5, AQo:0.5, AJo:0.5',
            jam:    'JJ, TT, AKo',
            call:   '99, AQs, AJs, 88, ATs, KQs, KJs, KTs, QJs, QTs:0.5, JTs, AQo:0.5',
          },
        },
      },
      BB: {
        gto: {
          size: 23,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés :  ; passés en call : AJo, KQo",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'JJ+, AKs, AKo',
            '4betlight': 'A8s, K9s',
            call:    'TT-66, AQs-A9s, A5s-A4s, KTs+, QTs+, JTs, T9s, 87s, 76s, AQo-AJo, KQo',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, AKo',
            call:   'TT-55, AQs, AJs, ATs, A9s, KQs, KJs, KTs, QJs, QTs, JTs, AQo',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, A8s, A5s, K9s, AKo, AQo:0.5',
            call:   'JJ-77, AQs, AJs, ATs, A9s, KQs, KJs, KTs, QJs, AQo:0.5, 87s, 76s, 65s, 54s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, A8s, K9s, AQo:0.5, AJo:0.5, KQo',
            jam:    'JJ, TT, AKo',
            call:   '99-66, AQs, AJs, ATs, A9s, A5s, KQs, KJs, KTs, QJs, QTs, JTs, AQo:0.5',
          },
        },
      },
    },
    SB: {
      BB: {
        gto: {
          size: 22.5,
          notes: [
            "Field (PT4) : les regs 3bettent 20-35 % de moins que GTO (vs LJ 6,4 %, HJ 7,1 %, CO 8,7 %, BU 11,8 %, SB 13,6 %) -> leurs 3bets sont plus forts",
            "Face à ton 4bet : 46 % fold / 44 % call / 10 % 5bet (GTO 53 / 21 / 27) -> peu de 4bet light (surtout offsuit), 4bet value un peu plus large",
            "Changements du 28/11/2026 : 4bet light retirés : ATo, KJo, AJo, KQo ; 99 passe de 4bet value à call",
            "Source : PT4 NL10+ 6-max, 28 100 mains (analyse du 28/11/2026).",
          ],
          actions: {
            '4bet':  'TT+, AQs+, AKo',
            '4betlight': 'A6s, A4s, K5s, AQo',
            call:    '99-55, AJs-A7s, A5s, K9s+, Q9s+, J9s+, T9s',
          },
        },
        aggro: {
          size: 27,
          actions: {
            jam:    'AKo, TT, 99',
            '4bet': 'AA, KK, QQ, JJ, AKs, AQs, A6s, A4s, Q9s:0.5, K5s, AQo, AJo, ATo:0.5, KQo, KJo:0.5',
            call:   'AJs, 88, ATs, A9s, A8s, KQs, 77, A7s, KJs, KTs, A5s, K9s, QJs, 66, QTs, Q9s:0.5, JTs, 55, J9s:0.5, T9s',
          },
        },
        nit: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, QQ, AKs, AQs, A6s, A5s, A4s, AKo, K5s, AQo, AJo, KQo',
            call:   'JJ, TT, 99, AJs, 88, ATs, KQs, 77, KJs, 76s, 65s',
          },
        },
        fish: {
          size: 27,
          actions: {
            '4bet': 'AA, KK, AKs, AKo',
            call:   'QQ, JJ, TT, 99, AQs, AJs, 88, ATs, KQs, 77, 66, 55, KJs, AQo',
          },
        },
      },
    },
  },  // Squeeze : un vilain ouvre, un autre call, puis le héros relance.
  // Seuls les profils définis ici sont proposés dans le menu pour le spot.
  squeeze: {
    BU: {
      LJ: {
        HJ: SQUEEZE_BU_VS_EARLY,
        CO: SQUEEZE_BU_VS_EARLY,
      },
      HJ: {
        CO: {
          gto: {
            size: 13,
            actions: {
              squeeze:   'JJ+, AKs, AQs, A9s, A5s, A4s, K9s, AKo, AQo, KQo, ' +
                         'AJs:0.5, ATs:0.5, KQs:0.5, KJs:0.5, KTs:0.5, QJs:0.5, AJo:0.5, 76s:0.5, 65s:0.5',
              callwhale: 'TT-66, AJs, ATs, KQs, KJs, KTs, QJs, QTs, JTs',
            },
          },
        },
      },
    },
    SB: {
      CO: {
        BU: {
          gto: {
            size: 15,
            actions: {
              squeeze:   '99+, ATs+, A5s, A4s, KTs+, QTs+, JTs, T9s, AQo+, KQo, AJo:0.5',
              callwhale: 'K8s-K2s, Q8s, J8s, ATo, KTo, QTo, JTo, KJo, QJo',
            },
          },
        },
      },
    },
    BB: {
      CO: {
        BU: {
          gto: {
            size: 15,
            actions: {
              squeeze:   'TT+, AKs, AQs, KQs, AKo, AQo, ' +
                         'AJs:0.5, ATs:0.5, A4s:0.5, KJs:0.5, KTs:0.5, QJs:0.5, QTs:0.5, JTs:0.5, T9s:0.5, KQo:0.5, AJo:0.5',
              call:      '99-22, A9s-A2s, AJs, ATs, K9s, KJs, KTs, Q9s, QJs, QTs, J9s, JTs, T9s, T8s, 98s, 97s, ' +
                         '87s, 86s, 76s, 75s, 65s, 64s, 54s, 53s, 43s, KQo, AJo',
              callwhale: 'K8s-K2s, Q8s, J8s, ATo, KTo, QTo, JTo, KJo, QJo',
            },
          },
        },
      },
    },
  },
};
// Iso sur limp : un seul vilain limp avant le héros. Pour LJ/HJ/CO/BU/SB en tant que héros, même
// range quel que soit le limpeur (toujours en position postflop sur lui) : objet partagé ci-dessous,
// référencé pour chaque position de limpeur possible (voir CLAUDE.md).
const ISO_HJ = {
  limp528: {
    size: 3.5,
    actions: {
      iso: '55+, A2s+, K8s+, Q9s+, JTs, ATo+, KTo+, QJo',
    },
  },
  limp050: {
    size: 3.5,
    actions: {
      iso:   '66+, A4s+, K9s+, QTs+, JTs, AJo+, KQo',
      large: '55, A3s, ATo',
    },
  },
};
const ISO_CO = {
  limp528: {
    size: 3.5,
    actions: {
      iso: '55+, A2s+, K8s+, Q9s+, J9s+, T9s, A8o+, KTo+, QTo+',
    },
  },
  limp050: {
    size: 3.5,
    actions: {
      iso:   '66+, A3s+, K9s+, Q9s+, JTs, T9s, ATo+, KJo+',
      large: '55, A2s, K8s, QJo',
    },
  },
};
const ISO_BU = {
  limp528: {
    size: 4,
    actions: {
      iso: '55+, A2s+, K2s+, Q5s+, J8s+, T8s+, 98s, 87s, 76s, 65s, 54s, A4o+, KTo+, QTo+, JTo',
    },
  },
  limp050: {
    size: 4,
    actions: {
      iso:   '44+, A2s+, K8s+, Q9s+, J9s+, T9s, A8o+, KJo+, QJo',
      large: 'K7s, KTo, QTo, 98s',
    },
  },
};
const ISO_SB = {
  limp528: {
    size: 5,
    actions: {
      iso: '66+, A4s+, K5s+, QTs+, JTs, T9s, ATo+, KJo+',
    },
  },
  limp050: {
    size: 5,
    actions: {
      iso:   '66+, A4s, A5s, A7s+, K9s+, Q9s+, J9s+, T9s, AJo+, KQo',
      large: '55, A6s, ATo',
    },
  },
};
// BB face à un limpeur "en position" (LJ/HJ/CO/BU : ils auront la position postflop sur BB).
const ISO_BB_VS_IP = {
  limp528: {
    size: 5,
    actions: {
      iso:   '22+, A7s+, KTs+, QTs+, JTs, T9s, AKo',
      large: 'A2s-A6s, K9s, Q9s, J9s',
    },
  },
  limp050: {
    size: 5,
    actions: {
      iso:   '88+, A8s+, K9s+, QTs+, JTs, AQo+',
      large: '77-66, T9s',
    },
  },
};

window.RANGES.iso = {
  HJ: { LJ: ISO_HJ },
  CO: { LJ: ISO_CO, HJ: ISO_CO },
  BU: { LJ: ISO_BU, HJ: ISO_BU, CO: ISO_BU },
  SB: { LJ: ISO_SB, HJ: ISO_SB, CO: ISO_SB, BU: ISO_SB },
  // BB vs SB (BB aura la position postflop) : range bien plus large, différente par profil de limpeur.
  BB: {
    LJ: ISO_BB_VS_IP,
    HJ: ISO_BB_VS_IP,
    CO: ISO_BB_VS_IP,
    BU: ISO_BB_VS_IP,
    SB: {
      limp0100: {
        size: 7,
        sizes: { large: 4 },
        actions: {
          iso:   'AA, KK, QQ, JJ, AKs, AQs, AJs, AKo, AQo, AJo, T2s, 93s, 92s, K6o, 83s, K5o, 82s, K4o, ' +
                 'Q6o, 73s, K3o, Q5o, 72s, J6o, K2o, Q4o, J5o, Q3o, 62s, J4o, Q2o, T6o, J3o, T5o, J2o, ' +
                 'T4o, 95o, T3o, 94o, T2o, 93o, 84o, 92o, 83o, 74o, 82o, 73o, 72o, 63o, 62o, 53o, 52o',
          large: 'TT, 99, 88, ATs, A9s, A8s, KQs, 77, A7s, KJs, A6s, KTs, A5s, K9s, QJs, 66, A4s, K8s, ' +
                 'QTs, A3s, K7s, Q9s, A2s, JTs, K6s, Q8s, 55, J9s, Q7s, J8s, J7s, T9s, 44, ATo, T8s, ' +
                 'A9o, T7s, 98s, A8o, KQo, 33, 97s, A7o, KJo, KTo, 87s, QJo, 22, QTo, 76s, JTo, 65s, 54s',
        },
      },
      limp1660: {
        size: 7,
        sizes: { large: 4 },
        actions: {
          iso:   'AA, KK, QQ, JJ, TT, 99, AKs, AQs, AJs, 88, ATs, A9s, A8s, KQs, 77, 66, 55, AKo, AQo, AJo, ' +
                 '44, ATo, A9o, A8o, 33, 22, T2s, 93s, 92s, K6o, 83s, K5o, 82s, K4o, Q6o, 73s, K3o, Q5o, ' +
                 '72s, J6o, K2o, Q4o, J5o, Q3o, 62s, J4o, Q2o, T6o, J3o, T5o, J2o, T4o, 95o, T3o, 94o, ' +
                 'T2o, 93o, 84o, 92o, 83o, 74o, 82o, 73o, 64o, 72o, 63o, 62o, 53o, 52o',
          large: 'A7s, KJs, A6s, KTs, A5s, K9s, QJs, A4s, K8s, QTs, A3s, K7s, Q9s, A2s, JTs, K6s, Q8s, ' +
                 'J9s, K5s, Q7s, J8s, K4s, Q6s, J7s, K3s, Q5s, T9s, J6s, K2s, Q4s, T8s, J5s, T7s, 98s, ' +
                 'KQo, T6s, 97s, A7o, KJo, 96s, A6o, KTo, 87s, A5o, K9o, QJo, 86s, QTo, 85s, Q9o, 76s, ' +
                 'JTo, 75s, J9o, 65s, T9o, 64s, 54s',
        },
      },
      limp037: {
        size: 7,
        sizes: { large: 4 },
        actions: {
          iso:   'AA, KK, AKs, AKo, A3o, K7o, A2o, K6o',
          large: 'QQ, JJ, TT, 99, AQs, AJs, 88, ATs, A9s, A8s, KQs, 77, KJs, KTs, K9s, QJs, QTs, Q9s, ' +
                 'JTs, J9s, AQo, AJo, T9s, ATo, KQo',
        },
      },
    },
  },
};
