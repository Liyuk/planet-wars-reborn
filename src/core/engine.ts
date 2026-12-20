import type {
  Bot,
  BotGameRules,
  BotGameView,
  CreateStateOptions,
  Fleet,
  GameState,
  InterceptEvent,
  MatchWinner,
  Order,
  Owner,
  Planet,
  PlayerId,
  TurnSnapshot,
  TurnStats,
} from './types';

export type { CreateStateOptions, InterceptEvent };

export const DEFAULT_MAX_TURNS = 500;

export function actualDistance(
  a: Pick<Planet, 'x' | 'y' | 'z'>,
  b: Pick<Planet, 'x' | 'y' | 'z'>
): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

export function planetDistance(
  a: Pick<Planet, 'x' | 'y' | 'z'>,
  b: Pick<Planet, 'x' | 'y' | 'z'>
): number {
  return Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))));
}

export function clonePlanets(planets: readonly Planet[]): Planet[] {
  return planets.map((p) => ({ ...p }));
}

export function cloneFleets(fleets: readonly Fleet[]): Fleet[] {
  return fleets.map((f) => ({ ...f }));
}

export function createInitialState(
  initialPlanets: readonly Planet[],
  maxTurnsOrOptions: number | CreateStateOptions = DEFAULT_MAX_TURNS,
  extraOptions?: CreateStateOptions
): GameState {
  const opts = typeof maxTurnsOrOptions === 'number' ? extraOptions : maxTurnsOrOptions;
  const maxTurns =
    typeof maxTurnsOrOptions === 'number'
      ? maxTurnsOrOptions
      : (maxTurnsOrOptions.maxTurns ?? DEFAULT_MAX_TURNS);
  return {
    turn: 0,
    maxTurns,
    planets: clonePlanets(initialPlanets),
    fleets: [],
    nextFleetId: 1,
    winner: null,
    ...(opts?.fleetIntercept ? { fleetIntercept: true } : {}),
    ...(opts?.space3d ? { space3d: true } : {}),
  };
}

export function computeStats(planets: readonly Planet[], fleets: readonly Fleet[]): TurnStats {
  let p1Ships = 0;
  let p2Ships = 0;
  let p1Growth = 0;
  let p2Growth = 0;
  let p1Planets = 0;
  let p2Planets = 0;
  let neutralPlanets = 0;

  for (const p of planets) {
    if (p.owner === 1) {
      p1Ships += p.ships;
      p1Growth += p.growthRate;
      p1Planets += 1;
    } else if (p.owner === 2) {
      p2Ships += p.ships;
      p2Growth += p.growthRate;
      p2Planets += 1;
    } else {
      neutralPlanets += 1;
    }
  }

  for (const f of fleets) {
    if (f.owner === 1) {
      p1Ships += f.ships;
    } else {
      p2Ships += f.ships;
    }
  }

  return {
    p1Ships,
    p2Ships,
    p1Growth,
    p2Growth,
    p1Planets,
    p2Planets,
    neutralPlanets,
  };
}

export function createSnapshot(state: GameState): TurnSnapshot {
  return {
    turn: state.turn,
    planets: clonePlanets(state.planets),
    fleets: cloneFleets(state.fleets),
    stats: computeStats(state.planets, state.fleets),
    winner: state.winner,
    ...(state.interceptEvents && state.interceptEvents.length > 0
      ? { interceptEvents: state.interceptEvents.map((e) => ({ ...e })) }
      : {}),
  };
}

function flipOwner(owner: Owner, perspective: PlayerId): Owner {
  if (owner === 0 || perspective === 1) return owner;
  return owner === 1 ? 2 : 1;
}

function flipPlayer(owner: PlayerId, perspective: PlayerId): PlayerId {
  if (perspective === 1) return owner;
  return owner === 1 ? 2 : 1;
}

export function createBotView(state: GameState, player: PlayerId): BotGameView {
  const planets: Planet[] = state.planets.map((p) => ({
    ...p,
    owner: flipOwner(p.owner, player),
  }));

  const fleets: Fleet[] = state.fleets.map((f) => ({
    ...f,
    owner: flipPlayer(f.owner, player),
  }));

  const myPlanets: Planet[] = [];
  const neutralPlanets: Planet[] = [];
  const enemyPlanets: Planet[] = [];
  const notMyPlanets: Planet[] = [];

  for (const p of planets) {
    if (p.owner === 1) {
      myPlanets.push(p);
    } else {
      notMyPlanets.push(p);
      if (p.owner === 0) neutralPlanets.push(p);
      else enemyPlanets.push(p);
    }
  }

  const myFleets: Fleet[] = [];
  const enemyFleets: Fleet[] = [];
  for (const f of fleets) {
    if (f.owner === 1) myFleets.push(f);
    else enemyFleets.push(f);
  }

  const rules: BotGameRules = {};
  let hasRules = false;
  if (state.fleetIntercept) {
    rules.fleetIntercept = true;
    hasRules = true;
  }
  if (state.space3d) {
    rules.space3d = true;
    hasRules = true;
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
      return planetDistance(s, d);
    },
    ...(hasRules ? { rules } : {}),
  };
}

function applyOrders(
  planets: Planet[],
  fleets: Fleet[],
  orders: readonly Order[],
  player: PlayerId,
  nextFleetIdRef: { value: number }
): void {
  for (const order of orders) {
    const ships = Math.floor(order.ships);
    if (!Number.isFinite(ships) || ships <= 0) continue;
    if (order.sourceId === order.destinationId) continue;

    const src = planets[order.sourceId];
    const dst = planets[order.destinationId];
    if (!src || !dst) continue;
    if (src.owner !== player) continue;
    if (ships > src.ships) continue;

    src.ships -= ships;
    const dist = planetDistance(src, dst);
    fleets.push({
      id: nextFleetIdRef.value++,
      owner: player,
      ships,
      sourceId: src.id,
      destinationId: dst.id,
      totalTurns: dist,
      turnsRemaining: dist,
    });
  }
}

export function resolveHeadOnInterceptions(
  fleets: Fleet[],
  planets: readonly Planet[]
): { fleets: Fleet[]; events: InterceptEvent[] } {
  const working = fleets.map((f) => ({ ...f }));
  const events: InterceptEvent[] = [];

  for (let i = 0; i < working.length; i++) {
    const f1 = working[i];
    if (f1.ships <= 0) continue;

    for (let j = i + 1; j < working.length; j++) {
      const f2 = working[j];
      if (f2.ships <= 0) continue;
      if (f1.owner === f2.owner) continue;
      if (f1.sourceId !== f2.destinationId || f1.destinationId !== f2.sourceId) continue;

      const p1 = 1 - f1.turnsRemaining / Math.max(1, f1.totalTurns);
      const p2 = 1 - f2.turnsRemaining / Math.max(1, f2.totalTurns);
      if (p1 + p2 < 1 - 1e-6) continue;

      const destroyed = Math.min(f1.ships, f2.ships);
      const survivorOwner: 0 | 1 | 2 =
        f1.ships === f2.ships ? 0 : f1.ships > f2.ships ? f1.owner : f2.owner;

      const src = planets[f1.sourceId];
      const dst = planets[f1.destinationId];
      const t = Math.max(0, Math.min(1, (p1 + (1 - p2)) / 2));
      const x = src && dst ? src.x + (dst.x - src.x) * t : 0;
      const y = src && dst ? src.y + (dst.y - src.y) * t : 0;
      const z =
        src && dst ? (src.z ?? 0) + ((dst.z ?? 0) - (src.z ?? 0)) * t : 0;

      f1.ships -= destroyed;
      f2.ships -= destroyed;

      events.push({ x, y, z, destroyed, survivorOwner });
      if (f1.ships <= 0) break;
    }
  }

  return {
    fleets: working.filter((f) => f.ships > 0),
    events,
  };
}

export function stepTurn(
  state: GameState,
  p1Orders: readonly Order[],
  p2Orders: readonly Order[]
): GameState {
  if (state.winner !== null) {
    return state;
  }

  const planets = clonePlanets(state.planets);
  let fleets = cloneFleets(state.fleets);
  const nextFleetIdRef = { value: state.nextFleetId };

  // 1. Departure
  applyOrders(planets, fleets, p1Orders, 1, nextFleetIdRef);
  applyOrders(planets, fleets, p2Orders, 2, nextFleetIdRef);

  // 2. Advancement
  for (const p of planets) {
    if (p.owner !== 0) {
      p.ships += p.growthRate;
    }
  }
  for (const f of fleets) {
    f.turnsRemaining -= 1;
  }

  let interceptEvents: InterceptEvent[] = [];
  if (state.fleetIntercept) {
    const intercepted = resolveHeadOnInterceptions(fleets, planets);
    fleets = intercepted.fleets;
    interceptEvents = intercepted.events;
  }

  // 3. Arrival
  const arrivingByPlanet = new Map<number, Fleet[]>();
  const remainingFleets: Fleet[] = [];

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

    const forces: Record<Owner, number> = { 0: 0, 1: 0, 2: 0 };
    forces[planet.owner] += planet.ships;
    for (const f of arriving) {
      forces[f.owner] += f.ships;
    }

    const entries: Array<{ owner: Owner; ships: number }> = [
      { owner: 0 as Owner, ships: forces[0] },
      { owner: 1 as Owner, ships: forces[1] },
      { owner: 2 as Owner, ships: forces[2] },
    ]
      .filter((e) => e.ships > 0)
      .sort((a, b) => b.ships - a.ships);

    if (entries.length === 0) {
      planet.ships = 0;
    } else if (entries.length === 1) {
      planet.owner = entries[0].owner;
      planet.ships = entries[0].ships;
    } else {
      const top1 = entries[0];
      const top2 = entries[1];
      if (top1.ships === top2.ships) {
        // Tie: original owner keeps the planet with 0 ships
        planet.ships = 0;
      } else {
        planet.owner = top1.owner;
        planet.ships = top1.ships - top2.ships;
      }
    }
  }

  // 4. Endgame check
  const nextTurn = state.turn + 1;
  const stats = computeStats(planets, remainingFleets);

  let winner: MatchWinner = null;
  if (stats.p1Ships === 0 && stats.p2Ships === 0) {
    winner = 'draw';
  } else if (stats.p1Ships === 0) {
    winner = 2;
  } else if (stats.p2Ships === 0) {
    winner = 1;
  } else if (nextTurn >= state.maxTurns) {
    if (stats.p1Ships > stats.p2Ships) winner = 1;
    else if (stats.p2Ships > stats.p1Ships) winner = 2;
    else winner = 'draw';
  }

  return {
    turn: nextTurn,
    maxTurns: state.maxTurns,
    planets,
    fleets: remainingFleets,
    nextFleetId: nextFleetIdRef.value,
    winner,
    ...(state.fleetIntercept ? { fleetIntercept: true } : {}),
    ...(state.space3d ? { space3d: true } : {}),
    ...(interceptEvents.length > 0 ? { interceptEvents } : {}),
  };
}

export interface MatchResult {
  winner: Exclude<MatchWinner, null>;
  turns: number;
  history: TurnSnapshot[];
  finalStats: TurnStats;
}

export function simulateMatch(
  initialPlanets: readonly Planet[],
  bot1: Bot,
  bot2: Bot,
  options?: { maxTurns?: number; recordHistory?: boolean }
): MatchResult {
  const maxTurns = options?.maxTurns ?? DEFAULT_MAX_TURNS;
  const recordHistory = options?.recordHistory ?? true;

  let state = createInitialState(initialPlanets, maxTurns);
  const history: TurnSnapshot[] = recordHistory ? [createSnapshot(state)] : [];

  while (state.winner === null) {
    const p1View = createBotView(state, 1);
    const p2View = createBotView(state, 2);

    const p1Orders = bot1.decideOrders(p1View);
    const p2Orders = bot2.decideOrders(p2View);

    state = stepTurn(state, p1Orders, p2Orders);
    if (recordHistory) {
      history.push(createSnapshot(state));
    }
  }

  const finalStats = computeStats(state.planets, state.fleets);
  return {
    winner: state.winner,
    turns: state.turn,
    history,
    finalStats,
  };
}
