# Open Road

Un bac à sable de conduite dans le navigateur, construit autour d'une **physique automobile réaliste et de vrais dégâts de collision**. Un monde ouvert de 4 km avec des montagnes, des routes de campagne, une ville, deux circuits et des lieux à visiter, des obstacles pour démolir les voitures, trois voitures détaillées retravaillées dans Blender, et un **F-16 Fighting Falcon** à piloter depuis l'aérodrome (postcombustion, commandes de vol électriques, virages à 9 g, Mach 1), avec un modèle de vol construit surface par surface et des ailes, un empennage et un train qui se détachent. Tout tourne dans le navigateur : Three.js pour le rendu, Rapier (WASM) pour la physique des corps rigides, et du code maison pour les pneus, la transmission, l'aérodynamique, les zones de déformation et l'écrasement de la carrosserie.

**Jouer :** https://daranjacquet.github.io/open-road/

| Berline sportive (4 roues motrices, répartie vers l'arrière) | Tout-terrain (4x4) | Supercar (moteur central, 4 roues motrices) |
| --- | --- | --- |
| ![berline](docs/sedan.jpg) | ![tout-terrain](docs/offroad.jpg) | ![supercar](docs/supercar.jpg) |
| ![berline, arrière](docs/sedan_rear.jpg) | ![tout-terrain, arrière](docs/offroad_rear.jpg) | ![supercar, arrière](docs/supercar_rear.jpg) |

| Berline à 65 km/h dans un mur : capot ouvert, aile froissée, compartiment moteur à nu | 4x4 à 90 km/h dans le même mur : capot ouvert, calandre enfoncée |
| --- | --- |
| ![berline dans un mur](docs/crash-sedan-wall.jpg) | ![4x4 dans un mur](docs/crash-offroad-wall.jpg) |
| **Supercar à 120 km/h : l'avant écrasé** | **4x4 projeté de côté à 45 km/h : portière enfoncée, vitre étoilée** |
| ![supercar dans un mur](docs/crash-supercar-wall.jpg) | ![choc latéral](docs/crash-offroad-side.jpg) |
| **Le F-16 juste après le décollage de la piste 27** | **La ville et ses tours jumelles** |
| ![F-16](docs/aircraft.jpg) | ![ville](docs/city.jpg) |
| **Le circuit de drift** | **Montalto, le village perché** |
| ![circuit de drift](docs/drift.jpg) | ![Montalto](docs/montalto.jpg) |

## Commandes

Les touches sont données par leur position sur un clavier QWERTY, avec entre parenthèses la lettre d'un clavier AZERTY quand elle est différente.

| Action | Clavier | Manette |
| --- | --- | --- |
| Accélérer | `W` (`Z`) / `Haut` | gâchette droite |
| Freiner, puis reculer | `S` / `Bas` | gâchette gauche |
| Tourner | `A` (`Q`) `D` / `Gauche` `Droite` | stick gauche |
| Frein à main (débraie aussi) | `Espace` | `A` ou `X` |
| Monter / descendre un rapport (boîte manuelle ; la marche arrière et la première se passent même en roulant) | `E` / `Q` (`A`) | `RB` / `LB` |
| Menu pause (reprendre, paramètres) | `Échap` | |
| Garage (réglages et options) | `G` | |
| Faire tourner la voiture en l'air (tangage avec avancer/freiner, roulis avec gauche/droite) | les mêmes touches, en l'air | |
| Remettre la voiture sur ses roues | `R` | `Y` |
| Réparer sur place | `F` (ou le bouton à l'écran) | |
| Réparer et revenir sur la route la plus proche | `Maj+R` | |
| No clip : traverser tout, sans collisions | `X` | |
| Enregistrer son point de spawn ici / y retourner | `K` / `J` (ou le menu *Go to* du garage) | |
| Caméra (poursuite, capot, pare-chocs) | `C` | `B` |
| Tourner la caméra autour de la voiture / zoomer | clic droit maintenu en bougeant / molette | |
| Se téléporter au lieu suivant | `T` (ou le menu du garage) | |
| Carte (cliquer sur un lieu pour y aller) | `N` | |
| Véhicule suivant : les voitures, puis le F-16 (garde la position, l'assiette, la vitesse et la rotation, même à l'envers) | `V` (ou le menu) | |
| Remettre en place les voitures cibles | `B` | |
| Couper le son | `M` (`,`) | |
| Infos de débogage | `F3` | |
| Monter dans l'avion (voiture arrêtée à côté) | `Entrée` | `Start` |

Toutes les touches se changent dans **Échap > Paramètres > Commandes** : deux touches par action, enregistrées dans le navigateur. La ligne d'aide en haut de l'écran suit vos touches et affiche les lettres de votre clavier.

La boîte est automatique par défaut (manuelle dans le garage). La direction est assistée : tenir une direction demande aux pneus avant leur meilleure adhérence, quelle que soit la vitesse, et les roues contre-braquent d'elles-mêmes quand l'arrière glisse. Toutes les aides se baissent dans le garage.

- **En l'air**, les touches font tourner la voiture, comme dans GTA : une touche tenue part doucement puis accélère jusqu'à pleine vitesse en environ une seconde, si bien qu'un appui bref ne fait que corriger. Elles n'agissent que si rien ne touche : aucune roue au sol et la carrosserie en contact avec rien, sauf sur le flanc ou sur le toit, où elles permettent de se remettre sur ses roues. Une touche déjà tenue au décollage ne fait rien tant qu'elle n'est pas relâchée puis appuyée à nouveau (à fond sur un tremplin, la voiture ne bascule pas).
- **Marche arrière en roulant vers l'avant** (ou première en reculant), à fond : le moteur monte au rupteur, les roues motrices tournent dans l'autre sens et la voiture freine sur ses pneus, comme un burn.
- **Donuts** : à l'arrêt, plein gaz et braquage à fond en première, la voiture tourne autour de ses roues avant.
- **No clip** (`X`) : la voiture flotte à travers les bâtiments, les arbres et le sol, translucide pour qu'on le voie. Avancer/freiner la déplacent, gauche/droite la font tourner, `Espace`/`Ctrl` la montent et la descendent, `Maj` va quatre fois plus vite. `X` à nouveau la repose sur le sol en dessous.
- **Point de spawn** : `K` enregistre l'endroit où se trouve la voiture et sa direction, `J` vous y ramène depuis n'importe où (même depuis l'avion). Il est gardé d'une visite à l'autre.

### Menu pause

`Échap` arrête le jeu (physique et son) sur un menu simple : *Reprendre* et *Paramètres*. Les paramètres sont rangés en trois onglets :

- **Commandes** : vitesse du volant au clavier, sensibilité de la souris, caméra inversée, et toutes les touches (cliquer sur une touche puis appuyer sur la nouvelle ; `Échap` annule, `Retour arrière` efface ; *Touches par défaut* remet tout).
- **Affichage** : champ de vision, ligne d'aide des touches, minicarte, échelle de résolution, effets, heure, avancée de l'heure, météo et circulation.
- **Son** : volume général, un volume par type de son (moteurs, pneus et route, chocs et dégâts, vent, circulation) et coupure du son.

### Piloter le F-16

Le chasseur attend au bout de la **piste 27** de l'aérodrome (ou téléportez-vous sur *Fly the F-16*). Approchez-vous en voiture et appuyez sur `Entrée` ; `Entrée` à nouveau, arrêté au sol, pour en descendre (votre voiture attend après le bout de l'aile gauche).

| Action | Clavier | Manette |
| --- | --- | --- |
| Manche en arrière (cabrer) / en avant (piquer) | `S` `Bas` / `W` (`Z`) `Haut` | stick gauche |
| Roulis à gauche / à droite (oriente la roue avant au sol) | `A` (`Q`) `D` / `Gauche` `Droite` | stick gauche |
| Palonnier à gauche / à droite (pivote sur place à l'arrêt) | `Q` (`A`) / `E` | `LB` / `RB` |
| Plus / moins de gaz (la manette reste où on la laisse ; la postcombustion s'allume après 85 %) | tenir `Maj` / `Ctrl` | gâchette droite / gauche |
| Freins de roues au sol, aérofrein en vol | `Espace` | `A` |
| Vue : poursuite ou cockpit | `C` | `B` |
| Moteur boosté (poussée x2) / d'origine (par défaut) | `B` | |
| Vol arcade (par défaut) / simulation | `H` | |
| Retour à la piste 27, réparé | `R` | `Y` |
| Réparer sur place | `F` | |

Un décollage : plein gaz avec la postcombustion (`Maj` tenu jusqu'à 100 %), tenir l'axe avec le palonnier, tirer le manche vers 270 km/h ; il quitte le sol après environ 330 m (500 m à la puissance militaire, 85 %) et monte à 20 degrés. Il atteint environ Mach 0,95 au niveau de la mer à sec et dépasse tout juste Mach 1 avec la postcombustion (Rapier limite chaque corps à 400 m/s, Mach 1,18). Pour atterrir, revenez sur la **piste 09** par l'ouest (les collines à l'est de l'aérodrome montent à 180 m) vers 300 km/h, gaz réduits, aérofrein si on arrive vite ; les freins l'arrêtent en quelques centaines de mètres.

Le **vol arcade** est activé par défaut (`H` passe en simulation) et se pilote comme dans GTA : l'avion va où pointe son nez (la vitesse suit le nez à quelques degrés près au lieu de continuer sur l'ancienne trajectoire), l'inclinaison seule le fait tourner (environ 25 degrés par seconde à 60 degrés d'inclinaison), le manche tourne le nez à environ 75 degrés par seconde quelle que soit la vitesse (un looping en 5 s environ au-dessus de 60 m), les virages serrés coûtent peu de vitesse, il roule à environ 180 degrés par seconde et garde l'inclinaison où on le laisse, et il ne décroche pas (lent, sous 250 km/h environ, il s'enfonce mollement) ; à l'arrêt au sol, le palonnier le fait pivoter ; et le pilotage ne le casse jamais, quelle que soit la vitesse (seuls les chocs le font).

En **simulation**, ce sont les surfaces qui le font voler, à travers une loi de commandes électriques comme la vraie : le manche demande un facteur de charge (1 g au centre, 9 g tiré à fond, -3 g poussé à fond) et le calculateur de vol braque l'empennage monobloc pour le tenir, avec un limiteur d'incidence à 25 degrés. Sans lui, un manche tiré à fond à 1 000 km/h atteindrait 20 g et plierait les ailes.

Les instruments (en bas à droite) : horizon artificiel, vitesse en km/h et en Mach, altitude en pieds, vitesse verticale, cap, facteur de charge, régime du moteur (N, % de tours), manette des gaz, voyant de postcombustion. En bas à gauche, une vue de dessus du chasseur montre chaque pièce qui s'est détachée.

### Garage

Le panneau en haut à droite (`G`) choisit le véhicule (les trois voitures et le F-16, qui reprennent là où vous êtes, à votre vitesse) et règle la voiture en direct, en enregistrant les réglages par voiture. Les curseurs gardent leur plage, mais une valeur tapée dans une case est prise telle quelle, même hors de la plage (une grandeur positive comme la masse ou la puissance est tenue à un dixième du minimum de son curseur, pour ne jamais atteindre zéro). Les noms du panneau sont en anglais :

- **Mes presets** (vos propres réglages) : donnez un nom au réglage actuel et enregistrez-le ; chaque preset a sa ligne pour le recharger (rapport de pont compris) ou le supprimer. Ils sont gardés par voiture (puissance, masse et pneus sont propres à chaque modèle) et d'une visite à l'autre.
- **Setups** (réglages tout faits) : Stock, **Drift** (propulsion, différentiel soudé, 58 degrés de braquage, carrossage à l'avant, voies avant élargies, arrière qui décroche facilement, gros frein à main, sans aide à la stabilité), **Rally** (4 roues motrices réparties vers l'arrière, différentiel presque bloqué, suspension souple et haute, pneus terre qui gardent leur adhérence en glisse, aide au drift au maximum : glisse facilement sur la terre ou l'asphalte et tient encore 1,4 g en virage) et **Track** (plus ferme et plus bas, pneus plus larges, plus d'adhérence et d'appui).
- **Steering** (direction) : braquage, assistance de direction, aide à la stabilité, contrôle de la glisse, vitesse de direction, **adhérence arcade**, **aide au drift**.
- **Engine** (moteur) : puissance, couple, régime maximal. Augmenter la puissance augmente le couple dans la même proportion et allonge le rapport de pont (tant que vous ne le réglez pas vous-même), pour qu'un moteur plus fort atteigne une vitesse de pointe plus haute au lieu de buter sur le rupteur en dernier rapport.
- **Driveline** (transmission) : traction, propulsion ou 4 roues motrices, répartition avant/arrière, blocage du différentiel, rapport de pont, boîte automatique ou manuelle.
- **Suspension** : hauteur de caisse, ressorts, amortisseurs, barres antiroulis. **Wheels and tyres** (roues et pneus) : voies, carrossage, largeur des pneus, adhérence, équilibre de l'adhérence arrière, adhérence en glisse, adhérence sur terre et herbe.
- **Brakes** (freins) : puissance, répartition, frein à main. **Chassis** : masse, répartition des masses, appui, traînée (Cd A : baissez-la et la voiture va plus vite, l'étagement suit). **Driving aids** (aides) : antipatinage, ABS, ESP.

### La carte

Un monde de 4 km sur 4 km avec des collines, une chaîne de montagnes et une couronne de sommets sur les bords. La minicarte (en bas à gauche) tourne avec la voiture ; `N` ouvre la carte entière, où cliquer sur un lieu vous y emmène. Sortir de la carte ou tomber dans le lac remet la voiture, réparée, au dernier endroit où elle était sur la terre ferme.

- **Stunt park** : une méga-rampe, un saut au-dessus de bus, des tremplins et un virage relevé, avec les deux voitures cibles (`B` les remet en place).
- **Ville** : un quadrillage d'avenues et de rues avec des trottoirs surélevés, deux cents immeubles environ qui grandissent vers le centre, des boutiques au rez-de-chaussée, des arbres d'alignement, une place centrale avec une fontaine, les **tours jumelles du World Trade Center** (417 m, la tour nord avec son antenne) juste au sud, une tour de 170 m, un **parking à étages où l'on peut monter en voiture**, des parcs et des parkings, des marquages au sol, des passages piétons et des lignes d'arrêt, des feux qui changent, des panneaux stop et de limitation de vitesse, et des lampadaires. Lampadaires et panneaux tombent quand on les percute.
- **Routes de campagne** (13 km) : un **col** en lacets avec un viaduc jusqu'à un belvédère au sommet, vers 80 m, une route du lac, une route au sud qui passe par la ferme et l'aérodrome, une route forestière, des pistes en gravier ; des glissières là où le terrain plonge, des panneaux de direction aux carrefours.
- **Spéciale de rallye** (2,6 km) : du nord de la ville jusqu'à la boucle au pied des montagnes, à travers des collines boisées (70 m de dénivelé), asphalte et gravier en alternance, chronométrée entre une arche START et une arche FINISH. **Piste forestière** (1,5 km) : une étroite piste en gravier qui monte et descend les collines raides du bord ouest (pentes jusqu'à 20 %), pour le 4x4 et les réglages rallye, chronométrée aussi. Les deux sont sur la carte et dans les téléportations ; les meilleurs temps sont gardés par voiture.
- **Lieux** : un **village au bord du lac** avec une église et une jetée sur laquelle on peut rouler, une station-service, un **aérodrome** (ci-dessous), une **ferme** au milieu des champs, une **carrière** avec des sauts et des buttes de terre, le **belvédère** du sommet.
- **Aérodrome** : piste 09/27 de 1 320 m sur 45 m, marquée comme une vraie (bandes de seuil, numéros de piste, zone de toucher, plots de visée, axe, bords), prolongements d'arrêt à chevrons jaunes, feux de bord, de seuil, d'extrémité et d'approche, un **PAPI** à chaque bout dont les quatre feux passent vraiment au blanc ou au rouge selon votre angle d'approche, des manches à air, un taxiway parallèle avec son axe, des feux bleus de bord, des points d'attente et des panneaux de piste rouges, une aire de stationnement avec ses places et deux SR22 garés, des hangars et une tour de contrôle. Les approches sont dégagées d'arbres. Les voitures peuvent utiliser la piste pour des essais de vitesse de pointe.
- **Des gratte-ciel qui s'effondrent** : les tours jumelles, la tour de 170 m et les immeubles de 60 m et plus. Leur rez-de-chaussée est un anneau de pans de mur autour d'un noyau : percutez-en un assez fort et il cède (l'énergie cinétique de la voiture contre la résistance du pan, le reste se reportant sur ses voisins) ; vers 60 km/h un pan tombe, et vers 100 km/h un immeuble de 70 m s'effondre d'un seul coup (les tours jumelles encaissent deux ou trois chocs à 200 km/h). Si tout un côté cède, ou presque un tiers de l'anneau, la tour tombe : elle se brise en morceaux de 8 à 20 m environ (des tranches d'étages coupées en quartiers autour de l'axe, chacun recoupé à mi-rayon, jusqu'à 320 par tour) qui basculent vers le côté qui a cédé et s'abattent sur la ville dans un nuage de poussière, en écrasant ce qui se trouve dessous. Les morceaux d'un effondrement sont dessinés ensemble, en un seul maillage par matériau (quelques appels de dessin pour des centaines de morceaux), et les décombres immobiles deviennent statiques, si bien qu'une tour tombée ne coûte presque plus rien au bout d'une dizaine de secondes. **Foncez dedans avec le F-16** (à partir de 65 nœuds environ, à n'importe quelle hauteur au-dessus de 5 m) et elle casse là où elle a été touchée : le haut bascule dans le sens du vol, et deux secondes plus tard le tronçon restant et le rez-de-chaussée tombent aussi. L'avion ne s'arrête pas net : il traverse la tour avec l'énergie qu'il n'a pas dépensée à la casser, et traverse les blocs qui tombent (sauf sur les tours jumelles, `passThrough: false`). Derrière le mur du rez-de-chaussée se trouve le noyau en béton, si bien qu'une voiture qui enfonce un pan s'y arrête au lieu de passer sous la tour. Chaque tour a une règle qui dit quels véhicules peuvent la casser (`breakers` dans `src/world/skyscrapers.ts`) : tous par défaut, seulement les voitures pour les tours jumelles (le jeu ne met pas en scène les attentats du 11 septembre). Les décombres immobiles deviennent statiques (les voitures butent dessus), mais l'avion les remet en mouvement : ce qu'il touche et les morceaux immobiles dans un rayon de 25 m se libèrent, si bien qu'un morceau resté en équilibre sur le tas peut être abattu. Se téléporter n'importe où remet toutes les tours debout. Les autres bâtiments sont indestructibles.
- **Forêts** d'environ 50 000 arbres (qu'on peut percuter), plus denses sur les collines et les montagnes : sapins, pins, jacarandas et arbres tordus scannés (Poly Haven), dessinés en imposteurs (8 vues rendues chacun, ombres tournées vers le soleil) jusqu'à 2,4 km et en modèles complets à moins de 45 m, avec un sous-bois de jeunes arbres et d'arbustes ; rochers, pierres moussues, souches, troncs, fougères et orties scannés selon le milieu (falaises, côte, forêt, prairie). Les arbres des rues de la ville sont aussi des arbres scannés.
- **Montalto**, un village perché au sud sur un plateau à 130 m : un réseau serré de rues pavées (un corso d'une porte à l'autre, des rues sous les remparts, des ruelles transversales, des rues intérieures) bordées de hautes maisons ocre, terre cuite, crème et rose, une place avec l'église, son clocher et une fontaine, la mairie crénelée et sa tour, des remparts autour du sommet avec une porte fortifiée sur chaque route, des vignes, des oliviers et des cyprès sur les pentes, et des lanternes le long des rues pavées (qui tombent comme les autres lampadaires). Quatre routes sinueuses y montent en lacets (depuis l'autoroute, la côte sud, le circuit du Grand Prix et la ville).
- **Le nord** : les hameaux de Castelvecchio (sous un château en ruine sur sa butte, un chemin jusqu'à ses murs écroulés et son donjon) et de Pineta (entre l'autoroute et la côte nord), chacun avec son église, sur de nouvelles routes depuis de nouveaux échangeurs de l'autoroute.
- **Herbe en relief** autour de la caméra : des touffes de brins qui poussent sur les terrains dégagés (plus clairsemées sous les arbres, sur les sols poussiéreux et vers les sommets, aucune sur les routes, le sable, les champs ni les constructions), ondulent sous les rafales et se couchent sous la voiture.
- **Mer et lac** : la couleur et la transparence de l'eau viennent de la profondeur du fond (turquoise au-dessus du sable, bleu profond au large), les vagues montent sur les plages, et des rides dans tous les sens se calment avec la distance.
- **Sol** : herbe, sol forestier, boue, sable, roche, terre de champ et pavés photographiés (Poly Haven, ambientCG) mélangés sur le terrain, échantillonnés deux fois à des échelles différentes pour ne pas se répéter, avec leurs cartes de normales ; la roche est projetée sur trois axes sur les falaises. Les routes ont un grain d'asphalte photo et les vieux villages de vrais pavés ; les façades sont peintes sur de l'enduit, de la brique et du béton photo, les toits sont en tuiles et en ardoises photo. En dessous, herbe, sol forestier, champs, terre, sable, roche et neige se mélangent sur le terrain. De près, l'herbe montre ses touffes et ses brins et la terre son grain et ses cailloux, avec un relief qui accroche la lumière ; depuis le siège du conducteur, des touffes plus grosses et des plaques d'herbe plus sèche ou plus verte et de terre humide. Les chemins de terre sont en terre brune avec deux traces de roues tassées, un bombé plus meuble et de l'herbe qui pousse sur les bords. Tout cela vient d'un jeu de textures procédurales généré au chargement (`src/world/groundtex.ts`).
- **Jour et nuit, météo** : le soleil traverse le ciel (une journée complète en 24 minutes par défaut), nuits étoilées avec des fenêtres et des lampadaires allumés, phares ; temps dégagé, nuageux, pluie (routes mouillées, moins d'adhérence, flaques) ou brouillard, plus épais en montagne. *Garage > World* règle l'heure, la durée du jour, la météo et la circulation (le menu pause aussi, sauf la durée du jour).
- **Circulation** sur l'autoroute et les routes autour de vous, qu'on peut percuter : les trois voitures du joueur, simplifiées et repeintes une à une, roues qui tournent, feux allumés la nuit. Une voiture percutée devient une voiture complète, qui se froisse et perd des pièces comme la vôtre.
- **Son** : chaque moteur est synthétisé cylindre par cylindre sur le fil audio (`src/audio/engineSynth.ts`) : le quatre cylindres à plat turbo de la berline de rallye (collecteurs inégaux, sifflement, soupape de décharge, détonations), le V8 vilebrequin croisé du tout-terrain, le V12 de la supercar. Le rupteur, des ratés et un cognement quand le moteur est abîmé, le sifflement de la boîte. Le turbofan du F-16 (`src/audio/jetSynth.ts`) : grondement de l'échappement, scie de la soufflante et sifflement du compresseur qui changent quand on tourne autour, grondement plus grave de la postcombustion, avec ses vibrations, ses crépitements et le souffle de son allumage ; le six cylindres à plat du SR22 à travers son hélice tripale ; les deux étouffés dans le cockpit. Les pneus selon la surface : roulement sur l'asphalte ; sur la terre, un grondement grave, le crissement sourd du gravier, des cailloux qui tapent sous le plancher et, quand les roues glissent, le gravier projeté dans les passages de roue ; l'herbe. Crissements, vent, raclement du métal, réceptions et changements de rapport. Chocs, verre et pièces arrachées viennent d'une banque de vrais enregistrements CC0 (16 extraits, 248 Ko, `public/assets/audio`, sources dans son `SOURCES.md`, reconstruits par `scripts/build-sfx.mjs`), choisis selon la force du choc, transposés et jamais deux fois les mêmes de suite, sur un bruit sourd et un grondement de carrosserie synthétisés ; le métal domine, et les vitres qui éclatent dans un même choc ne font qu'un seul bruit de verre, discret. La circulation la plus proche en 3D avec l'effet Doppler, un écho dans les tunnels, le moteur étouffé depuis la caméra capot. Environ 1 % d'un cœur de processeur par moteur. Chaque type de son a son propre volume dans le menu pause.
- **Graphismes** : occlusion ambiante (GTAO), halo sur les lumières la nuit, un léger étalonnage des couleurs, ombres en 4096 px jusqu'à 110 m environ (*Garage > Graphics > Effects* ou le menu pause coupent les effets). Toutes les textures photo et les modèles scannés sont en CC0 (voir `docs/QUALITY.md` pour la chaîne de production).
- **Circuit du Grand Prix** : 2,9 km, 14 m de large, longue ligne droite, épingle, enchaînements, vibreurs, rails et arche de départ.
- **Circuit de drift** : 2 km, 16 m de large, 14 virages, des grandes courbes rapides aux épingles de 22 m de rayon, murs de blocs rouges et blancs ; la piste et ses dégagements restent plats, même là où une route passe tout près.
- **Chronomètre** sur les deux circuits : un tour ne compte que si l'on est passé par tous les secteurs ; les meilleurs tours sont gardés par voiture et par circuit. Les spéciales sont chronométrées du départ à l'arrivée à travers cinq points de passage (couper un virage est permis, un raccourci annule le chrono).

## Lancer en local

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest : modèle de pneu, transmission, conduite, collisions et vols simulés sans affichage
npm run build      # vérification des types + build de production dans dist/
npm run models     # reconstruit les voitures et les avions dans Blender et les compresse dans public/models (il faut `blender`)
```

## Comment ça marche

```
src/
  main.ts    démarrage seulement : construit les systèmes ci-dessous et les confie à Game
  core/      boucle à pas fixe, mise en place de Rapier (avec la lecture des surfaces), entrées, touches, maths
  vehicle/   Vehicle.ts (suspension, pneus, transmission, aides), SteeringController, réglages, voitures en JSON ;
             aircraft/ (Aircraft.ts : surfaces, hélice ou réacteur, train, structure, commandes électriques ; f16.json, sr22.json)
  damage/    zones de déformation, bosses, dégâts mécaniques, pièces détachables
  render/    scène, caméra (vues voiture et avion), résolution adaptative, chargement des voitures et avions GLB,
             shaders de peinture et de verre, effets, fumée
  world/     plan du monde (layout.ts), génération du terrain (worldgen.ts, dans un worker), morceaux de terrain,
             routes, lieux, aérodrome, ville, circuits, arbres, lac, image de la minicarte, carte des surfaces
  game/      Game (boucle de rendu, voitures, avion, actions, no clip, point de spawn), GameCar (une voiture complète),
             GameAircraft (modèle de l'avion, gouvernes, débris, fumée), RaceSystem et chronomètre, catalogue
  audio/     Web Audio : moteurs et réacteur synthétisés sur le fil audio, enregistrements de chocs
  ui/        HUD, instruments de vol, panneau du garage, menu pause
tests/       tests unitaires et simulations sans affichage de la conduite, de la tenue de route, des chocs, des collisions, de la carte
docs/        AUDIT.md (modèles, performances, architecture), TUNING.md, captures d'écran
public/models/  les voitures et avions exportés (GLB)
art/         Blender : chaîne d'import des modèles de voitures tiers (import_car.py, inspect_model.py,
             lib/importer.py, imports/<id>.json) et de l'avion (import_plane.py, explore_plane.py),
             sources des modèles et fichiers .blend
scripts/     optimize-models.mjs (compression meshopt des exports Blender)
```

Couches imposées par ESLint (`npm run lint`, `eslint.config.js`) : `core` <- `vehicle`, `damage` (simulation, pas de rendu) <- `render`, `world`, `audio` <- `game` <- `ui` <- `main`. Seuls les imports de types peuvent remonter (damage nomme les types de maillage de render, game ceux du HUD et du garage). `npm run check` lance le lint, les types et les tests ; la CI lance le lint, les tests et le build avant de déployer.

**Performances** : la qualité de rendu s'adapte à la fréquence d'images quand c'est la carte graphique qui limite (densité de pixels de 1,5 à 1, puis effets allégés, puis 0,75 au pire ; *Garage > Graphics* la fige), la boucle physique n'alloue pas de mémoire, et les normales des bosses d'un choc sont recalculées dans un budget par image. Voir [docs/AUDIT.md](docs/AUDIT.md) pour les mesures.

### Conduite
- La physique avance à pas fixe de **120 Hz** avec interpolation au rendu, quelle que soit la fréquence d'images.
- Un corps rigide Rapier par voiture. La **suspension est faite de rayons**, écrite de zéro : ressort, amortisseur asymétrique, butée, barres antiroulis. Le transfert de charge n'est pas scripté ; il vient des forces.
- **Modèle de pneu** : taux de glissement et angle de dérive, courbe façon Magic Formula, ellipse de frottement en glissement combiné, sensibilité à la charge et adhérence selon la surface. Une limite de stabilité sur un pas le garde sage à l'allure du pas.
- **Transmission** : courbe de couple du moteur, embrayage qui patine au démarrage, boîte automatique (passe les rapports selon la vitesse sur la route, garde le rapport en patinage et en glisse) ou manuelle, différentiel libre ou autobloquant, répartition du freinage, frein à main qui débraie, traînée et appui. Un rapport engagé contre le sens de la marche fait tourner les roues à l'envers au rupteur.
- **Couche arcade, chaque aide sur un curseur** : assistance de direction (le volant demande un angle de dérive à l'avant par rapport à la trajectoire du train avant, si bien que le braquage à fond ne fait jamais sous-virer et que les roues contre-braquent en glisse), aide à la stabilité (défait le braquage quand l'arrière glisse) et contrôle de la glisse (un amortisseur sur la vitesse à laquelle l'angle de dérive change, pas sur son ampleur, pour que les glisses se posent au lieu de partir d'un coup).
- **Adhérence arcade** (curseur du garage, 70 % par défaut) : une force latérale au centre de gravité qui vaut une part de ce que donnent les pneus (15 % à basse vitesse, jusqu'à 57 % au-dessus de 140 km/h), pour que la voiture entre en virage à haute vitesse au lieu de tirer tout droit, sans changer son équilibre (la berline passe de 1,0 à 1,5 g à 150 km/h) ; un peu plus d'adhérence à l'avant sous 100 km/h ; la terre et l'herbe gardent leur adhérence une fois en glisse.
- **Aide au drift** (curseur du garage ; 70 % sur la berline et le 4x4, 15 % sur la supercar, qui reste collée comme une voiture de course) : gaz tenus en glisse, les aides laissent patiner les roues, les 4 roues motrices envoient le couple à l'arrière, et une part de la poussée du moteur pousse la voiture dans l'axe de sa caisse pendant que sa trajectoire s'incurve vers où elle pointe. Plus de puissance, plus de poussée : les gaz tiennent et dirigent le drift.
- Aides : antipatinage, ABS et ESP sur la vitesse de lacet. En glisse tenue aux gaz (5 à 35 degrés), elles laissent patiner les roues et n'interviennent que doucement ; au-delà, elles agissent pleinement.
- Chaque voiture est un fichier JSON dans `src/vehicle/cars/`. Voir [docs/TUNING.md](docs/TUNING.md) pour le rôle de chaque valeur.

### Voitures et modèles
Les trois voitures sont des modèles faits main venant de Sketchfab (CC BY 4.0, voir [CREDITS.md](CREDITS.md)), retravaillés pour les chocs par une chaîne Blender (`art/import_car.py`, une correspondance par voiture dans `art/imports/`) :

- **Berline de rallye** (quatre portes des années 90 façon Evo, aileron et écope de capot) : Thunderbolt '96 de Daniel Zhabotinsky, 19 000 triangles.
- **Tout-terrain** : Bokaroo '67 de Daniel Zhabotinsky, 28 000 triangles.
- **Supercar** : V12 Goblin de ollitei, 66 000 triangles.
- La chaîne oriente et met à l'échelle chaque modèle, retire les logos, le découpe en pièces de collision (portières, capot, coffre ou capot moteur, pare-chocs, chaque vitre, feux, rétroviseurs) avec leurs charnières, reconstruit les roues autour de leurs moyeux, garde les textures d'origine (redimensionnées, WebP) sous les noms de matériaux auxquels le jeu réagit, et place l'origine du châssis là où la suspension l'attend.
- `scripts/fit-car-config.mjs` ajuste ensuite la géométrie physique au modèle (position et taille des roues, noyau rigide, contour et grilles de rayons de déformation), en gardant toutes les valeurs de tenue de route.
- 30 à 43 maillages par voiture (les anciennes voitures procédurales en avaient une centaine) et 1,4 à 1,5 Mo par voiture avec les textures.

### Vol
Le F-16 est un seul corps rigide Rapier dont la masse (12 160 kg, à peu près le vrai avec la moitié de son carburant), le centre de gravité et l'inertie viennent de neuf blocs posés sur le modèle (nez et cockpit, fuselage central, moteur, deux blocs par aile, empennage horizontal, dérive). Rien de son comportement n'est scripté : il vient de la place des surfaces portantes, et le pilote automatique ne demande que des vitesses de rotation ou des g.

- **Six surfaces portantes** (panneau intérieur et extérieur de chaque aile, l'empennage monobloc, la dérive) placées sur le plan de forme mesuré du modèle : 27,8 m2 de voilure (F-16 : 27,87), 5,9 m2 d'empennage et 5,1 m2 de dérive. Chacune calcule son propre écoulement d'air à chaque pas de 120 Hz, rotation de l'avion comprise (il s'amortit donc lui-même), puis son incidence, une courbe de portance linéaire jusqu'au décrochage qui rejoint au-delà celle d'une plaque plane, sa traînée de profil et induite, et son moment de tangage. La déflexion de l'écoulement par l'aile atteint l'empennage. Le centre de gravité est à environ 30 % de la corde moyenne, stable de 0,46 m environ.
- **Moteur** : un turbofan de 76 kN à sec et 127 kN avec la postcombustion (F100-PW-229 : 79 et 129 kN), dont le régime monte en deux secondes environ ; la traînée est multipliée par 4,4 entre Mach 0,85 et 1,05 (traînée d'onde) ; l'aérofrein ajoute 1,2 m2 de surface de traînée.
- **Commandes** : des flaperons sur les panneaux intérieurs pour le roulis, tout l'empennage horizontal (monobloc) pour le tangage, la gouverne de direction ; ils bougent à la vitesse de vrais vérins. Le pilotage arcade pousse avec l'inertie de l'avion autour de ses propres axes (Rapier la donne dans son repère principal, dont les axes peuvent venir dans n'importe quel ordre).
- **Effet de sol** : à moins d'une envergure du sol, l'aile porte un peu plus et sa traînée induite baisse beaucoup.
- **Train** : trois jambes faites de rayons (ressort, amortisseur, butée) avec des pneus, une résistance au roulement, des freins sur le train principal et une roue avant orientée par le palonnier et les touches de roulis, moins à haute vitesse ; 16 % du poids sur la roue avant.
- **Chiffres** (mesurés par `tests/f16.test.ts`) : décollage en moins de 450 m avec la postcombustion et 650 m à la puissance militaire, vitesse maximale de Mach 0,85 à 1,0 à sec et de 1,0 à 1,15 avec la postcombustion au niveau de la mer ; arcade : roulis de 150 à 230 degrés par seconde, tangage de plus de 60 degrés par seconde, une inclinaison de 70 degrés qui le fait tourner de plus de 100 degrés en 6 s avec la vitesse à moins de 6 degrés du nez ; simulation : manche tiré à fond de 7 à 10,5 g sans rien casser. Le modèle de vol du SR22 (`sr22.json`) est toujours là et toujours testé (`tests/aircraft.test.ts`) ; les deux garés sur l'aire de stationnement utilisent ses blocs.
- **Dégâts** : les pièces encaissent les chocs (forces de contact de Rapier, cumulées en impulsions) et une aile, l'empennage ou la dérive s'arrache au-delà de sa résistance ; une jambe de train qui touche le sol à plus de 4 m/s s'écrase ; les chocs sur le moteur réduisent sa puissance jusqu'à ce qu'il s'arrête et fume ; une jambe du train principal, montée dans son aile, part avec l'aile, tout comme le feu de bout d'aile. En simulation, une aile tirée au-delà de 13,5 g se plie (les commandes électriques s'arrêtent avant). Une pièce détachée part avec sa masse (l'équilibre change), sa portance (une aile manquante fait rouler l'avion sur le dos), et continue comme un corps à part avec la vitesse qu'elle avait.

### Dégâts de collision
Une vraie simulation de corps mou (à la BeamNG) est trop lourde pour un navigateur, les dégâts sont donc découpés en deux :

1. **Zones de déformation (physique).** Chaque voiture a un petit noyau rigide (le corps que résout Rapier) et 320 à 380 *rayons d'écrasement* lancés vers l'extérieur à travers la carrosserie visible. Un rayon qui rencontre un obstacle repousse comme un ressort plastique : la force monte, plafonne, puis la zone cède pour de bon. Les impulsions de choc durent des dizaines de millisecondes au lieu d'une image, et l'énergie absorbée commande les dégâts mécaniques. Les rayons voient tout ce qui est solide, le terrain et les tabliers de route compris, si bien qu'une voiture **qui fait des tonneaux, retombe sur le nez ou glisse sur le toit** s'écrase comme contre un mur.
2. **Habitacle ajusté au modèle.** Le haut du noyau rigide n'est pas une boîte : au chargement, la partie vitrée de chaque voiture est sondée depuis plusieurs points à l'intérieur (une grille rapide sur les triangles de la carrosserie) et le noyau est une enveloppe convexe gardée de 13 à 24 cm à l'intérieur du vrai toit, des montants, du pare-brise et des vitres latérales, rétrécie jusqu'à ne plus toucher la carrosserie nulle part. Environ 170 à 260 rayons en partent en éventail, avec une résistance par face (toit, côtés, montants) donnée en multiples du poids de la voiture : une voiture posée sur le toit tient, un tonneau à 70 km/h enfonce le toit de 5 à 15 cm, fissure les montants et fait éclater les vitres. Des éventails de rayons au-dessus du capot et du coffre couvrent les porte-à-faux.
3. **Champ de déformation (visuel).** Une grille de 10 cm couvre la voiture. Chaque fois que les zones de déformation cèdent, les nœuds de la grille qui se retrouvent dans l'obstacle (ou sous la surface du sol) sont repoussés jusqu'à sa surface dans la direction de l'écrasement, si bien que la voiture prend **l'empreinte de ce qu'elle a heurté** : un poteau laisse un V, un mur aplatit l'avant, le sol aplatit un bord de toit, une autre voiture laisse sa forme (limitée à ce que la zone de déformation a vraiment encaissé). Une relaxation de Laplace écrantée entraîne le métal autour ; seul le noyau rigide reste fixe.
4. **Froissement.** Là où le champ comprime un panneau dans son propre plan, la tôle doit se plier puisque sa longueur se conserve. Chaque sommet reçoit un pli dont l'amplitude suit la compression locale, ce qui donne des capots en accordéon et des ailes ondulées au lieu d'une voiture qui rétrécit.
5. **Verre et étincelles.** Les vitres se fendent en toile d'araignée autour du point le plus enfoncé avant d'éclater. Le métal qui frotte sur le sol ou un mur projette des étincelles sur sol dur. La peinture reste, aussi graves que soient les bosses.
6. **Dégâts mécaniques.** L'énergie absorbée près du compartiment moteur, d'une roue ou d'une zone de carrosserie devient perte de puissance, roues tordues (le parallélisme tire la voiture de côté), suspension plus molle, moins d'adhérence et pneus crevés. Les réceptions brutales les tordent aussi : un coin qui atteint sa butée à plus de 5,5 m/s (une chute d'environ 2,5 m) est abîmé, une chute de 8 m le détruit. Le HUD montre chaque zone selon l'énergie encaissée ou la profondeur de l'écrasement, selon le pire des deux.
7. **Pièces.** Le capot, le coffre et les portières s'ouvrent, puis s'arrachent en corps rigides qui gardent leurs bosses. Pare-chocs, feux, rétroviseurs et vitres cassent selon la profondeur de leurs bosses. Les roues avant se détachent dans les chocs les plus violents.

Tout est déterministe : le même choc donne les mêmes dégâts.

## Performances mesurées

Mesuré sur un Mac avec un écran 120 Hz (build de production, Chromium dans l'application de bureau Claude, images cadencées à 60 Hz avec synchronisation GPU), avec la voiture du joueur, deux voitures garées et tous les objets :

| Mesure | Résultat |
| --- | --- |
| Temps par image en roulant | 6,5 à 8 ms (GPU), 2,7 à 3,5 ms de CPU, selon l'endroit |
| Physique + véhicules | 0,05 à 0,3 ms par pas de 120 Hz pour 3 voitures |
| Image d'un choc | 10 à 13 ms pour la pire image d'un choc à 70 km/h dans un mur, à chaud |
| Appels de dessin | 250 à 450 (la ville est la plus chargée) |
| Triangles | 450 000 à 650 000 |
| Chargement | environ 0,9 s des scripts à la première image (le monde se construit pendant ce temps dans un worker) |
| Téléchargement | 325 ko d'application + 111 ko de worker du monde + 680 ko de three + 4,3 Mo de Rapier + les voitures à l'écran (meshopt) ; le F-16 (1,9 Mo) et le SR22 garé (1 Mo) se chargent après la première image |

Après la passe de qualité (décembre 2026, dans le panneau navigateur de l'application à une densité de pixels de 2, 951 x 1081) : environ 5,5 ms par image sans effets et 8 à 12 ms avec, environ 5,5 millions de triangles à l'écran (surtout des imposteurs d'arbres). Pas encore mesuré sur un PC modeste ; la résolution de rendu s'adapte à la fréquence d'images. Voir [docs/AUDIT.md](docs/AUDIT.md) pour le détail.

## Limites connues

- **Pas un corps mou.** La voiture ne se tord pas comme une structure : le champ de déformation façonne les panneaux, le corps rigide garde sa masse et son inertie, et le noyau rigide dans l'habitacle ne se déforme jamais (le toit et les montants autour, si).
- **Les chocs très violents vont en butée.** À 100 km/h dans un mur, la profondeur d'écrasement s'épuise et le noyau rigide arrête la voiture brutalement (pic de décélération bien au-dessus de la réalité).
- **Le choc entre voitures est approximatif.** Chaque voiture voit le contour non déformé de l'autre (une boîte pour le bas de caisse, une enveloppe pour la partie vitrée) ; les bosses sont limitées par son propre écrasement, si bien que les chocs ont l'air plausibles sans être exacts.
- **Les roues sont des rayons.** Un pneu ne heurte pas une bordure de côté : une voiture qui glisse contre un trottoir monte dessus au lieu de trébucher. Les ailerons et les galeries de toit se plient avec les panneaux autour, pas seuls.
- **Les voitures sont des modèles tiers retravaillés** (voir `CREDITS.md`) : les pièces de collision sont découpées dans une carrosserie unique par des boîtes, si bien que les bords des panneaux suivent des coupes droites, pas les vraies lignes d'ouvrants.
- **La tenue de route a été réglée par des simulations sans affichage**, pas par un pilote humain : virages braqués à fond de 60 à 180 km/h, slaloms, coups de frein à main et un drifteur façon clavier qui n'appuie qu'à fond sur les touches (`tests/handling.test.ts`).
- **Les tours qui tombent** se brisent selon des coupes fixes d'étages et de quartiers en gros blocs (30 m sur les tours jumelles), pas en gravats ; les blocs restent où ils tombent jusqu'à la prochaine téléportation.
- **Monde.** Pas de piétons. Tout le monde est construit au chargement (le terrain dans un worker) ; pas de chargement en continu. Les arbres et le terrain au loin utilisent des modèles simplifiés.
- **Avion** : pas de vent ni de turbulence, pas de carburant, pas d'armes, pas de pannes moteur autres que les dégâts de choc, pas de perte de poussée avec la vitesse ou l'altitude, et pas de modèle de vrille au-delà de ce que donnent les surfaces. Le vrai F-16 est instable et ne vole que grâce à son calculateur ; celui-ci est stable, avec une loi de commandes électriques plus simple. Le train ne rentre pas et les roues ne tournent pas visiblement. Rapier limite les vitesses à 400 m/s (Mach 1,18), il n'atteint donc jamais son vrai Mach 2. Le fuselage lui-même ne casse jamais : les ailes, l'empennage et le train, si. Un avion fait tomber les gratte-ciel, sauf les tours jumelles (seules les voitures le peuvent). La piste 27 ne s'approche pas par l'est : les collines sont dans le passage.
- **Le comportement en vol** a été réglé par des vols de test sans affichage (décollage, montée, croisière, décrochage, approche à 3 degrés et atterrissage, surcharge, atterrissage dur), pas par un pilote humain.
- Les traces de pneus ne connaissent que trois surfaces : traces de freinage sur l'asphalte, ornières brunes sur la terre et vertes sur l'herbe.

## Licence

Code : MIT. Modèles des voitures et des avions : CC BY 4.0 par leurs auteurs, voir [CREDITS.md](CREDITS.md). Textures photo et modèles scannés : CC0, de [Poly Haven](https://polyhaven.com) et [ambientCG](https://ambientcg.com).
