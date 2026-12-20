import { actualDistance, DEFAULT_MAX_TURNS, planetDistance } from './engine';
import { createRng } from './mapGenerator';
import { segmentIntersectsCircle, type SpireTopology } from './roguelike';
import type {
  BotGameView,
  Fleet,
  Order,
  Owner,
  Planet,
  PlayerId,
  TurnSnapshot,
} from './types';

export type CoopSlot = 1 | 2 | 3 | 4;
export type CoopOwner = 0 | CoopSlot;
export type CoopTeam = 1 | 2; // 1 = Blue Alliance [1, 2], 2 = Red Coalition [3, 4]

export interface CoopSlotMeta {
  slot: CoopSlot;
  team: CoopTeam;
  name: string;
  role: string;
  color: string;
}

export const COOP_SLOTS: Record<CoopSlot, CoopSlotMeta> = {
  1: { slot: 1, team: 1, name: 'Player', role: 'Blue Alliance', color: '#38bdf8' },
  2: { slot: 2, team: 1, name: 'Ally AI', role: 'Blue Alliance', color: '#22c55e' },
  3: { slot: 3, team: 2, name: 'Enemy AI 1', role: 'Red Coalition', color: '#fb7185' },
  4: { slot: 4, team: 2, name: 'Enemy AI 2', role: 'Red Coalition', color: '#f97316' },
};

export interface CoopPlanet {
  id: number;
  x: number;
  y: number;
  z?: number;
  owner: CoopOwner;
  ships: number;
  growthRate: number;
}

export interface CoopFleet {
  id: number;
  owner: CoopSlot;
  ships: number;
  sourceId: number;
  destinationId: number;
  totalTurns: number;
  turnsRemaining: number;
}

export interface CoopState {
  turn: number;
  maxTurns: number;
  planets: CoopPlanet[];
  fleets: CoopFleet[];
  nextFleetId: number;
  winnerTeam: CoopTeam | 'draw' | null;
}

export interface CoopStats {
  teamAShips: number;
  teamAGrowth: number;
  teamAPlanets: number;
  teamBShips: number;
  teamBGrowth: number;
  teamBPlanets: number;
  slotShips: Record<CoopSlot, number>;
  slotPlanets: Record<CoopSlot, number>;
}

export function getTeamForSlot(slot: CoopSlot): CoopTeam {
  return slot === 1 || slot === 2 ? 1 : 2;
}

export function cloneCoopPlanets(planets: readonly CoopPlanet[]): CoopPlanet[] {
  return planets.map((p) => ({ ...p }));
}

export function cloneCoopFleets(fleets: readonly CoopFleet[]): CoopFleet[] {
  return fleets.map((f) => ({ ...f }));
}

export function createInitialCoopState(
  initialPlanets: readonly CoopPlanet[],
  maxTurns: number = DEFAULT_MAX_TURNS
): CoopState {
  return {
    turn: 0,
    maxTurns,
    planets: cloneCoopPlanets(initialPlanets),
    fleets: [],
    nextFleetId: 1,
    winnerTeam: null,
  };
}

function roundCoord(v: number): number {
  return Number(v.toFixed(4));
}

function rotate90AroundCenter(p: { x: number; y: number }, steps: 0 | 1 | 2 | 3): { x: number; y: number } {
  const dx = p.x - 15;
  const dy = p.y - 15;
  switch (steps) {
    case 0:
      return { x: roundCoord(15 + dx), y: roundCoord(15 + dy) };
    case 1:
      return { x: roundCoord(15 - dy), y: roundCoord(15 + dx) };
    case 2:
      return { x: roundCoord(15 - dx), y: roundCoord(15 - dy) };
    case 3:
      return { x: roundCoord(15 + dy), y: roundCoord(15 - dx) };
  }
}

function isPointInPositiveBounds(p: { x: number; y: number }): boolean {
  return p.x >= 1 && p.x <= 29 && p.y >= 1 && p.y <= 29;
}

function isQuartetValid(
  pts: readonly [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }],
  existing: readonly Pick<CoopPlanet, 'x' | 'y'>[],
  minDist = 2
): boolean {
  for (let i = 0; i < 4; i++) {
    if (!isPointInPositiveBounds(pts[i])) return false;
    for (let j = i + 1; j < 4; j++) {
      if (planetDistance(pts[i], pts[j]) < minDist || actualDistance(pts[i], pts[j]) < minDist) {
        return false;
      }
    }
    for (const e of existing) {
      if (planetDistance(pts[i], e) < minDist || actualDistance(pts[i], e) < minDist) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Generates a 4-fold rotationally symmetric map around (15, 15).
 * Slots 1 & 2 (Team A) and Slots 3 & 4 (Team B) start at symmetric corners
 * with 100 ships and growthRate 5, with symmetric neutral planets.
 */
export function generateCoopMap(seed: number = Date.now()): CoopPlanet[] {
  const rng = createRng(seed);
  const planets: CoopPlanet[] = [];
  let id = 0;

  // Optional central neutral planet at (15, 15) — invariant under 90° rotation
  const hasCenter = rng() < 0.75;
  if (hasCenter) {
    const centerShips = Math.floor(rng() * 41) + 25; // 25..65
    const centerGrowth = Math.floor(rng() * 3) + 3; // 3..5
    planets.push({
      id: id++,
      x: 15,
      y: 15,
      owner: 0,
      ships: centerShips,
      growthRate: centerGrowth,
    });
  }

  // 4 symmetric homeworlds (diagonal allies: 1 & 2 opposite, 3 & 4 opposite)
  const homeR = 8.5 + rng() * 3.8; // 8.5..12.3
  const homeTheta = 0.25 + rng() * (Math.PI / 2 - 0.5);
  const h0 = {
    x: roundCoord(15 + homeR * Math.cos(homeTheta)),
    y: roundCoord(15 + homeR * Math.sin(homeTheta)),
  };
  const homeCorners: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ] = [
    rotate90AroundCenter(h0, 0),
    rotate90AroundCenter(h0, 1),
    rotate90AroundCenter(h0, 2),
    rotate90AroundCenter(h0, 3),
  ];

  // Assign slots so teammates (1,2) and (3,4) sit diagonally across the map
  const homeSlots: [CoopSlot, CoopSlot, CoopSlot, CoopSlot] = [1, 3, 2, 4];
  for (let i = 0; i < 4; i++) {
    planets.push({
      id: id++,
      x: homeCorners[i].x,
      y: homeCorners[i].y,
      owner: homeSlots[i],
      ships: 100,
      growthRate: 5,
    });
  }

  // Symmetric neutral quartets (4 to 6 quartets => 16..24 neutral planets + optional center)
  const quartetCount = Math.floor(rng() * 3) + 4; // 4..6
  for (let q = 0; q < quartetCount; q++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const r = 2.6 + Math.sqrt(rng()) * 11.4; // 2.6..14.0
      const theta = rng() * (Math.PI / 2);
      const base = {
        x: roundCoord(15 + r * Math.cos(theta)),
        y: roundCoord(15 + r * Math.sin(theta)),
      };
      const quartet: [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ] = [
        rotate90AroundCenter(base, 0),
        rotate90AroundCenter(base, 1),
        rotate90AroundCenter(base, 2),
        rotate90AroundCenter(base, 3),
      ];

      if (isQuartetValid(quartet, planets, 2)) {
        const ships = Math.floor(rng() * 46) + 5; // 5..50
        const growthRate = Math.floor(rng() * 5) + 1; // 1..5
        for (let i = 0; i < 4; i++) {
          planets.push({
            id: id++,
            x: quartet[i].x,
            y: quartet[i].y,
            owner: 0,
            ships,
            growthRate,
          });
        }
        break;
      }
    }
  }

  return planets;
}

/**
 * Projects CoopState into a 2-player BotGameView from the perspective of `slot`.
 * - `slot` planets => owner 1, included in `myPlanets`
 * - allied teammate planets => owner 1 in `planets`, NOT in `myPlanets` (friendly, but bot cannot launch from them)
 * - opposing team planets => owner 2, in `enemyPlanets` & `notMyPlanets`
 * - `myFleets` includes fleets from both allied slots so teammates coordinate
 */
export function createCoopBotView(state: CoopState, slot: CoopSlot, topology?: SpireTopology): BotGameView {
  const myTeam = getTeamForSlot(slot);

  const planets: Planet[] = [];
  const myPlanets: Planet[] = [];
  const neutralPlanets: Planet[] = [];
  const enemyPlanets: Planet[] = [];
  const notMyPlanets: Planet[] = [];

  for (const cp of state.planets) {
    let viewOwner: Owner;
    if (cp.owner === 0) {
      viewOwner = 0;
    } else if (getTeamForSlot(cp.owner) === myTeam) {
      viewOwner = 1;
    } else {
      viewOwner = 2;
    }

    const p: Planet = {
      id: cp.id,
      x: cp.x,
      y: cp.y,
      z: cp.z,
      owner: viewOwner,
      ships: cp.ships,
      growthRate: cp.growthRate,
    };
    planets.push(p);

    if (cp.owner === slot) {
      myPlanets.push(p);
    } else if (cp.owner === 0) {
      neutralPlanets.push(p);
      notMyPlanets.push(p);
    } else if (getTeamForSlot(cp.owner) !== myTeam) {
      enemyPlanets.push(p);
      notMyPlanets.push(p);
    }
    // Note: allied teammate planets have viewOwner === 1 in `planets`,
    // and are intentionally excluded from `myPlanets`, `enemyPlanets`, and `notMyPlanets`.
  }

  const fleets: Fleet[] = [];
  const myFleets: Fleet[] = [];
  const enemyFleets: Fleet[] = [];

  for (const cf of state.fleets) {
    const isFriendly = getTeamForSlot(cf.owner) === myTeam;
    const viewOwner: PlayerId = isFriendly ? 1 : 2;
    const f: Fleet = {
      id: cf.id,
      owner: viewOwner,
      ships: cf.ships,
      sourceId: cf.sourceId,
      destinationId: cf.destinationId,
      totalTurns: cf.totalTurns,
      turnsRemaining: cf.turnsRemaining,
    };
    fleets.push(f);
    if (isFriendly) {
      myFleets.push(f);
    } else {
      enemyFleets.push(f);
    }
  }

  return {
    turn: state.turn,
    maxTurns: state.maxTurns,
    planets,
    fleets,
    myPlanets,
    neutralPlanets,
    enemyPlanets,
    notMyPlanets,
    myFleets,
    enemyFleets,
    distance: (sourceId: number, destinationId: number): number => {
      const s = planets[sourceId];
      const d = planets[destinationId];
      if (!s || !d) return Infinity;
      if (sourceId === destinationId) return 0;
      if (
        topology?.blackHole &&
        segmentIntersectsCircle(
          s.x,
          s.y,
          d.x,
          d.y,
          topology.blackHole.cx,
          topology.blackHole.cy,
          topology.blackHole.radius
        )
      ) {
        return Infinity;
      }
      let dist = planetDistance(s, d);
      if (
        topology?.hyperspaceLanes.some(
          (l) =>
            (l.fromId === sourceId && l.toId === destinationId) ||
            (l.fromId === destinationId && l.toId === sourceId)
        )
      ) {
        dist = Math.max(1, Math.ceil(dist / 2));
      }
      if (
        topology?.asteroidBelt &&
        segmentIntersectsCircle(
          s.x,
          s.y,
          d.x,
          d.y,
          topology.asteroidBelt.cx,
          topology.asteroidBelt.cy,
          topology.asteroidBelt.radius
        )
      ) {
        dist += topology.asteroidBelt.delayTurns;
      }
      return dist;
    },
  };
}

function applyCoopOrders(
  planets: CoopPlanet[],
  fleets: CoopFleet[],
  orders: readonly Order[],
  slot: CoopSlot,
  nextFleetIdRef: { value: number },
  topology?: SpireTopology
): void {
  for (const order of orders) {
    const ships = Math.floor(order.ships);
    if (!Number.isFinite(ships) || ships <= 0) continue;
    if (order.sourceId === order.destinationId) continue;

    const src = planets[order.sourceId];
    const dst = planets[order.destinationId];
    if (!src || !dst) continue;
    if (src.owner !== slot) continue;
    if (ships > src.ships) continue;
    if (
      topology?.blackHole &&
      segmentIntersectsCircle(
        src.x,
        src.y,
        dst.x,
        dst.y,
        topology.blackHole.cx,
        topology.blackHole.cy,
        topology.blackHole.radius
      )
    ) {
      continue;
    }

    src.ships -= ships;
    let dist = planetDistance(src, dst);
    if (
      topology?.hyperspaceLanes.some(
        (l) =>
          (l.fromId === src.id && l.toId === dst.id) ||
          (l.fromId === dst.id && l.toId === src.id)
      )
    ) {
      dist = Math.max(1, Math.ceil(dist / 2));
    }
    let launchedShips = ships;
    if (
      topology?.asteroidBelt &&
      segmentIntersectsCircle(
        src.x,
        src.y,
        dst.x,
        dst.y,
        topology.asteroidBelt.cx,
        topology.asteroidBelt.cy,
        topology.asteroidBelt.radius
      )
    ) {
      dist += topology.asteroidBelt.delayTurns;
      launchedShips = Math.max(1, Math.round(ships * (1 - topology.asteroidBelt.attritionRate)));
    }
    fleets.push({
      id: nextFleetIdRef.value++,
      owner: slot,
      ships: launchedShips,
      sourceId: src.id,
      destinationId: dst.id,
      totalTurns: dist,
      turnsRemaining: dist,
    });
  }
}

function pickWinningSlotInTeam(
  team: CoopTeam,
  arrivingBySlot: Record<CoopSlot, number>
): CoopSlot {
  if (team === 1) {
    return arrivingBySlot[1] >= arrivingBySlot[2] ? 1 : 2;
  }
  return arrivingBySlot[3] >= arrivingBySlot[4] ? 3 : 4;
}

export function computeCoopStatsFromEntities(
  planets: readonly CoopPlanet[],
  fleets: readonly CoopFleet[]
): CoopStats {
  const slotShips: Record<CoopSlot, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const slotPlanets: Record<CoopSlot, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  let teamAGrowth = 0;
  let teamBGrowth = 0;

  for (const p of planets) {
    if (p.owner !== 0) {
      slotShips[p.owner] += p.ships;
      slotPlanets[p.owner] += 1;
      if (getTeamForSlot(p.owner) === 1) {
        teamAGrowth += p.growthRate;
      } else {
        teamBGrowth += p.growthRate;
      }
    }
  }

  for (const f of fleets) {
    slotShips[f.owner] += f.ships;
  }

  return {
    teamAShips: slotShips[1] + slotShips[2],
    teamAGrowth,
    teamAPlanets: slotPlanets[1] + slotPlanets[2],
    teamBShips: slotShips[3] + slotShips[4],
    teamBGrowth,
    teamBPlanets: slotPlanets[3] + slotPlanets[4],
    slotShips,
    slotPlanets,
  };
}

export function computeCoopStats(state: CoopState): CoopStats {
  return computeCoopStatsFromEntities(state.planets, state.fleets);
}

export function stepCoopTurn(
  state: CoopState,
  ordersBySlot: Partial<Record<CoopSlot, readonly Order[]>>,
  topology?: SpireTopology
): CoopState {
  if (state.winnerTeam !== null) {
    return state;
  }

  const planets = cloneCoopPlanets(state.planets);
  const fleets = cloneCoopFleets(state.fleets);
  const nextFleetIdRef = { value: state.nextFleetId };

  // 1. Departure
  const slots: CoopSlot[] = [1, 2, 3, 4];
  for (const slot of slots) {
    const orders = ordersBySlot[slot];
    if (orders && orders.length > 0) {
      applyCoopOrders(planets, fleets, orders, slot, nextFleetIdRef, topology);
    }
  }

  // 2. Advancement
  for (const p of planets) {
    if (p.owner !== 0) {
      p.ships += p.growthRate;
    }
  }
  for (const f of fleets) {
    f.turnsRemaining -= 1;
  }

  // 3. Arrival (Faction-based combat & friendly reinforcement)
  const arrivingByPlanet = new Map<number, CoopFleet[]>();
  const remainingFleets: CoopFleet[] = [];

  for (const f of fleets) {
    if (f.turnsRemaining <= 0) {
      const list = arrivingByPlanet.get(f.destinationId);
      if (list) list.push(f);
      else arrivingByPlanet.set(f.destinationId, [f]);
    } else {
      remainingFleets.push(f);
    }
  }

  for (const [planetId, arriving] of arrivingByPlanet.entries()) {
    const planet = planets[planetId];
    if (!planet) continue;

    type Faction = 0 | CoopTeam;
    const factionForces: Record<Faction, number> = { 0: 0, 1: 0, 2: 0 };
    const arrivingBySlot: Record<CoopSlot, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };

    if (planet.owner === 0) {
      factionForces[0] += planet.ships;
    } else {
      factionForces[getTeamForSlot(planet.owner)] += planet.ships;
    }

    for (const f of arriving) {
      factionForces[getTeamForSlot(f.owner)] += f.ships;
      arrivingBySlot[f.owner] += f.ships;
    }

    const entries: Array<{ faction: Faction; ships: number }> = [
      { faction: 0 as Faction, ships: factionForces[0] },
      { faction: 1 as Faction, ships: factionForces[1] },
      { faction: 2 as Faction, ships: factionForces[2] },
    ]
      .filter((e) => e.ships > 0)
      .sort((a, b) => b.ships - a.ships);

    if (entries.length === 0) {
      planet.ships = 0;
    } else {
      const top1 = entries[0];
      const top2 = entries[1];

      if (top2 && top1.ships === top2.ships) {
        // Tie: original owner retains with 0 ships
        planet.ships = 0;
      } else {
        const remainingShips = top2 ? top1.ships - top2.ships : top1.ships;
        const winningFaction = top1.faction;

        if (winningFaction === 0) {
          planet.owner = 0;
          planet.ships = remainingShips;
        } else if (planet.owner !== 0 && getTeamForSlot(planet.owner) === winningFaction) {
          // Same faction already owns the planet: allied fleets reinforce without changing owner
          planet.ships = remainingShips;
        } else {
          // New faction captures the planet: assign to slot contributing most arriving ships
          planet.owner = pickWinningSlotInTeam(winningFaction, arrivingBySlot);
          planet.ships = remainingShips;
        }
      }
    }
  }

  // 4. Endgame check
  const nextTurn = state.turn + 1;
  const stats = computeCoopStatsFromEntities(planets, remainingFleets);

  let winnerTeam: CoopTeam | 'draw' | null = null;
  if (stats.teamAShips === 0 && stats.teamBShips === 0) {
    winnerTeam = 'draw';
  } else if (stats.teamBShips === 0) {
    winnerTeam = 1;
  } else if (stats.teamAShips === 0) {
    winnerTeam = 2;
  } else if (nextTurn >= state.maxTurns) {
    if (stats.teamAShips > stats.teamBShips) winnerTeam = 1;
    else if (stats.teamBShips > stats.teamAShips) winnerTeam = 2;
    else winnerTeam = 'draw';
  }

  return {
    turn: nextTurn,
    maxTurns: state.maxTurns,
    planets,
    fleets: remainingFleets,
    nextFleetId: nextFleetIdRef.value,
    winnerTeam,
  };
}

export function toCanvasSnapshot(state: CoopState): {
  snapshot: TurnSnapshot;
  slotOwners: Record<number, CoopOwner>;
  fleetSlots: Record<number, CoopSlot>;
} {
  const slotOwners: Record<number, CoopOwner> = {};
  const fleetSlots: Record<number, CoopSlot> = {};
  let neutralPlanets = 0;

  const planets: Planet[] = state.planets.map((cp) => {
    slotOwners[cp.id] = cp.owner;
    if (cp.owner === 0) neutralPlanets += 1;
    return {
      id: cp.id,
      x: cp.x,
      y: cp.y,
      z: cp.z,
      owner: cp.owner === 0 ? 0 : getTeamForSlot(cp.owner),
      ships: cp.ships,
      growthRate: cp.growthRate,
    };
  });

  const fleets: Fleet[] = state.fleets.map((cf) => {
    fleetSlots[cf.id] = cf.owner;
    return {
      id: cf.id,
      owner: getTeamForSlot(cf.owner),
      ships: cf.ships,
      sourceId: cf.sourceId,
      destinationId: cf.destinationId,
      totalTurns: cf.totalTurns,
      turnsRemaining: cf.turnsRemaining,
    };
  });

  const coopStats = computeCoopStats(state);

  return {
    snapshot: {
      turn: state.turn,
      planets,
      fleets,
      stats: {
        p1Ships: coopStats.teamAShips,
        p2Ships: coopStats.teamBShips,
        p1Growth: coopStats.teamAGrowth,
        p2Growth: coopStats.teamBGrowth,
        p1Planets: coopStats.teamAPlanets,
        p2Planets: coopStats.teamBPlanets,
        neutralPlanets,
      },
      winner: state.winnerTeam,
    },
    slotOwners,
    fleetSlots,
  };
}
