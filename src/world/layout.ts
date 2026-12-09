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
import { SEA_LEVEL } from './island';
import type { RoadDef } from './roadline';
import type { TrackDef } from './track';

/** World square side (m), terrain cell (m) and cells per side. */
export const WORLD_SIZE = 6144;
export const CELL = 4;
export const CELLS = WORLD_SIZE / CELL;
/** Cars that get past this distance from the centre (on x or z) go back to their last road. */
export const LIMIT = 2980;

export const WATER_LEVEL = SEA_LEVEL;

/** The reservoir in the north-east valley, held by the dam on its north side. */
export const RESERVOIR = { x: 110, z: -1090, rx: 250, rz: 175, y: 92 };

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
  { name: 'airport', y: 22, falloff: 170, rect: [-2060, -2050, -150, -1650] },
  { name: 'downtown', y: 5, falloff: 140, rect: [900, 1150, 1700, 1470] },
  { name: 'port', y: 4, falloff: 45, rect: [600, 1515, 1110, 1720] },
  { name: 'marina', y: 2.2, falloff: 50, rect: [2040, 1600, 2300, 1740] },
  { name: 'stunt park', y: 16, falloff: 90, disc: [1640, 160, 170] },
  { name: 'fishing village', y: 0, natural: true, falloff: 90, disc: [430, -2430, 120] },
  { name: 'mountain village', y: 0, natural: true, falloff: 60, disc: [820, -640, 60] },
  { name: 'farm', y: 0, natural: true, falloff: 100, disc: [-2020, -380, 90] },
  { name: 'farming village', y: 0, natural: true, falloff: 110, disc: [-1700, 120, 130] },
  { name: 'quarry', y: -18, natural: true, falloff: 36, disc: [-1150, -1150, 120] },
  { name: 'islet base', y: 6, falloff: 60, rect: [2640, -900, 2820, -160] },
  { name: 'lighthouse', y: 0, natural: true, falloff: 40, disc: [2560, 1440, 40] },
  // A viewpoint on the summit, where the 4x4 trail ends: the very top levelled a little.
  { name: 'summit', y: -5, natural: true, falloff: 45, disc: [-430, -660, 26] },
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
  points: (
    [
      [-180, 300], [-180, 600], [-185, 860], [-230, 930], [-320, 950], [-450, 915], [-560, 945], [-680, 940],
      [-750, 895], [-735, 835], [-650, 800], [-580, 745], [-620, 680], [-740, 650], [-860, 580], [-905, 450],
      [-860, 330], [-760, 275], [-640, 300], [-560, 370], [-480, 345], [-420, 280], [-330, 245], [-230, 250],
    ] as [number, number][]
  ).map(([x, z]) => [x - 940, z + 900] as [number, number]),
};

/** Drift circuit (south coast, by the port): wide and twisty. */
export const DRIFT: TrackDef = {
  id: 'drift',
  name: 'Drift circuit',
  width: 16,
  runoff: 7,
  wall: 'blocks',
  y: 32,
  points: (
    [
      [-300, -420], [-300, -600], [-340, -700], [-430, -720], [-480, -660], [-560, -640], [-620, -700], [-600, -800],
      [-680, -880], [-800, -870], [-860, -780], [-800, -700], [-840, -600], [-820, -470], [-720, -420], [-640, -480],
      [-560, -440], [-470, -380], [-380, -360],
    ] as [number, number][]
  ).map(([x, z]) => [x + 680, z + 2070] as [number, number]),
};

// ---- roads ------------------------------------------------------------------------------------------

/**
 * The road network. Order matters: a road that starts or ends on an earlier one takes its height
 * there, so the ring highway comes first, then the roads that branch off it.
 */
export const ROADS: RoadDef[] = [
  {
    // The highway round the island, a few hundred metres inland: gentle grades, viaducts over the
    // valleys, two lanes each way.
    id: 'ring',
    name: 'Island highway',
    // Two carriageways of two 3.5 m lanes, a hard shoulder each side, a 2 m central reserve.
    width: 24,
    lanes: 2,
    maxGrade: 0.06,
    smoothing: 60,
    closed: true,
    points: [
      [-2300, -1450], [-1700, -1500], [-1000, -1520], [-400, -1560], [150, -1700], [700, -1900], [1300, -1950],
      [1800, -1620], [2030, -1050], [2000, -420], [1950, 250], [1850, 780], [1300, 640], [800, 660], [350, 900],
      [-100, 1000], [-700, 950], [-1300, 950], [-1800, 760], [-1860, 360], [-2150, -100], [-2350, -700],
    ],
  },
  {
    // From the east plain up to the mountain village.
    id: 'village',
    name: 'Village road',
    width: 7.5,
    maxGrade: 0.08,
    plan: { grade: 0.07, hairpin: 16 },
    points: [[1987, -300], [1320, -560], [820, -640]],
  },
  {
    // Rally stage in the southern foothills: asphalt and gravel in turn.
    id: 'rally-south',
    name: 'Foothills rally',
    width: 7,
    maxGrade: 0.14,
    smoothing: 18,
    sections: [
      [0, 'asphalt'],
      [0.2, 'gravel'],
      [0.5, 'asphalt'],
      [0.68, 'gravel'],
      [0.9, 'asphalt'],
    ],
    stage: { name: 'Foothills rally', start: 0.04, finish: 0.96 },
    plan: { grade: 0.11, hairpin: 12 },
    points: [
      [-100, 1000], [-260, 800], [-450, 700], [-660, 760], [-820, 600], [-720, 420], [-500, 350], [-340, 500],
      [-150, 440], [0, 290], [110, 460], [220, 660], [350, 900],
    ],
  },
  {
    // From the highway north of the city up the valley to the mountain village, where the touge
    // starts (which carries on over the top and down to the dam).
    id: 'mountain',
    name: 'Mountain road',
    guardrails: true,
    width: 9,
    maxGrade: 0.08,
    smoothing: 30,
    plan: { grade: 0.07, turn: 80, hairpin: 18 },
    points: [[640, 745], [600, 0], [820, -640]],
  },
  {
    // The touge: from the mountain village up the east face in hairpins to the pass on the
    // summit ridge, then down the north face past the reservoir and over the dam to the north
    // highway.
    // Narrow, guardrails, lanterns; the timed run is the climb and the descent to the lake.
    id: 'touge',
    name: 'Touge pass',
    guardrails: true,
    lamps: true,
    width: 7,
    maxGrade: 0.11,
    smoothing: 14,
    plan: { grade: 0.1, cell: 10, turn: 400, hairpin: 15, gap: 42 },
    stage: { name: 'Touge pass', start: 0.03, finish: 0.8 },
    points: [[820, -640], [350, -650], [-50, -780], [-180, -1120], [20, -1300], [-120, -1630]],
  },
  {
    // Rally stage in the western hills: gravel through the forest, timed.
    id: 'rally-west',
    name: 'Forest rally',
    width: 7,
    maxGrade: 0.15,
    smoothing: 14,
    surface: 'gravel',
    lines: false,
    stage: { name: 'Forest rally', start: 0.03, finish: 0.97 },
    plan: { grade: 0.12, hairpin: 12 },
    points: [
      [-2335, -900], [-2050, -1100], [-1780, -1250], [-1560, -1160], [-1620, -950], [-1450, -800], [-1300, -960],
      [-1230, -720], [-1440, -560], [-1660, -660], [-1860, -600], [-2040, -520], [-2300, -560],
    ],
  },
  {
    // A 4x4 trail from the highway past the quarry and up the west face to the summit plateau.
    id: 'summit-trail',
    name: 'Summit trail',
    width: 5.5,
    maxGrade: 0.2,
    smoothing: 10,
    surface: 'gravel',
    lines: false,
    plan: { grade: 0.17, cell: 10, hairpin: 10, gap: 26 },
    stage: { name: 'Summit climb', start: 0.03, finish: 0.97 },
    points: [[-1365, -1510], [-1150, -1310], [-820, -960], [-560, -760], [-430, -660]],
  },
  // Spurs from the highway.
  {
    id: 'airport',
    name: 'Airport road',
    width: 10,
    maxGrade: 0.07,
    plan: { grade: 0.055, turn: 120, hairpin: 18 },
    points: [[-1450, -1509], [-1300, -1680]],
  },
  { id: 'harbour', name: 'Harbour road', width: 8, maxGrade: 0.08, points: [[560, -1860], [520, -2050], [470, -2240], [430, -2360]] },
  {
    // Along the bay's north shore, climbing, then across the strait on the suspension bridge.
    id: 'islet',
    name: 'Islet bridge',
    width: 10,
    maxGrade: 0.06,
    deck: 18,
    suspension: true,
    // Straight across the strait (the suspension bridge), then round onto the islet.
    points: [[2017, -720], [2110, -652], [2190, -608], [2300, -572], [2420, -533], [2540, -493], [2620, -467], [2690, -530], [2730, -660]],
  },

  { id: 'stunt', name: 'Stunt park road', width: 8, maxGrade: 0.08, points: [[1957, 160], [1880, 160], [1800, 160]] },
  {
    // Down from the highway (where it runs at ground level, before the viaduct) to the circuit.
    id: 'circuit',
    name: 'Circuit road',
    width: 8,
    plan: { grade: 0.075, hairpin: 14 },
    points: [[-1278, 954], [-1284, 994], [-1450, 1120]],
  },
  {
    id: 'village-west',
    name: 'Inlet road',
    width: 7,
    maxGrade: 0.09,
    plan: { grade: 0.07, hairpin: 14 },
    points: [[-1895, 300], [-1780, 200], [-1700, 120], [-1820, 0], [-1960, -120], [-2040, -300]],
  },
  {
    // From the mountain road up to the head of the southern valley, straight through the ridge in
    // a 600 m tunnel, and out on the north face to the touge.
    id: 'tunnel',
    name: 'Tunnel road',
    width: 9,
    maxGrade: 0.08,
    smoothing: 30,
    plan: { grade: 0.075, turn: 120, hairpin: 16, gap: 30 },
    tunnel: { from: [-325, -372], to: [-271, -925] },
    points: [[545, 40], [-325, -372], [-271, -925], [-144, -1045]],
  },
];

// ---- places -------------------------------------------------------------------------------------------

export const PLACES = {
  /** Runway 09/27 along x at z, its ends at x0 and x1, on the airport pad. */
  airfield: { x0: -1950, x1: -250, z: -1880, y: 22 },
  fishingVillage: { x: 430, z: -2430 },
  harbour: { x: 640, z: -2560 },
  mountainVillage: { x: 820, z: -640 },
  farmingVillage: { x: -1700, z: 120 },
  farm: { x: -2020, z: -380 },
  quarry: { x: -1150, z: -1150 },
  pass: { x: -50, z: -780 },
  summit: { x: -430, z: -660 },
  stuntPark: { x: 1640, z: 160 },
  islet: { x: 2730, z: -530 },
  lighthouse: { x: 2560, z: 1440 },
  marina: { x: 2170, z: 1670 },
  beach: { x: 1720, z: 1720 },
  port: { x: 860, z: 1560 },
  downtown: { x: 1300, z: 1310 },
};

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
