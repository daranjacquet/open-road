/**
 * The world plan: size, the reservoir, flat areas, circuits, roads and places on the island.
 * Pure data; `island.ts` holds the natural relief, `worldgen.ts` turns both into the heightmap,
 * the builders into meshes and colliders. The full design is in docs/ISLAND.md.
 *
 * Seen on the in-game map (x to the right, -z up = north):
 *   north-west  airport, quarry, wind farm      north   fishing village on the cape
 *   west        farms, farming village, inlet    centre  mountains, touge pass, reservoir and dam
 *   south-west  Grand Prix circuit, beach        east    stunt park, bridge to the islet (old base)
 *   south       drift circuit, port              south-east  the city on the bay, marina, lighthouse
 */
import { SCALE, SEA_LEVEL } from './island';
import { GATES, townStreets } from './hilltown-plan';
import { applyMapRoads } from './blendermap';
import type { RoadDef } from './roadline';
import type { TrackDef } from './track';

/** World square side (m), terrain cell (m) and cells per side. */
export const WORLD_SIZE = 8192;
export const CELL = 4;
export const CELLS = WORLD_SIZE / CELL;
/** Cars that get past this distance from the centre (on x or z) go back to their last road. */
export const LIMIT = 3990;

export const WATER_LEVEL = SEA_LEVEL;

// Positions below are in the 6 km drawing's units (see SCALE): moved out to the scaled island,
// sizes kept (a runway or a circuit does not grow with the map).
const S = SCALE;
/** A rectangle moved with its centre, its size kept. */
const movedRect = (x0: number, z0: number, x1: number, z1: number): [number, number, number, number] => {
  const dx = ((x0 + x1) / 2) * (S - 1);
  const dz = ((z0 + z1) / 2) * (S - 1);
  return [x0 + dx, z0 + dz, x1 + dx, z1 + dz];
};
const movedDisc = (x: number, z: number, r: number): [number, number, number] => [x * S, z * S, r];
/** A circuit moved with its centre, its shape kept. */
const movedLoop = (pts: [number, number][]): [number, number][] => {
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return pts.map(([x, z]) => [x + cx * (S - 1), z + cz * (S - 1)]);
};

/** The reservoir in the north-east valley, held by the dam on its north side. */
/**
 * Ground no road may cross: the old downtown's two tallest towers (city.ts grid blocks [2, 2] and
 * [2, 3]) stand out of the eastern massif since the island relief rose round them. Circles round
 * their footprints (64 m square): x, z, radius.
 */
export const NO_ROADS: readonly (readonly [number, number, number])[] = [
  [588, -420, 50],
  [562, -540, 50],
];

export const RESERVOIR = { x: 110 * S, z: -1090 * S, rx: 250 * S, rz: 175 * S, y: 92 };

/** Distance (m) from the reservoir's shore at (x, z): negative on the water. */
export function reservoirDistance(x: number, z: number): number {
  const R = RESERVOIR;
  const a = Math.atan2(z - R.z, x - R.x);
  const wobble = 1 + 0.08 * Math.sin(a * 3 + 0.7) + 0.05 * Math.sin(a * 5 + 2.1);
  const u = (x - R.x) / (R.rx * wobble);
  const v = (z - R.z) / (R.rz * wobble);
  const t = Math.sqrt(u * u + v * v);
  return (t - 1) * Math.min(R.rx, R.rz) * wobble;
}

/** A flat area at a fixed height, blending into the land over `falloff` m. */
export interface Pad {
  name: string;
  /** Height of the flat area: a number, or the natural ground height at its centre plus `y`. */
  y: number;
  natural?: boolean;
  falloff: number;
  /** Axis-aligned rectangle, or a disc. */
  rect?: [number, number, number, number];
  disc?: [number, number, number];
}

/** Built areas: the airport, downtown, the port, villages, the stunt park... */
export const PADS: Pad[] = [
  { name: 'airport', y: 22, falloff: 170, rect: movedRect(-2060, -2050, -150, -1650) },
  { name: 'downtown', y: 5, falloff: 140, rect: movedRect(900, 1150, 1700, 1470) },
  { name: 'port', y: 4, falloff: 45, rect: movedRect(600, 1515, 1110, 1720) },
  // On the low shore east of the beach (world coordinates): its quays face the sea, south and east.
  { name: 'marina', y: 2.2, falloff: 40, rect: [2790, 2390, 2960, 2440] },
  { name: 'stunt park', y: 16, falloff: 90, disc: movedDisc(1640, 160, 170) },
  { name: 'fishing village', y: 0, natural: true, falloff: 90, disc: movedDisc(430, -2430, 120) },
  { name: 'mountain village', y: 0, natural: true, falloff: 60, disc: movedDisc(820, -640, 60) },
  { name: 'farm', y: 0, natural: true, falloff: 100, disc: movedDisc(-2020, -380, 90) },
  { name: 'farming village', y: 0, natural: true, falloff: 110, disc: movedDisc(-1700, 120, 130) },
  { name: 'quarry', y: -18, natural: true, falloff: 36, disc: movedDisc(-1150, -1150, 120) },
  { name: 'islet base', y: 6, falloff: 60, rect: movedRect(2640, -900, 2820, -160) },
  { name: 'lighthouse', y: 0, natural: true, falloff: 40, disc: movedDisc(2560, 1440, 40) },
  // A viewpoint on the summit, where the 4x4 trail ends: the very top levelled a little.
  { name: 'summit', y: -5, natural: true, falloff: 45, disc: movedDisc(-310, -525, 26) },
];

/** Distance from (x, z) to a pad's shape (0 inside). */
export function padDistance(p: Pad, x: number, z: number): number {
  if (p.rect) {
    const [x0, z0, x1, z1] = p.rect;
    const dx = Math.max(x0 - x, 0, x - x1);
    const dz = Math.max(z0 - z, 0, z - z1);
    return Math.hypot(dx, dz);
  }
  const [cx, cz, r] = p.disc!;
  return Math.max(0, Math.hypot(x - cx, z - cz) - r);
}

/** How far (x, z) lies inside a pad's shape (m; 0 or less outside). */
export function padInset(p: Pad, x: number, z: number): number {
  if (p.rect) {
    const [x0, z0, x1, z1] = p.rect;
    return Math.min(x - x0, x1 - x, z - z0, z1 - z);
  }
  const [cx, cz, r] = p.disc!;
  return r - Math.hypot(x - cx, z - cz);
}

// ---- circuits ----------------------------------------------------------------------------------------

/** Grand-prix style circuit (south-west plain): 2.9 km, long main straight, hairpin, esses. */
export const RACE: TrackDef = {
  id: 'race',
  name: 'Grand Prix circuit',
  width: 14,
  runoff: 14,
  wall: 'armco',
  y: 38,
  gate: [-1846, 1653],
  points: movedLoop(
    (
    [
      [-180, 300], [-180, 600], [-185, 860], [-230, 930], [-320, 950], [-450, 915], [-560, 945], [-680, 940],
      [-750, 895], [-735, 835], [-650, 800], [-580, 745], [-620, 680], [-740, 650], [-860, 580], [-905, 450],
      [-860, 330], [-760, 275], [-640, 300], [-560, 370], [-480, 345], [-420, 280], [-330, 245], [-230, 250],
    ] as [number, number][]
  ).map(([x, z]) => [x - 940, z + 900] as [number, number]),
  ),
};

/**
 * Drift circuit (south coast, by the port): wide, with tight corners close together (fourteen
 * bends of 22 to 55 m radius on 2 km). World coordinates: it sits inside the old layout's
 * footprint, so the roads round it keep their way.
 */
export const DRIFT: TrackDef = {
  id: 'drift',
  name: 'Drift circuit',
  width: 16,
  runoff: 7,
  wall: 'blocks',
  y: 32,
  points: [
    [405, 2110], [405, 1990], [390, 1910], [340, 1875], [285, 1890], [235, 1930], [180, 1915], [150, 1860],
    [155, 1790], [120, 1735], [60, 1720], [30, 1770], [40, 1830], [0, 1880], [-55, 1870], [-85, 1840],
    [-120, 1833], [-145, 1865], [-135, 1910], [-100, 1945], [-110, 2005], [-110, 2060], [-70, 2100], [-15, 2095],
    [10, 2045], [60, 2020], [110, 2050], [120, 2100], [170, 2130], [230, 2140], [290, 2120], [340, 2160],
    [385, 2160],
  ],
};

// ---- roads ------------------------------------------------------------------------------------------

/**
 * The road network, in world metres. Order matters: a road that starts or ends on an earlier one
 * takes its height there (junctions are always at an earlier road's waypoint, so they are exactly
 * on it). The highway comes first; a road marked `ramps` meets it at an interchange. As planned
 * here: `ROADS` below has the roads redrawn or added in Blender laid over (blendermap.ts).
 */
export const PLANNED_ROADS: RoadDef[] = [
  {
    // Round the island, half a kilometre inland: gentle grades, viaducts over the valleys, two
    // lanes each way, interchanges (no junction on it is a plain crossroads).
    id: 'ring',
    name: 'Island highway',
    width: 24,
    lanes: 2,
    maxGrade: 0.05,
    smoothing: 70,
    closed: true,
    points: [
      [-3067, -1933], [-2267, -2040], [-1333, -2140], [-533, -2160], [200, -2267], [933, -2533], [1733, -2600],
      [2400, -2160], [2707, -1400], [2667, -560], [2600, 333], [2467, 1040], [1733, 853], [1067, 880], [467, 1200],
      [-133, 1333], [-933, 1267], [-1733, 1267], [-2400, 1013], [-2480, 480], [-2867, -133], [-3133, -933],
    ],
  },

  // ---- the city on the bay: a waterfront, a central square, avenues out from it, an old town ----
  {
    // The city's west gate: a small roundabout where the south coast road, the west avenue and the
    // waterfront meet (three road ends in one point made a sharp corner and a spill of asphalt).
    id: 'west-gate',
    name: 'West gate',
    width: 10,
    maxGrade: 0.04,
    closed: true,
    island: true,
    points: [[925, 2045], [946, 2036], [955, 2015], [946, 1994], [925, 1985], [904, 1994], [895, 2015], [904, 2036]],
  },
  {
    // Along the bay from the port to the marina, curving with the shore.
    id: 'waterfront',
    name: 'Waterfront boulevard',
    width: 13,
    maxGrade: 0.05,
    smoothing: 40,
    points: [[954, 2008], [1150, 1960], [1350, 1930], [1550, 1940], [1750, 1960], [1950, 1990], [2150, 2020], [2330, 2080], [2500, 2120], [2620, 2140]],
  },
  {
    // The central square: a roundabout the avenues leave from, around a kerbed island with a
    // monument and trees; a splitter island at each avenue's mouth.
    id: 'square',
    name: 'Central square',
    width: 11,
    maxGrade: 0.04,
    closed: true,
    island: true,
    points: [[1750, 1495], [1789, 1511], [1805, 1550], [1789, 1589], [1750, 1605], [1711, 1589], [1695, 1550], [1711, 1511]],
  },
  {
    // From the highway (interchange) down to the square.
    id: 'north-avenue',
    name: 'North avenue',
    width: 12,
    maxGrade: 0.07,
    smoothing: 40,
    ramps: 'start',
    points: [[1733, 853], [1760, 1050], [1735, 1250], [1750, 1495]],
  },
  { id: 'sea-avenue', name: 'Sea avenue', width: 11, maxGrade: 0.05, points: [[1750, 1605], [1765, 1780], [1750, 1960]] },
  { id: 'port-avenue', name: 'Port avenue', width: 11, maxGrade: 0.05, points: [[1711, 1589], [1560, 1690], [1450, 1810], [1350, 1930]] },
  { id: 'marina-avenue', name: 'Marina avenue', width: 11, maxGrade: 0.05, points: [[1789, 1589], [1950, 1700], [2120, 1860], [2330, 2080]] },
  {
    // East out of the square, then up the hill in long curves (the city's heights).
    id: 'hill-road',
    name: 'Hill road',
    width: 9,
    maxGrade: 0.09,
    smoothing: 24,
    points: [[1805, 1550], [2000, 1500], [2200, 1400], [2380, 1450], [2520, 1600], [2560, 1820], [2500, 2120]],
  },
  {
    // West out of the square to the old town and on to the port's warehouses.
    id: 'west-avenue',
    name: 'West avenue',
    width: 11,
    maxGrade: 0.06,
    points: [[1695, 1550], [1500, 1520], [1300, 1560], [1120, 1680], [1020, 1850], [940, 1989]],
  },
  // The old town: short, winding streets between the west avenue and the waterfront.
  { id: 'old-town-1', name: 'Old town street', width: 7, maxGrade: 0.08, points: [[1300, 1560], [1320, 1660], [1280, 1760], [1350, 1930]] },
  { id: 'old-town-2', name: 'Old town lane', width: 7, maxGrade: 0.08, points: [[1120, 1680], [1200, 1760], [1180, 1880], [1150, 1960]] },
  { id: 'old-town-3', name: 'Market street', width: 7, maxGrade: 0.08, points: [[1500, 1520], [1470, 1620], [1560, 1690]] },
  {
    // North-west out of the old town, up through the suburbs and back to the north avenue.
    id: 'suburb-road',
    name: 'Suburb road',
    width: 8,
    maxGrade: 0.08,
    smoothing: 24,
    points: [[1500, 1520], [1450, 1380], [1350, 1230], [1500, 1120], [1760, 1050]],
  },

  // ---- the mountains --------------------------------------------------------------------------------
  {
    // From the highway north of the city up the valley to the mountain village.
    id: 'mountain',
    name: 'Mountain road',
    guardrails: true,
    noBridges: true,
    width: 9,
    maxGrade: 0.08,
    smoothing: 30,
    ramps: 'start',
    plan: { grade: 0.07, turn: 90, hairpin: 22 },
    points: [[853, 993], [820, 420], [1093, -853]],
  },
  {
    // From the east interchange across the plain and up to the mountain village.
    id: 'village',
    name: 'Village road',
    width: 8,
    maxGrade: 0.08,
    noBridges: true,
    ramps: 'start',
    plan: { grade: 0.07, hairpin: 20 },
    points: [[2649, -400], [2200, -560], [1760, -747], [1093, -853]],
  },
  {
    // The touge, as in the Japanese mountains, all of it on the main massif: from the village at
    // its eastern foot up the east face in traverses and hairpins cut into the hillside (rock
    // above, rails over the drop), along the ridge below the summit (about 370 m), then down the
    // north face in switchbacks to the highway. No bridges.
    id: 'touge',
    name: 'Touge pass',
    guardrails: true,
    lamps: true,
    noBridges: true,
    width: 7.5,
    maxGrade: 0.11,
    smoothing: 20,
    ramps: 'end',
    plan: { grade: 0.09, cell: 10, turn: 100, hairpin: 16, gap: 55, meander: 12 },
    stage: { name: 'Touge pass', start: 0.03, finish: 0.95 },
    // Village, a stack of hairpins up the north-east face (legs of about 6.5 % between the two
    // columns of turns), the ridge west to the pass, the highway below the north face (where it
    // runs level with the ground).
    points: [
      [1093, -853], [480, -985], [220, -1116], [460, -906], [220, -1028], [460, -814], [220, -962], [460, -708], [220, -904],
      [-379, -1020], [-350, -2170],
    ],
  },
  {
    // From the mountain road to the head of the southern valley, then straight under the summit
    // (some 170 m overhead) and out on the north face, along it to the touge.
    id: 'tunnel',
    name: 'Tunnel road',
    width: 9,
    maxGrade: 0.08,
    smoothing: 30,
    plan: { grade: 0.075, turn: 200, hairpin: 26, gap: 45 },
    tunnel: { from: [-250, -200], to: [-480, -1150] },
    // Out of the north portal, along the hillside (level with it) into the touge as it comes down.
    merge: true,
    drawn: 4,
    // (In line with the bore for the last 70 m before the south portal; the tail runs south of the
    // touge, away from it, then climbs to meet it square.)
    // Forks off the mountain road at a slant, straight up the hillside to where it turns west.
    drawnHead: 1,
    points: [[981, 277], [1009, 145], [-233, -132], [-250, -200], [-480, -1150], [-502, -1164], [-590, -1180], [-664, -1156], [-674, -1088]],
  },
  {
    // Rally stage in the southern foothills: asphalt and gravel in turn, down to the highway.
    id: 'rally-south',
    name: 'Foothills rally',
    width: 7,
    maxGrade: 0.13,
    smoothing: 36,
    noBridges: true,
    ramps: 'end',
    sections: [
      [0, 'asphalt'],
      [0.2, 'gravel'],
      [0.5, 'asphalt'],
      [0.68, 'gravel'],
      [0.9, 'asphalt'],
    ],
    stage: { name: 'Foothills rally', start: 0.04, finish: 0.96 },
    plan: { grade: 0.11, hairpin: 14, meander: 14 },
    points: [
      [820, 420], [400, 500], [147, 613], [-30, 700], [-200, 587], [-330, 340], [-560, 260], [-667, 467], [-860, 300], [-1080, 360],
      [-960, 560], [-1093, 800], [-933, 1267],
    ],
  },

  // ---- the north and the west --------------------------------------------------------------------
  {
    id: 'harbour',
    name: 'Harbour road',
    width: 8,
    maxGrade: 0.08,
    ramps: 'start',
    plan: { grade: 0.07, hairpin: 20 },
    points: [[747, -2480], [693, -2733], [627, -2987], [573, -3120]],
  },
  {
    id: 'airport',
    name: 'Airport road',
    width: 10,
    maxGrade: 0.07,
    ramps: 'start',
    plan: { grade: 0.07, turn: 400, hairpin: 24 },
    // Onto the apron, between the hangars.
    drawn: 1,
    points: [[-1933, -2080], [-1432, -2325], [-1430, -2372]],
  },
  {
    // The coast road, north: from the fishing village west along the north shore, past the airport
    // and down the west coast to the west interchange.
    id: 'coast-north',
    name: 'North coast road',
    width: 8,
    maxGrade: 0.07,
    smoothing: 30,
    plan: { grade: 0.06, hairpin: 26 },
    points: [[573, -3120], [-160, -3150], [-1200, -3150], [-2267, -2950], [-3000, -2500], [-3330, -1700], [-3380, -900], [-3200, -300]],
  },
  {
    // The west interchange: out to the coast roads.
    id: 'west',
    name: 'West road',
    width: 9,
    maxGrade: 0.07,
    ramps: 'start',
    points: [[-2867, -133], [-3050, -220], [-3200, -300]],
  },
  {
    // The coast road, south: from the west interchange down the west coast, round the inlet, along
    // the south shore past the beaches and the circuits to the port.
    id: 'coast-south',
    name: 'South coast road',
    width: 8,
    maxGrade: 0.07,
    smoothing: 30,
    plan: { grade: 0.06, hairpin: 26 },
    points: [
      [-3200, -300], [-3150, 200], [-2700, 400], [-2570, 700], [-2700, 1150], [-3100, 1550], [-3000, 2150], [-2500, 2750],
      [-1800, 3050], [-1000, 3150], [-200, 3050], [450, 2750], [850, 2350], [918, 2044],
    ],
  },
  {
    // Rally stage in the western forest: gravel, from the highway to the quarry.
    id: 'rally-west',
    name: 'Forest rally',
    width: 7,
    maxGrade: 0.14,
    smoothing: 14,
    surface: 'gravel',
    lines: false,
    noBridges: true,
    ramps: 'start',
    stage: { name: 'Forest rally', start: 0.03, finish: 0.97 },
    plan: { grade: 0.12, hairpin: 14, meander: 14 },
    points: [
      [-3133, -933], [-2733, -1467], [-2373, -1667], [-2080, -1547], [-2160, -1267], [-1933, -1067], [-1750, -850], [-1480, -950],
      [-1350, -1200], [-1100, -1350], [-827, -1640],
    ],
  },
  {
    // A gravel track off the touge where it runs along the ridge, up to the summit.
    id: 'summit-trail',
    name: 'Summit trail',
    width: 5.5,
    maxGrade: 0.19,
    smoothing: 10,
    surface: 'gravel',
    lines: false,
    noBridges: true,
    plan: { grade: 0.16, cell: 10, hairpin: 14, gap: 40 },
    points: [[-372, -1017], [-430, -700]],
  },
  {
    id: 'circuit',
    name: 'Circuit road',
    width: 8,
    ramps: 'start',
    plan: { grade: 0.07, hairpin: 18 },
    // Into the Grand Prix circuit through an opening in its outer wall.
    drawn: 1,
    points: [[-1733, 1267], [-1745, 1340], [-1865, 1618], [-1846, 1653]],
  },

  // ---- the east -------------------------------------------------------------------------------------
  {
    // Across the strait on the suspension bridge to the islet.
    id: 'islet',
    name: 'Islet bridge',
    width: 10,
    maxGrade: 0.07,
    deck: 15,
    suspension: true,
    // (Off the east interchange's far roundabout: its own would have run into that one's slip roads.)
    ramps: 'start',
    via: 'village',
    points: [[2689, -960], [2813, -869], [2920, -811], [3067, -763], [3227, -711], [3387, -657], [3493, -623], [3587, -707], [3640, -880]],
  },
  { id: 'stunt', name: 'Stunt park road', width: 8, maxGrade: 0.08, points: [[2200, -560], [2195, -250], [2187, 45]] },

  // ---- the coast's places: port, beach, marina, lighthouse (sites.ts) ---------------------------------
  {
    // Off the waterfront, down onto the port's quays.
    id: 'port-quay',
    name: 'Port road',
    width: 10,
    lines: false,
    maxGrade: 0.07,
    smoothing: 16,
    points: [[1121, 1966], [1126, 2020], [1140, 2080], [1150, 2150]],
  },
  {
    // On from the waterfront's east end along the cliffs to the lighthouse.
    id: 'lighthouse',
    name: 'Lighthouse road',
    width: 6.5,
    lines: false,
    maxGrade: 0.09,
    smoothing: 30,
    points: [[2620, 2140], [2690, 2150], [2900, 2140], [3100, 2060], [3280, 1965], [3378, 1925]],
  },
  {
    // Off the lighthouse road, down the slope to the marina on the shore.
    id: 'marina-road',
    name: 'Marina road',
    width: 8,
    maxGrade: 0.1,
    smoothing: 30,
    points: [[2690, 2150], [2672, 2250], [2676, 2340], [2712, 2402], [2780, 2420], [2890, 2418]],
  },
  {
    // Off the waterfront, down to the beach's car park.
    id: 'beach',
    name: 'Beach road',
    width: 7,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[2458, 2111], [2450, 2170], [2438, 2230], [2428, 2262]],
  },

  // ---- villages: their streets (houses line them, see places.ts) ------------------------------------
  {
    // On from the harbour road across the north coast road (a crossroads), up through the square.
    id: 'fishing-high-street',
    name: 'Fishing village',
    width: 6.5,
    lines: false,
    maxGrade: 0.09,
    smoothing: 20,
    points: [[573, -3120], [574, -3190], [571, -3250], [560, -3320], [548, -3352]],
  },
  {
    // Across the square, east and west, to the last houses.
    id: 'fishing-cross-street',
    name: 'Fishing village',
    width: 5.5,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[468, -3266], [520, -3254], [572, -3240], [628, -3232], [684, -3214]],
  },
  {
    // Off the island highway (an interchange, the village is inside the ring), through the square.
    id: 'farming-village',
    name: 'Farming village',
    width: 6,
    lines: false,
    maxGrade: 0.08,
    smoothing: 70,
    plan: { grade: 0.07, hairpin: 18 },
    // (Off the west interchange's far roundabout, then along the highway: one of its own would
    // have run into that one's slip roads.)
    ramps: 'start',
    via: 'west',
    drawn: 2,
    points: [[-2542, 415], [-2330, 208], [-2267, 160], [-2190, 104]],
  },
  {
    // A farm lane across the square.
    id: 'farming-lane',
    name: 'Farming village',
    width: 5,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    sections: [[0, 'gravel']],
    points: [[-2214, 236], [-2267, 160], [-2327, 84]],
  },
  {
    // On from the lane's end, across the fields to the farm's yard.
    id: 'farm-track',
    name: 'Farm track',
    width: 4.5,
    lines: false,
    maxGrade: 0.1,
    sections: [[0, 'gravel']],
    plan: { grade: 0.09, hairpin: 14 },
    points: [[-2327, 84], [-2693, -470]],
  },

  // ---- Montalto, the hill town in the south (hilltown-plan.ts), and the roads up to it -------------
  // (Last of all: the network above was planned without them, and stays as it was.)
  ...townStreets(),
  {
    // From the island highway (the foothills rally's interchange, its south roundabout) across the
    // plain and up the north flank in hairpins to the north gate.
    id: 'montalto',
    name: 'Montalto road',
    stage: { name: 'Montalto hillclimb', start: 0.05, finish: 0.97 },
    width: 7,
    maxGrade: 0.09,
    smoothing: 40,
    guardrails: true,
    ramps: 'start',
    via: 'rally-south',
    snap: 12,
    plan: { grade: 0.075, cell: 10, turn: 100, hairpin: 18, gap: 45, meander: 10 },
    points: [[-930, 1335], [-760, 1640], [...GATES.north]],
  },
  {
    // Out of the south gate, down the south flank and across the coastal plain to the coast road.
    id: 'montalto-coast',
    name: 'Montalto road',
    width: 6.5,
    maxGrade: 0.1,
    smoothing: 36,
    guardrails: true,
    snap: 12,
    plan: { grade: 0.08, cell: 10, turn: 140, hairpin: 18, gap: 45 },
    points: [[...GATES.south], [-650, 2760], [-619, 3130]],
  },
  {
    // From the west gate down to the plain and across it to the Grand Prix circuit's road.
    id: 'montalto-west',
    name: 'Montalto road',
    width: 6.5,
    maxGrade: 0.1,
    smoothing: 36,
    guardrails: true,
    snap: 12,
    plan: { grade: 0.08, cell: 10, turn: 100, hairpin: 18, gap: 45, meander: 14 },
    points: [[...GATES.west], [-1480, 2150], [-1737, 1440]],
  },
  {
    // From the east gate down across the north-east flank, then east over the plain (north of the
    // drift circuit) to the coast road outside the city.
    id: 'montalto-east',
    name: 'Montalto road',
    width: 6.5,
    maxGrade: 0.1,
    smoothing: 36,
    guardrails: true,
    snap: 12,
    plan: { grade: 0.08, cell: 10, turn: 140, hairpin: 18, gap: 45 },
    points: [[...GATES.east], [-170, 1990], [470, 2140], [704, 2509]],
  },

  // ---- the north-east: the hamlet of Castelvecchio under the ruined castle -------------------------
  {
    id: 'castelvecchio-street',
    name: 'Castelvecchio',
    width: 6,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[2160, -1650], [2155, -1580], [2150, -1500], [2140, -1430], [2125, -1360]],
  },
  {
    id: 'castelvecchio-lane',
    name: 'Castelvecchio',
    width: 6,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[2062, -1506], [2106, -1503], [2150, -1500], [2195, -1494], [2238, -1484]],
  },
  {
    // From the island highway (an interchange of its own) up the north-east slopes, round under
    // the castle's knoll, into the hamlet.
    id: 'castle-road',
    name: 'Castle road',
    width: 7,
    maxGrade: 0.09,
    smoothing: 40,
    ramps: 'start',
    snap: 12,
    plan: { grade: 0.07, hairpin: 18, meander: 12 },
    points: [[2240, -2215], [2040, -1960], [2160, -1650]],
  },
  {
    // On south out of the hamlet, down to the village road.
    id: 'castelvecchio-road',
    name: 'Castle road',
    width: 6.5,
    maxGrade: 0.09,
    smoothing: 36,
    snap: 12,
    plan: { grade: 0.075, hairpin: 16, meander: 14 },
    points: [[2125, -1360], [2120, -1010], [2006, -632]],
  },
  {
    // Up from the hamlet in hairpins to the castle's gate.
    id: 'castle-lane',
    name: 'Castle lane',
    stage: { name: 'Castle climb', start: 0.04, finish: 0.95 },
    width: 5,
    lines: false,
    maxGrade: 0.12,
    smoothing: 24,
    guardrails: true,
    snap: 12,
    plan: { grade: 0.1, cell: 10, turn: 100, hairpin: 14, gap: 35 },
    points: [[2062, -1506], [1960, -1770], [1878, -1898]],
  },

  // ---- the north: the hamlet of Pineta between the highway and the coast ---------------------------
  {
    id: 'pineta-street',
    name: 'Pineta',
    width: 6,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[5, -2585], [2, -2642], [0, -2700], [-3, -2760], [-8, -2820]],
  },
  {
    id: 'pineta-lane',
    name: 'Pineta',
    width: 6,
    lines: false,
    maxGrade: 0.1,
    smoothing: 16,
    points: [[-110, -2706], [-55, -2703], [0, -2700], [55, -2696], [110, -2689]],
  },
  {
    // From the touge's interchange (its north roundabout) across the hills to the hamlet.
    id: 'pineta',
    name: 'Pineta road',
    width: 7,
    maxGrade: 0.09,
    smoothing: 40,
    ramps: 'start',
    via: 'touge',
    snap: 12,
    plan: { grade: 0.07, hairpin: 18, meander: 14 },
    points: [[-340, -2290], [-210, -2430], [5, -2585]],
  },
  {
    // On north out of the hamlet, through the pines down to the north coast road.
    id: 'pineta-coast',
    name: 'Pineta road',
    width: 6.5,
    maxGrade: 0.09,
    smoothing: 36,
    snap: 12,
    plan: { grade: 0.07, hairpin: 18, meander: 14 },
    points: [[-8, -2820], [-120, -2990], [-164, -3152]],
  },
];

/** The road network: the plan, with the roads redrawn or added in Blender. */
export const ROADS: RoadDef[] = applyMapRoads(PLANNED_ROADS);

// ---- places -------------------------------------------------------------------------------------------

export const PLACES = {
  /** Runway 09/27 along x at z, its ends at x0 and x1, on the airport pad. */
  airfield: { x0: -1950 + -1100 * (S - 1), x1: -250 + -1100 * (S - 1), z: -1880 * S, y: 22 },
  fishingVillage: { x: 430 * S, z: -2430 * S },
  harbour: { x: 640 * S, z: -2560 * S },
  mountainVillage: { x: 820 * S, z: -640 * S },
  farmingVillage: { x: -1700 * S, z: 120 * S },
  farm: { x: -2020 * S, z: -380 * S },
  quarry: { x: -1150 * S, z: -1150 * S },
  pass: { x: -50 * S, z: -780 * S },
  summit: { x: -430 * S, z: -660 * S },
  stuntPark: { x: 1640 * S, z: 160 * S },
  islet: { x: 2730 * S, z: -530 * S },
  lighthouse: { x: 2560 * S, z: 1440 * S },
  marina: { x: 2875, z: 2415 },
  beach: { x: 1720 * S, z: 1720 * S },
  port: { x: 860 * S, z: 1560 * S },
  downtown: { x: 1300 * S, z: 1310 * S },
};

/** The middle of the stunt park's pad (teleport, target cars). */
export const STUNT_PARK = { x: PLACES.stuntPark.x, y: 16, z: PLACES.stuntPark.z + 20 };

/**
 * Inside the obstacle-free approach to either end of the runway: 1200 m out from each end, 80 m
 * either side of the centre line at the end, widening by 15 %. No trees grow there.
 */
export function inRunwayApproach(x: number, z: number): boolean {
  const a = PLACES.airfield;
  const d = x < a.x0 ? a.x0 - x : x > a.x1 ? x - a.x1 : 0;
  if (d > 1200) return false;
  return Math.abs(z - a.z) < 80 + d * 0.15;
}
