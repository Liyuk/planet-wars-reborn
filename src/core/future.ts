import type { Fleet, Owner, Planet } from './types';

export interface FutureStep {
  turnOffset: number;
  owner: Owner;
  ships: number;
}

/**
 * Simulates a single planet's owner and ship count over the next `horizon` turns,
 * taking into account all currently in-flight fleets headed to this planet.
 * Note: Planet growth happens BEFORE arrival on each turn, matching engine.ts.
 */
export function simulatePlanetFuture(
  planet: Planet,
  allFleets: readonly Fleet[],
  horizon: number
): FutureStep[] {
  const safeHorizon = Number.isFinite(horizon)
    ? Math.max(0, Math.min(200, Math.floor(horizon)))
    : 0;
  const incoming = new Map<number, { p1: number; p2: number }>();
  for (const f of allFleets) {
    if (f.destinationId !== planet.id || f.turnsRemaining <= 0 || f.turnsRemaining > safeHorizon) {
      continue;
    }
    const entry = incoming.get(f.turnsRemaining) ?? { p1: 0, p2: 0 };
    if (f.owner === 1) entry.p1 += f.ships;
    else entry.p2 += f.ships;
    incoming.set(f.turnsRemaining, entry);
  }

  let owner: Owner = planet.owner;
  let ships = planet.ships;
  const timeline: FutureStep[] = [{ turnOffset: 0, owner, ships }];

  for (let t = 1; t <= safeHorizon; t++) {
    if (owner !== 0) {
      ships += planet.growthRate;
    }

    const arrivals = incoming.get(t);
    if (arrivals) {
      const forces: Record<Owner, number> = { 0: 0, 1: 0, 2: 0 };
      forces[owner] += ships;
      forces[1] += arrivals.p1;
      forces[2] += arrivals.p2;

      const entries: Array<{ owner: Owner; ships: number }> = [
        { owner: 0 as Owner, ships: forces[0] },
        { owner: 1 as Owner, ships: forces[1] },
        { owner: 2 as Owner, ships: forces[2] },
      ]
        .filter((e) => e.ships > 0)
        .sort((a, b) => b.ships - a.ships);

      if (entries.length === 0) {
        ships = 0;
      } else if (entries.length === 1) {
        owner = entries[0].owner;
        ships = entries[0].ships;
      } else if (entries[0].ships === entries[1].ships) {
        ships = 0;
      } else {
        owner = entries[0].owner;
        ships = entries[0].ships - entries[1].ships;
      }
    }

    timeline.push({ turnOffset: t, owner, ships });
  }

  return timeline;
}

/**
 * Computes the maximum number of ships Player 1 can safely send from `planet` right now
 * without losing ownership to currently in-flight enemy fleets.
 */
export function getSafeSurplus(planet: Planet, allFleets: readonly Fleet[], horizon = 20): number {
  if (planet.owner !== 1 || planet.ships <= 0) return 0;

  let maxIncomingTurn = 0;
  let hasEnemyFleet = false;
  for (const f of allFleets) {
    if (f.destinationId === planet.id && f.owner === 2 && f.turnsRemaining <= horizon) {
      hasEnemyFleet = true;
      if (f.turnsRemaining > maxIncomingTurn) maxIncomingTurn = f.turnsRemaining;
    }
  }

  if (!hasEnemyFleet) {
    return planet.ships;
  }

  // Binary search the maximum ships we can leave behind? Actually binary search max sendable!
  let lo = 0;
  let hi = planet.ships;
  let best = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const simPlanet: Planet = { ...planet, ships: planet.ships - mid };
    const timeline = simulatePlanetFuture(simPlanet, allFleets, maxIncomingTurn);
    const staysMine = timeline.every((step) => step.owner === 1);
    if (staysMine) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}

/**
 * Computes the minimum ships Player 1 must land on `planet` at `arrivalTurn`
 * so that Player 1 owns `planet` at the end of `arrivalTurn`.
 * Returns `null` if Player 1 already owns it on `arrivalTurn` without sending anything.
 */
export function shipsNeededToCapture(
  planet: Planet,
  allFleets: readonly Fleet[],
  arrivalTurn: number
): number | null {
  if (!Number.isFinite(arrivalTurn) || arrivalTurn <= 0) return null;
  const safeTurn = Math.min(200, Math.floor(arrivalTurn));
  const timeline = simulatePlanetFuture(planet, allFleets, safeTurn);
  const atArrival = timeline[safeTurn];
  if (!atArrival) return null;

  if (atArrival.owner === 1) {
    return null; // Already ours at that turn!
  }

  // Need strictly more than atArrival.ships to take ownership
  return atArrival.ships + 1;
}
