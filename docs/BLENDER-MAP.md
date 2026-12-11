# Dessiner la carte dans Blender

Tu dessines **le relief** et **les routes** dans Blender. Le jeu fait le reste : zones aplanies (aéroport, port, villages…), circuits, lac de barrage, échangeurs, routes creusées dans le terrain, carrefours, trottoirs, circulation, minicarte, arbres et herbe qui suivent le nouveau relief.

L'export n'écrit que **ce que tu as changé**. Une carte ouverte puis exportée sans modification laisse le jeu tel qu'il est.

> Phase 1 : relief et routes. Les lieux, les objets répétés et les bâtiments uniques viendront ensuite.

---

## 1. Créer le fichier Blender (une fois)

Dans le terminal, à la racine du projet :

```bash
npm run map:blend
```

Cela crée `art/map/open-road-map.blend` (environ 30 secondes) à partir de la carte actuelle du jeu.
Si le fichier existe déjà, l'ancien est gardé à côté, daté, et rien n'est perdu.

Ouvre ensuite `art/map/open-road-map.blend` dans Blender.

## 2. Ce que tu trouves dans le fichier

Le panneau en haut à droite (*Outliner*) liste les **collections** :

| Collection | Contenu | Tu peux… |
|---|---|---|
| **Relief** | le terrain, un carré de 8 km de côté (un point tous les 8 m) | le sculpter |
| **Routes** | une courbe par route, nommée comme dans le jeu (`ring`, `harbour`, `touge`…) | déplacer des points, en ajouter, créer des routes |
| **Repères (ne pas modifier)** | des flèches nommées : villages, aéroport, port… | juste t'orienter (elles sont verrouillées) |
| **Mer (repère)** | un plan bleu au niveau de la mer | rien : c'est un repère |

- **Unités** : 1 unité Blender = 1 mètre.
- **Orientation** : vue de dessus, le **nord est en haut**, comme sur la carte du jeu.
- **Couleurs des routes** : jaune pour l'autoroute, orange pour les spéciales, marron pour les pistes, blanc pour les autres.

## 3. Se déplacer dans la vue 3D

| Action | Souris | Trackpad du Mac |
|---|---|---|
| Tourner autour | molette enfoncée + glisser | deux doigts qui glissent |
| Zoomer | molette | pincer |
| Se décaler | Maj + molette enfoncée | Maj + deux doigts |
| Vue de dessus | pavé numérique **7** | menu **View > Viewpoint > Top** |
| Tout voir | touche **Origine** (Home) | menu **View > Frame All** |
| Centrer sur la sélection | pavé numérique **.** | menu **View > Frame Selected** |

Astuce sans pavé numérique : *Edit > Preferences > Input > Emulate Numpad*. Les chiffres du clavier servent alors de pavé (7 pour la vue de dessus).

**Annuler : Cmd+Z.**
**Enregistrer : Cmd+S**, et enregistre souvent.

## 4. Modifier le relief

1. Clique sur le terrain pour le sélectionner (il s'entoure d'orange).
2. En haut à gauche, change **Object Mode** en **Sculpt Mode**.
3. Choisis un pinceau dans la barre d'outils à gauche :
   - **Draw** : monte le terrain. Maintiens **Ctrl** pour creuser.
   - **Smooth** (ou maintiens **Maj** avec n'importe quel pinceau) : adoucit.
   - **Flatten** : aplanit, par exemple pour un plateau.
   - **Grab** : tire une colline entière.
4. Règle la taille avec **F** (bouge la souris puis clique) et la force avec **Maj+F**.
5. Peins sur le terrain. Zoome près de l'endroit visé : la taille du pinceau suit le zoom.
6. Reviens en **Object Mode** quand tu as fini.

À ne pas faire sur le terrain (l'export le refusera) :
- *Dyntopo*, *Remesh*, *Multires*, ou supprimer ou ajouter des points. On ne change **que les hauteurs**.
- Le déplacer ou le tourner en mode Objet.

Bon à savoir :
- Hauteurs possibles : de −100 m à 1 210 m.
- Sous la mer (plan bleu), le terrain devient de l'eau dans le jeu : creuser sous le plan bleu fait une baie, monter au-dessus fait une plage ou une île.
- Les zones plates du jeu (aéroport, port, circuits, villages) sont aplanies par le code par-dessus ton relief : inutile de les sculpter à la main.

## 5. Modifier une route

1. Clique sur la courbe de la route (en mode Objet).
2. Appuie sur **Tab** : tu passes en **Edit Mode** et les points apparaissent.
3. Clique un point, appuie sur **G**, bouge la souris, puis clique pour valider (**Échap** annule).
   - Les routes « planifiées » (montagne, touge, côtes…) ont **beaucoup de points** (un tous les 10 m environ). Pour courber un morceau d'un coup, active l'**édition proportionnelle** : touche **O**, ou l'icône en forme de cible en haut au centre. Pendant le **G**, la **molette** règle la zone entraînée (le cercle).
   - **Ajouter des points au bout** : sélectionne le dernier point, puis **E** et bouge.
   - **Supprimer un point** : **X > Vertices**.
   - **Ajouter un point au milieu** : sélectionne deux points voisins, puis clic droit > **Subdivide**.
4. **Tab** pour revenir en mode Objet.

Règles du jeu à connaître :
- **La hauteur des points ne compte pas** : le jeu pose la route sur le terrain (en tranchée, en remblai ou sur un pont), en respectant sa pente maximale.
- **Carrefour** : un bout de route posé à **moins de 45 m** d'une autre route s'y raccorde tout seul.
- Un virage trop serré (rayon sous 9 m environ) est refusé par les tests. Garde des courbes douces.
- Une route planifiée que tu modifies devient « dessinée » : le jeu suit exactement tes points.

### Réglages d'une route

Sélectionne-la, puis ouvre le panneau **Propriétés** (en bas à droite), onglet **Object** (carré orange), section **Custom Properties** :

| Réglage | Sens | Exemple |
|---|---|---|
| `name` | nom affiché | `Route du col` |
| `width` | largeur (m, entre 3 et 40) | `8` |
| `maxGrade` | pente maximale | `0.08` (8 %) |
| `smoothing` | lissage du tracé (m) | `30` |
| `surface` | `asphalt` ou `gravel` | `gravel` |
| `lines` | lignes peintes | coché ou non |
| `guardrails` | glissières | coché ou non |
| `lamps` | lampadaires | coché ou non |

Pour ajouter un réglage absent, utilise le bouton **New**, puis renomme-le exactement comme dans le tableau.

### Créer une nouvelle route

1. Sélectionne une petite route existante (par exemple `stunt`), puis **Maj+D** (copie), et clic droit pour la laisser en place.
   **N'utilise pas Alt+D pour les routes** : la copie liée partage les points, et bouger l'une bouge l'autre.
2. Renomme-la : **F2**, puis un nom en minuscules avec des tirets, par exemple `route-du-lac`. Ce nom devient son identifiant dans le jeu.
3. **Tab**, puis déplace ses points et ajoute-en avec **E**.
4. Vérifie qu'elle reste dans la collection **Routes** : seules ces courbes sont exportées.

Supprimer une route du jeu n'est pas encore possible : si tu en effaces une dans Blender, le jeu la garde telle qu'elle était.

## 6. Exporter vers le jeu

1. Enregistre (**Cmd+S**).
2. En haut, ouvre l'onglet **Scripting**.
3. Dans l'éditeur de texte (au centre), choisis **export_map.py** dans la liste si ce n'est pas déjà fait.
4. Clique sur le bouton **▶ (Run Script)**, ou fais **Alt+P** avec la souris au-dessus du texte.
5. Une fenêtre liste ce qui a changé : relief, routes modifiées ou ajoutées.

L'export écrit :
- `public/map/terrain-….bin` : le relief, seulement s'il a changé ;
- `src/world/blender-map.json` : la liste des changements (lisible).

## 7. Voir le changement dans le jeu

Dans le terminal :

```bash
npm run bake:routes
```

Cela recalcule les routes planifiées sur ton nouveau relief (une à deux minutes). Sans cette étape, le jeu marche quand même, mais les tests signalent des tracés périmés.

```bash
npm run dev
```

Recharge ensuite le jeu dans le navigateur.

Pour vérifier que tout va bien (pente des routes, virages, eau…) :

```bash
npm test
```

## 8. Revenir en arrière

- **Annuler une modification** : dans Blender, remets la route ou le relief comme avant (Cmd+Z), puis exporte de nouveau.
- **Revenir à la carte générée** : vide les changements, puis relance `npm run bake:routes`.

```bash
git checkout src/world/blender-map.json && rm -f public/map/terrain-*.bin
```

- **Repartir d'un fichier Blender neuf**, à partir de ce que le jeu affiche maintenant :

```bash
npm run map:blend
```

## Pour les curieux : comment ça marche

- `npm run map:source` (lancé par `map:blend`) écrit dans `art/map/source/` :
  - le relief généré ;
  - le relief en cours (grille 1025 × 1025, 8 m) ;
  - les routes : les points dessinés, ou ceux planifiés et précalculés (`routes.baked.ts`) ;
  - les repères.
- `art/map/create_map.py` construit le `.blend` à partir de ces fichiers. Il garde dans chaque objet sa version d'origine (attribut `or_base` du relief, propriété `or_base` des routes) pour que l'export sache ce qui a changé.
- `art/map/export_map.py` écrit les changements.
- Côté jeu (`src/world/blendermap.ts`) :
  - les routes de `blender-map.json` remplacent ou complètent celles de `layout.ts` (`ROADS`, construit à partir de `PLANNED_ROADS`) ;
  - le relief remplace le relief naturel généré, avant que le code aplanisse les zones et creuse les routes ;
  - la page charge le fichier du relief et le passe au worker qui construit le monde.
- Axes : x Blender = x du jeu ; y Blender = −z du jeu ; z Blender = hauteur.
