import { actualDistance, planetDistance } from './engine';
import type { MapPresetId, MapPresetInfo, Owner, Planet } from './types';

export const MAP_PRESETS: MapPresetInfo[] = [
  {
    id: 'random',
    name: '对称随机星图',
    description: '复刻 2010 官方 map_generator_v2 对称算法，支持任意种子',
  },
  {
    id: 'spiral-galaxy',
    name: '双旋臂星系',
    description: '两条对数螺旋星臂从星核延伸，内外节点交错纵深',
  },
  {
    id: 'nebula-ring',
    name: '星云圣环',
    description: '外围高产资源环带拱卫中央 5 产高地要塞',
  },
  {
    id: 'twin-archipelago',
    name: '双岛海峡',
    description: '两片对称星岛被中空海峡隔开，争夺关键桥头堡',
  },
  {
    id: 'singularity-void',
    name: '奇点虚空',
    description: '中央引力奇点空无一物，迫使舰队沿南北两翼包抄迂回',
  },
  {
    id: 'classic-ring',
    name: '星环双子',
    description: '外环高产星与内环前哨交错，经典攻防节奏',
  },
  {
    id: 'twin-bridges',
    name: '双桥对峙',
    description: '两条对称推进路线夹击中央高产要塞',
  },
  {
    id: 'central-fortress',
    name: '中央要塞',
    description: '中心 5 产星重兵把守，外围低成本矿星争夺',
  },
  {
    id: 'cluster-clash',
    name: '双星团会战',
    description: '两侧密集发育星团 + 中线稀疏争夺区',
  },
  {
    id: 'hourglass-pass',
    name: '沙漏隘口',
    description: '中央狭窄瓶颈与两翼宽阔迂回航道，兵家必争之地',
  },
  {
    id: 'diamond-citadel',
    name: '菱形圣殿',
    description: '内外双层菱形星阵拱卫中央 5 产圣殿核心',
  },
  {
    id: 'meteor-belt',
    name: '陨石星带',
    description: '斜贯星域的密集陨石走廊，点缀高产矿藏口袋',
  },
  {
    id: 'binary-stars',
    name: '双星引力井',
    description: '中央虚空两侧各立一座 5 产双星枢纽，环绕对称卫星群',
  },
  {
    id: 'crossroads-nexus',
    name: '十字枢纽',
    description: '纵横十字主干道交汇于中央节点，四面受敌的快节奏绞肉场',
  },
  {
    id: 'orbital-lanes',
    name: '轨道航道',
    description: '北中南三条平行推进轨道，考验多线调度与转线支援',
  },
  {
    id: 'hyperion-crown',
    name: '海伯利安王冠',
    description: '南北对称的王冠弧线星群，顶端的 5 产王冠明珠决定胜负',
  },
  {
    id: 'vortex-rift',
    name: '漩涡裂隙',
    description: 'S 形扭曲裂隙星域，局部不对称口袋暗藏全局点对称玄机',
  },
  {
    id: 'titan-bastion',
    name: '泰坦壁垒',
    description: '重兵把守的 90 舰中央泰坦要塞，外围层层防线拱卫',
  },
  {
    id: 'starlight-arch',
    name: '星光穹拱',
    description: '中路空旷无核，南北双层穹顶星拱展开高产远程对攻',
  },
  {
    id: 'omega-colosseum',
    name: '欧米茄斗兽场',
    description: '宏伟椭圆角斗场环抱中央 75 舰高产核心，终极荣耀之战',
  },
];

// Mulberry32 deterministic PRNG
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function randFloat(rng: () => number, min: number, max: number): number {
  return rng() * (max - min) + min;
}

function randRadius(rng: () => number, minR: number, maxR: number): number {
  let val = minR - 1;
  while (val < minR) {
    val = Math.sqrt(rng()) * maxR;
  }
  return val;
}

function polarToXY(r: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return {
    x: Number((r * Math.cos(rad)).toFixed(4)),
    y: Number((r * Math.sin(rad)).toFixed(4)),
  };
}

const MIN_PLANETS = 15;
const MAX_PLANETS = 29;
const MAX_CENTRAL = 5;
const MIN_SHIPS = 1;
const MAX_SHIPS = 100;
const MIN_GROWTH = 1;
const MAX_GROWTH = 5;
const MIN_DISTANCE = 2;
const MIN_STARTING_DISTANCE = 6;
const MAX_RADIUS = 15;
const EPSILON = 0.002;

function isPairInvalid(
  p1: Pick<Planet, 'x' | 'y'>,
  p2: Pick<Planet, 'x' | 'y'>,
  planets: readonly Planet[]
): boolean {
  const aDist = actualDistance(p1, p2);
  if (planetDistance(p1, p2) < MIN_DISTANCE || Math.abs(aDist - Math.round(aDist)) < EPSILON) {
    return true;
  }
  for (const p of planets) {
    const d1 = actualDistance(p, p1);
    const d2 = actualDistance(p, p2);
    if (
      planetDistance(p, p1) < MIN_DISTANCE ||
      planetDistance(p, p2) < MIN_DISTANCE ||
      Math.abs(d1 - Math.round(d1)) < EPSILON ||
      Math.abs(d2 - Math.round(d2)) < EPSILON
    ) {
      return true;
    }
  }
  return false;
}

function isSingleInvalid(p1: Pick<Planet, 'x' | 'y'>, planets: readonly Planet[]): boolean {
  for (const p of planets) {
    const d = actualDistance(p, p1);
    if (planetDistance(p, p1) < MIN_DISTANCE || Math.abs(d - Math.round(d)) < EPSILON) {
      return true;
    }
  }
  return false;
}

export function generateSymmetricMap(seed: number = Date.now()): Planet[] {
  const rng = createRng(seed);
  let planetsToGenerate = randInt(rng, MIN_PLANETS, MAX_PLANETS);
  const radialSymmetry = rng() >= 0.5;
  const symmetryType = radialSymmetry ? 1 : -1;

  if (radialSymmetry && planetsToGenerate % 2 === 0) {
    planetsToGenerate = planetsToGenerate >= MAX_PLANETS ? MIN_PLANETS : planetsToGenerate + 1;
  }

  const rawPlanets: Array<Omit<Planet, 'id'>> = [
    {
      x: 0,
      y: 0,
      owner: 0,
      ships: randInt(rng, MIN_SHIPS, MAX_SHIPS),
      growthRate: randInt(rng, 0, MAX_GROWTH),
    },
  ];
  planetsToGenerate -= 1;

  const tempPlanets = (): Planet[] => rawPlanets.map((p, i) => ({ ...p, id: i }));

  // Home planets
  let r = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
  let theta1 = randFloat(rng, 0, 360);
  let theta2 = radialSymmetry ? (theta1 < 180 ? theta1 + 180 : theta1 - 180) : randFloat(rng, 0, 360);
  let c1 = polarToXY(r, theta1);
  let c2 = polarToXY(r, theta2);

  let guard = 0;
  while (
    (isPairInvalid(c1, c2, tempPlanets()) || planetDistance(c1, c2) < MIN_STARTING_DISTANCE) &&
    guard++ < 500
  ) {
    r = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
    theta1 = randFloat(rng, 0, 360);
    theta2 = radialSymmetry ? (theta1 < 180 ? theta1 + 180 : theta1 - 180) : randFloat(rng, 0, 360);
    c1 = polarToXY(r, theta1);
    c2 = polarToXY(r, theta2);
  }

  rawPlanets.push({ ...c1, owner: 1, ships: 100, growthRate: 5 });
  rawPlanets.push({ ...c2, owner: 2, ships: 100, growthRate: 5 });
  planetsToGenerate -= 2;

  // Central equidistant neutrals
  if (radialSymmetry) {
    const noCenterPairs = randInt(rng, 0, Math.floor(MAX_CENTRAL / 2));
    const thetaA = (theta1 + theta2) / 2;
    const thetaB = thetaA + 180;
    for (let i = 0; i < noCenterPairs; i++) {
      let cr = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
      let ca = polarToXY(cr, thetaA);
      let cb = polarToXY(cr, thetaB);
      let cg = 0;
      while (isPairInvalid(ca, cb, tempPlanets()) && cg++ < 400) {
        cr = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
        ca = polarToXY(cr, thetaA);
        cb = polarToXY(cr, thetaB);
      }
      const ships = randInt(rng, MIN_SHIPS, MAX_SHIPS);
      const growthRate = randInt(rng, MIN_GROWTH, MAX_GROWTH);
      rawPlanets.push({ ...ca, owner: 0, ships, growthRate });
      rawPlanets.push({ ...cb, owner: 0, ships, growthRate });
      planetsToGenerate -= 2;
    }
  } else {
    const minCentral = planetsToGenerate % 2;
    const possibleCounts: number[] = [];
    for (let c = minCentral; c <= MAX_CENTRAL; c += 2) {
      possibleCounts.push(c);
    }
    const noCenter = possibleCounts[randInt(rng, 0, possibleCounts.length - 1)];
    let theta = (theta1 + theta2) / 2;
    if (rng() >= 0.5) theta += 180;
    for (let i = 0; i < noCenter; i++) {
      let cr = randRadius(rng, 0, MAX_RADIUS);
      let cp = polarToXY(cr, theta);
      let cg = 0;
      while (isSingleInvalid(cp, tempPlanets()) && cg++ < 400) {
        cr = randRadius(rng, 0, MAX_RADIUS);
        cp = polarToXY(cr, theta);
      }
      rawPlanets.push({
        ...cp,
        owner: 0,
        ships: randInt(rng, MIN_SHIPS, MAX_SHIPS),
        growthRate: randInt(rng, MIN_GROWTH, MAX_GROWTH),
      });
      planetsToGenerate -= 1;
    }
  }

  // Remaining symmetric pairs
  const pairs = Math.floor(planetsToGenerate / 2);
  const homeDist = planetDistance(rawPlanets[1], rawPlanets[2]);
  for (let i = 0; i < pairs; i++) {
    let pr = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
    let pTheta = randFloat(rng, 0, 360);
    let p1c = polarToXY(pr, theta1 + pTheta);
    let p2c = polarToXY(pr, theta2 + symmetryType * pTheta);
    let pg = 0;
    while (isPairInvalid(p1c, p2c, tempPlanets()) && pg++ < 400) {
      pr = randRadius(rng, MIN_DISTANCE, MAX_RADIUS);
      pTheta = randFloat(rng, 0, 360);
      p1c = polarToXY(pr, theta1 + pTheta);
      p2c = polarToXY(pr, theta2 + symmetryType * pTheta);
    }

    const maxShipsForFirst = i === 0 ? Math.min(100, 5 * homeDist - 1) : MAX_SHIPS;
    const ships = randInt(rng, MIN_SHIPS, Math.max(MIN_SHIPS, maxShipsForFirst));
    const growthRate = randInt(rng, MIN_GROWTH, MAX_GROWTH);
    rawPlanets.push({ ...p1c, owner: 0, ships, growthRate });
    rawPlanets.push({ ...p2c, owner: 0, ships, growthRate });
  }

  // Translate to positive coordinates centered around (15, 15)
  return rawPlanets.map((p, id) => ({
    id,
    x: Number((p.x + MAX_RADIUS).toFixed(4)),
    y: Number((p.y + MAX_RADIUS).toFixed(4)),
    owner: p.owner,
    ships: p.ships,
    growthRate: p.growthRate,
  }));
}

function makePresetPlanet(
  id: number,
  x: number,
  y: number,
  owner: Owner,
  ships: number,
  growthRate: number
): Planet {
  return { id, x, y, owner, ships, growthRate };
}

function buildSymmetricPreset(
  pairs: Array<[number, number, number, number]>,
  center?: { ships: number; growthRate: number }
): Planet[] {
  const planets: Planet[] = [];
  let id = 0;
  // Homeworlds
  planets.push(makePresetPlanet(id++, 3.5, 15, 1, 100, 5));
  planets.push(makePresetPlanet(id++, 26.5, 15, 2, 100, 5));

  if (center) {
    planets.push(makePresetPlanet(id++, 15, 15, 0, center.ships, center.growthRate));
  }

  for (const [dx, dy, ships, growth] of pairs) {
    planets.push(makePresetPlanet(id++, 15 - dx, 15 - dy, 0, ships, growth));
    planets.push(makePresetPlanet(id++, 15 + dx, 15 + dy, 0, ships, growth));
  }
  return planets;
}

function roundCoord(v: number): number {
  return Number(v.toFixed(4));
}

function mirrorPoint(p: { x: number; y: number }): { x: number; y: number } {
  return {
    x: roundCoord(30 - p.x),
    y: roundCoord(30 - p.y),
  };
}

function inBounds(p: { x: number; y: number }): boolean {
  return p.x >= 1.0 && p.x <= 29.0 && p.y >= 1.0 && p.y <= 29.0;
}

function canPlaceSymmetricPair(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  existing: readonly Pick<Planet, 'x' | 'y'>[],
  minCenterDist = 0
): boolean {
  if (!inBounds(p1) || !inBounds(p2)) return false;
  if (planetDistance(p1, p2) < MIN_DISTANCE || actualDistance(p1, p2) < MIN_DISTANCE) return false;
  const center = { x: 15, y: 15 };
  if (minCenterDist > 0 && (actualDistance(p1, center) < minCenterDist || actualDistance(p2, center) < minCenterDist)) {
    return false;
  }
  for (const e of existing) {
    if (
      planetDistance(p1, e) < MIN_DISTANCE ||
      planetDistance(p2, e) < MIN_DISTANCE ||
      actualDistance(p1, e) < MIN_DISTANCE ||
      actualDistance(p2, e) < MIN_DISTANCE
    ) {
      return false;
    }
  }
  return true;
}

export function generateSpiralGalaxyMap(seed: number): Planet[] {
  const rng = createRng(seed);
  const planets: Planet[] = [];
  let id = 0;

  const baseAngle = randFloat(rng, 0, Math.PI * 2);
  const handedness = rng() < 0.5 ? 1 : -1;
  const tightness = randFloat(rng, 0.28, 0.42);

  const spiralPoint = (r: number, tOffset: number, jitterR = 0, jitterA = 0): { x: number; y: number } => {
    const angle = baseAngle + handedness * (tightness * r + tOffset) + jitterA;
    const rr = r + jitterR;
    return {
      x: roundCoord(15 + rr * Math.cos(angle)),
      y: roundCoord(15 + rr * Math.sin(angle)),
    };
  };

  // Homeworlds along the two opposite spiral arms
  const homeR = randFloat(rng, 8.2, 10.2);
  const h1 = spiralPoint(homeR, 0);
  const h2 = mirrorPoint(h1);
  planets.push(makePresetPlanet(id++, h1.x, h1.y, 1, 100, 5));
  planets.push(makePresetPlanet(id++, h2.x, h2.y, 2, 100, 5));

  // Rich central core
  planets.push(makePresetPlanet(id++, 15, 15, 0, randInt(rng, 35, 55), randInt(rng, 4, 5)));

  // Inner & outer spiral arm nodes
  const radii = [3.6, 5.2, 6.8, 11.4, 12.8, 13.8, 4.5, 7.6, 10.6];
  for (let i = 0; i < radii.length; i++) {
    const targetR = radii[i];
    const armOffset = i >= 6 ? handedness * 0.55 : 0;
    let placed = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      const jr = randFloat(rng, -0.7, 0.7);
      const ja = randFloat(rng, -0.22, 0.22);
      const p1 = spiralPoint(targetR, armOffset, jr, ja);
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets)) {
        const isInner = targetR < 8.0;
        const ships = isInner ? randInt(rng, 18, 42) : randInt(rng, 10, 34);
        const growth = isInner ? randInt(rng, 3, 5) : randInt(rng, 2, 4);
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, ships, growth));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, ships, growth));
        placed = true;
        break;
      }
    }
    if (!placed) continue;
  }

  return planets;
}

export function generateNebulaRingMap(seed: number): Planet[] {
  const rng = createRng(seed);
  const planets: Planet[] = [];
  let id = 0;

  const baseAngle = randFloat(rng, 0, Math.PI * 2);

  // Homeworlds on inner-mid ring
  const homeR = randFloat(rng, 7.5, 9.0);
  const h1 = {
    x: roundCoord(15 + homeR * Math.cos(baseAngle)),
    y: roundCoord(15 + homeR * Math.sin(baseAngle)),
  };
  const h2 = mirrorPoint(h1);
  planets.push(makePresetPlanet(id++, h1.x, h1.y, 1, 100, 5));
  planets.push(makePresetPlanet(id++, h2.x, h2.y, 2, 100, 5));

  // Central high-growth citadel
  planets.push(makePresetPlanet(id++, 15, 15, 0, randInt(rng, 50, 75), 5));

  // Dense outer resource ring (7-8 symmetric pairs)
  const outerPairs = randInt(rng, 7, 8);
  for (let i = 0; i < outerPairs; i++) {
    const sectorAngle = baseAngle + ((i + 0.5) / outerPairs) * Math.PI;
    for (let attempt = 0; attempt < 50; attempt++) {
      const r = randFloat(rng, 11.4, 13.8);
      const a = sectorAngle + randFloat(rng, -0.18, 0.18);
      const p1 = { x: roundCoord(15 + r * Math.cos(a)), y: roundCoord(15 + r * Math.sin(a)) };
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets)) {
        const ships = randInt(rng, 14, 38);
        const growth = randInt(rng, 3, 5);
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, ships, growth));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, ships, growth));
        break;
      }
    }
  }

  // Inner escort outposts (2-3 pairs)
  const innerPairs = randInt(rng, 2, 3);
  for (let i = 0; i < innerPairs; i++) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const r = randFloat(rng, 4.0, 6.2);
      const a = baseAngle + randFloat(rng, 0.35, Math.PI - 0.35);
      const p1 = { x: roundCoord(15 + r * Math.cos(a)), y: roundCoord(15 + r * Math.sin(a)) };
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets)) {
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, randInt(rng, 10, 26), randInt(rng, 2, 4)));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, randInt(rng, 10, 26), randInt(rng, 2, 4)));
        break;
      }
    }
  }

  return planets;
}

export function generateTwinArchipelagoMap(seed: number): Planet[] {
  const rng = createRng(seed);
  const planets: Planet[] = [];
  let id = 0;

  const axisAngle = randFloat(rng, -0.45, 0.45) + (rng() < 0.5 ? 0 : Math.PI / 2);
  const cosA = Math.cos(axisAngle);
  const sinA = Math.sin(axisAngle);

  const toWorld = (u: number, v: number): { x: number; y: number } => ({
    x: roundCoord(15 + u * cosA - v * sinA),
    y: roundCoord(15 + u * sinA + v * cosA),
  });

  // Homeworlds in opposite island clusters
  const h1 = toWorld(-randFloat(rng, 9.2, 10.6), randFloat(rng, -2.0, 2.0));
  const h2 = mirrorPoint(h1);
  planets.push(makePresetPlanet(id++, h1.x, h1.y, 1, 100, 5));
  planets.push(makePresetPlanet(id++, h2.x, h2.y, 2, 100, 5));

  // Key bridge planets in the mid-space strait
  const hasCenterBridge = rng() < 0.5;
  if (hasCenterBridge) {
    planets.push(makePresetPlanet(id++, 15, 15, 0, randInt(rng, 28, 45), randInt(rng, 4, 5)));
  }
  const bridgePairs = hasCenterBridge ? 1 : 2;
  for (let i = 0; i < bridgePairs; i++) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const u = randFloat(rng, -2.2, 2.2);
      const v = (i === 0 ? 1 : -1) * randFloat(rng, 4.2, 7.5);
      const p1 = toWorld(u, v);
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets)) {
        const ships = randInt(rng, 22, 42);
        const growth = randInt(rng, 3, 5);
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, ships, growth));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, ships, growth));
        break;
      }
    }
  }

  // Two symmetric island clusters (5-6 pairs)
  const islandPairs = randInt(rng, 5, 6);
  for (let i = 0; i < islandPairs; i++) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const u = -randFloat(rng, 5.4, 12.6);
      const v = randFloat(rng, -7.8, 7.8);
      const p1 = toWorld(u, v);
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets)) {
        const ships = randInt(rng, 8, 30);
        const growth = randInt(rng, 2, 4);
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, ships, growth));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, ships, growth));
        break;
      }
    }
  }

  return planets;
}

export function generateSingularityVoidMap(seed: number): Planet[] {
  const rng = createRng(seed);
  const planets: Planet[] = [];
  let id = 0;

  const VOID_RADIUS = 4.2;
  const baseAngle = randFloat(rng, 0, Math.PI * 2);

  // Homeworlds on opposite sides of the void
  const homeR = randFloat(rng, 8.8, 10.6);
  const h1 = {
    x: roundCoord(15 + homeR * Math.cos(baseAngle)),
    y: roundCoord(15 + homeR * Math.sin(baseAngle)),
  };
  const h2 = mirrorPoint(h1);
  planets.push(makePresetPlanet(id++, h1.x, h1.y, 1, 100, 5));
  planets.push(makePresetPlanet(id++, h2.x, h2.y, 2, 100, 5));

  // Flanking planets in the annulus around the empty central void
  const pairCount = randInt(rng, 8, 10);
  for (let i = 0; i < pairCount; i++) {
    const sector = baseAngle + ((i + 0.5) / pairCount) * Math.PI;
    for (let attempt = 0; attempt < 60; attempt++) {
      const r = randFloat(rng, VOID_RADIUS + 0.4, 13.6);
      const a = sector + randFloat(rng, -0.25, 0.25);
      const p1 = { x: roundCoord(15 + r * Math.cos(a)), y: roundCoord(15 + r * Math.sin(a)) };
      const p2 = mirrorPoint(p1);
      if (canPlaceSymmetricPair(p1, p2, planets, VOID_RADIUS)) {
        const isFlankCore = Math.abs(Math.sin(a - baseAngle)) > 0.7 && r < 8.5;
        const ships = isFlankCore ? randInt(rng, 22, 46) : randInt(rng, 10, 32);
        const growth = isFlankCore ? randInt(rng, 4, 5) : randInt(rng, 2, 4);
        planets.push(makePresetPlanet(id++, p1.x, p1.y, 0, ships, growth));
        planets.push(makePresetPlanet(id++, p2.x, p2.y, 0, ships, growth));
        break;
      }
    }
  }

  return planets;
}

export function getMapByPreset(preset: MapPresetId, seed: number): Planet[] {
  switch (preset) {
    case 'spiral-galaxy':
      return generateSpiralGalaxyMap(seed);
    case 'nebula-ring':
      return generateNebulaRingMap(seed);
    case 'twin-archipelago':
      return generateTwinArchipelagoMap(seed);
    case 'singularity-void':
      return generateSingularityVoidMap(seed);
    case 'classic-ring':
      return buildSymmetricPreset(
        [
          [8.2, 5.2, 15, 3],
          [8.2, -5.2, 22, 4],
          [4.0, 8.6, 35, 5],
          [4.0, -8.6, 18, 2],
          [0, 6.2, 42, 4],
          [5.0, 2.1, 12, 2],
          [13.6, 0, 25, 3],
        ],
        { ships: 48, growthRate: 5 }
      );
    case 'twin-bridges':
      return buildSymmetricPreset(
        [
          [7.5, 4.5, 14, 3],
          [7.5, -4.5, 14, 3],
          [3.2, 5.2, 28, 4],
          [3.2, -5.2, 28, 4],
          [0, 9.5, 45, 5],
          [10.2, 6.5, 18, 2],
          [6.0, 0, 20, 2],
        ],
        { ships: 60, growthRate: 5 }
      );
    case 'central-fortress':
      return buildSymmetricPreset(
        [
          [9.0, 3.8, 10, 2],
          [9.0, -3.8, 12, 3],
          [6.5, 7.8, 20, 3],
          [6.5, -7.8, 16, 2],
          [3.8, 2.6, 26, 4],
          [3.8, -2.6, 26, 4],
          [0, 7.5, 38, 4],
        ],
        { ships: 85, growthRate: 5 }
      );
    case 'cluster-clash':
      return buildSymmetricPreset(
        [
          [9.5, 2.8, 12, 3],
          [8.0, 6.2, 18, 4],
          [10.8, -3.5, 15, 2],
          [7.2, -5.0, 24, 3],
          [4.5, 1.5, 32, 4],
          [2.2, 6.8, 40, 5],
          [1.8, -7.2, 36, 4],
        ],
        { ships: 30, growthRate: 3 }
      );
    case 'hourglass-pass':
      return buildSymmetricPreset(
        [
          [0, 3.6, 26, 4],
          [4.2, 2.2, 18, 3],
          [4.2, -2.2, 18, 3],
          [8.0, 5.5, 14, 2],
          [8.0, -5.5, 14, 2],
          [10.5, 9.0, 30, 4],
          [10.5, -9.0, 30, 4],
        ],
        { ships: 50, growthRate: 5 }
      );
    case 'diamond-citadel':
      return buildSymmetricPreset(
        [
          [0, 9.5, 38, 4],
          [5.5, 5.0, 22, 3],
          [5.5, -5.0, 22, 3],
          [8.5, 0, 16, 3],
          [3.0, 2.4, 28, 4],
          [3.0, -2.4, 28, 4],
          [11.5, 7.5, 20, 3],
        ],
        { ships: 70, growthRate: 5 }
      );
    case 'meteor-belt':
      return buildSymmetricPreset(
        [
          [2.5, 2.5, 18, 3],
          [5.0, 5.0, 24, 4],
          [7.5, 7.5, 15, 2],
          [2.0, -6.5, 35, 5],
          [6.5, -3.5, 14, 2],
          [10.0, 4.5, 20, 3],
          [9.0, -8.5, 28, 4],
        ],
        { ships: 32, growthRate: 4 }
      );
    case 'binary-stars':
      return buildSymmetricPreset([
        [5.5, 0, 45, 5],
        [5.5, 4.2, 20, 3],
        [5.5, -4.2, 20, 3],
        [2.2, 2.6, 26, 4],
        [2.2, -2.6, 26, 4],
        [8.8, 3.8, 14, 2],
        [8.8, -3.8, 14, 2],
        [0, 8.5, 36, 4],
      ]);
    case 'crossroads-nexus':
      return buildSymmetricPreset(
        [
          [0, 4.5, 25, 4],
          [0, 9.5, 36, 4],
          [4.5, 0, 25, 4],
          [8.0, 0, 15, 2],
          [5.5, 5.5, 20, 3],
          [5.5, -5.5, 20, 3],
          [10.5, 6.5, 16, 3],
        ],
        { ships: 55, growthRate: 5 }
      );
    case 'orbital-lanes':
      return buildSymmetricPreset(
        [
          [7.5, 0, 16, 3],
          [3.8, 0, 22, 3],
          [9.5, 6.5, 14, 2],
          [5.0, 6.5, 24, 4],
          [0, 6.5, 38, 5],
          [9.5, -6.5, 14, 2],
          [5.0, -6.5, 24, 4],
        ],
        { ships: 40, growthRate: 4 }
      );
    case 'hyperion-crown':
      return buildSymmetricPreset(
        [
          [0, 10.5, 48, 5],
          [4.8, 8.2, 30, 4],
          [4.8, -8.2, 30, 4],
          [9.0, 5.2, 18, 3],
          [9.0, -5.2, 18, 3],
          [4.2, 2.5, 20, 3],
          [6.8, -1.8, 14, 2],
        ],
        { ships: 42, growthRate: 4 }
      );
    case 'vortex-rift':
      return buildSymmetricPreset(
        [
          [3.2, 3.8, 22, 4],
          [6.8, 6.2, 26, 4],
          [10.5, 8.5, 18, 3],
          [4.8, -2.5, 16, 3],
          [8.2, -5.8, 24, 3],
          [1.5, -8.8, 34, 5],
          [11.8, -4.2, 12, 2],
        ],
        { ships: 36, growthRate: 4 }
      );
    case 'titan-bastion':
      return buildSymmetricPreset(
        [
          [4.0, 0, 34, 4],
          [2.8, 4.8, 28, 4],
          [2.8, -4.8, 28, 4],
          [7.8, 3.2, 14, 2],
          [7.8, -3.2, 14, 2],
          [7.5, 8.8, 22, 3],
          [7.5, -8.8, 22, 3],
        ],
        { ships: 90, growthRate: 5 }
      );
    case 'starlight-arch':
      return buildSymmetricPreset([
        [0, 4.8, 36, 5],
        [0, 10.2, 44, 5],
        [4.5, 4.0, 22, 3],
        [4.5, -4.0, 22, 3],
        [8.5, 7.2, 16, 3],
        [8.5, -7.2, 16, 3],
        [8.2, 2.2, 12, 2],
        [8.2, -2.2, 12, 2],
      ]);
    case 'omega-colosseum':
      return buildSymmetricPreset(
        [
          [0, 8.2, 40, 5],
          [4.8, 7.2, 28, 4],
          [4.8, -7.2, 28, 4],
          [8.8, 4.5, 20, 3],
          [8.8, -4.5, 20, 3],
          [5.2, 0, 24, 3],
          [2.6, 3.6, 32, 4],
          [2.6, -3.6, 32, 4],
        ],
        { ships: 75, growthRate: 5 }
      );
    case 'random':
    default:
      return generateSymmetricMap(seed);
  }
}

export function generateMegaGalaxyMap(
  seed: number,
  planetCount: number,
  coreGrowth = 8
): Planet[] {
  const target = Math.max(30, Math.min(60, Math.floor(planetCount)));
  const rng = createRng(seed ^ 0x4d454741);
  const cx = 19;
  const cy = 19;
  const halfSpan = 16.5;
  const minDist = 2.55;

  const planets: Planet[] = [
    { id: 0, owner: 0, ships: 55, growthRate: coreGrowth, x: cx, y: cy },
  ];

  // Symmetric homeworlds placed near opposite corners
  const hx = 12.5 + rng() * 2.5;
  const hy = 9.5 + rng() * 3.5;
  const p1Home: Planet = { id: 1, owner: 1, ships: 100, growthRate: 5, x: cx - hx, y: cy - hy };
  const p2Home: Planet = { id: 2, owner: 2, ships: 100, growthRate: 5, x: cx + hx, y: cy + hy };
  planets.push(p1Home, p2Home);

  const isValid = (x: number, y: number): boolean => {
    if (x < cx - halfSpan || x > cx + halfSpan || y < cy - halfSpan || y > cy + halfSpan) return false;
    if (Math.hypot(x - cx, y - cy) < minDist) return false;
    for (const p of planets) {
      if (Math.hypot(p.x - x, p.y - y) < minDist) return false;
    }
    return true;
  };

  let attempts = 0;
  while (planets.length + 1 < target && attempts < 2000) {
    attempts++;
    const x = cx + (rng() * 2 - 1) * halfSpan;
    const y = cy + (rng() * 2 - 1) * halfSpan;
    const mx = 2 * cx - x;
    const my = 2 * cy - y;
    if (Math.hypot(x - mx, y - my) < minDist) continue;
    if (!isValid(x, y) || !isValid(mx, my)) continue;
    const growth = 1 + Math.floor(rng() * 5);
    const ships = 8 + Math.floor(rng() * 44);
    planets.push({
      id: planets.length,
      owner: 0,
      ships,
      growthRate: growth,
      x,
      y,
    });
    planets.push({
      id: planets.length,
      owner: 0,
      ships,
      growthRate: growth,
      x: mx,
      y: my,
    });
  }

  return planets;
}

export function assign3DElevation<T extends { id: number; x: number; y: number; z?: number; owner: number; ships: number; growthRate: number }>(
  planets: readonly T[],
  seed: number,
  maxZ = 4.5
): T[] {
  const out = planets.map((p) => ({ ...p }));
  if (out.length === 0) return out;
  if (maxZ <= 0) {
    for (const p of out) p.z = 0;
    return out;
  }

  let sumX = 0;
  let sumY = 0;
  for (const p of out) {
    sumX += p.x;
    sumY += p.y;
  }
  const cx = sumX / out.length;
  const cy = sumY / out.length;

  const rng = createRng((seed ^ 0x3d3d3d3d) >>> 0);
  const assigned = new Array<boolean>(out.length).fill(false);

  const assignPair = (i: number, j: number) => {
    const sign = rng() < 0.5 ? 1 : -1;
    const mag = (0.3 + rng() * 0.7) * maxZ;
    const z = Number((sign * mag).toFixed(2));
    out[i].z = z;
    out[j].z = -z;
    assigned[i] = true;
    assigned[j] = true;
  };

  // Pass 1: point-symmetric pairs around centroid (covers radial symmetry & presets)
  for (let i = 0; i < out.length; i++) {
    if (assigned[i]) continue;
    let bestJ = -1;
    let bestErr = 0.35;
    for (let j = i + 1; j < out.length; j++) {
      if (assigned[j]) continue;
      const err = Math.hypot(out[i].x + out[j].x - 2 * cx, out[i].y + out[j].y - 2 * cy);
      if (err < bestErr) {
        bestErr = err;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      assignPair(i, bestJ);
    }
  }

  // Pass 2: mirror-symmetric / opposite-owner pairs
  for (let i = 0; i < out.length; i++) {
    if (assigned[i]) continue;
    const ri = Math.hypot(out[i].x - cx, out[i].y - cy);
    if (ri < 0.25) continue; // central planet stays at z = 0
    let bestJ = -1;
    let bestErr = 0.35;
    for (let j = i + 1; j < out.length; j++) {
      if (assigned[j]) continue;
      const oppositeHomes =
        (out[i].owner === 1 && out[j].owner === 2) ||
        (out[i].owner === 2 && out[j].owner === 1);
      const sameStats = out[i].ships === out[j].ships && out[i].growthRate === out[j].growthRate;
      if (!oppositeHomes && !sameStats) continue;
      const rj = Math.hypot(out[j].x - cx, out[j].y - cy);
      const err = Math.abs(ri - rj);
      if (oppositeHomes || err < bestErr) {
        bestErr = err;
        bestJ = j;
        if (oppositeHomes) break;
      }
    }
    if (bestJ >= 0) {
      assignPair(i, bestJ);
    }
  }

  for (let i = 0; i < out.length; i++) {
    if (!assigned[i]) {
      out[i].z = 0;
    }
  }

  return out;
}
