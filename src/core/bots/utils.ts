import type { BotGameView, Order, Planet } from '../types';

export class OrderBuilder {
  private readonly available = new Map<number, number>();
  private readonly orders: Order[] = [];

  constructor(view: BotGameView, initialLimits?: Map<number, number>) {
    for (const p of view.myPlanets) {
      const cap = initialLimits ? Math.min(p.ships, initialLimits.get(p.id) ?? 0) : p.ships;
      this.available.set(p.id, Math.max(0, Math.floor(cap)));
    }
  }

  getAvailable(planetId: number): number {
    return this.available.get(planetId) ?? 0;
  }

  send(sourceId: number, destinationId: number, rawShips: number): number {
    if (sourceId === destinationId) return 0;
    const avail = this.getAvailable(sourceId);
    const ships = Math.min(avail, Math.floor(rawShips));
    if (!Number.isFinite(ships) || ships <= 0) return 0;
    this.available.set(sourceId, avail - ships);
    this.orders.push({ sourceId, destinationId, ships });
    return ships;
  }

  build(): Order[] {
    return this.orders;
  }
}

export function incomingFriendlyTo(planetId: number, view: BotGameView): number {
  let total = 0;
  for (const f of view.myFleets) {
    if (f.destinationId === planetId) total += f.ships;
  }
  return total;
}

export function incomingEnemyTo(planetId: number, view: BotGameView): number {
  let total = 0;
  for (const f of view.enemyFleets) {
    if (f.destinationId === planetId) total += f.ships;
  }
  return total;
}

export function nearestEnemyDistance(planet: Planet, view: BotGameView): number {
  let best = Infinity;
  for (const e of view.enemyPlanets) {
    const d = view.distance(planet.id, e.id);
    if (d < best) best = d;
  }
  return best;
}
