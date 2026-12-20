import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Order, Planet } from '../types';
import { nearestEnemyDistance, OrderBuilder } from './utils';

function decideOrders(view: BotGameView): Order[] {
  const turnsLeft = view.maxTurns - view.turn;
  if (turnsLeft <= 0 || view.myPlanets.length === 0) return [];

  const horizon = Math.min(18, turnsLeft);
  const limits = new Map<number, number>();

  for (const m of view.myPlanets) {
    const safe = getSafeSurplus(m, view.fleets, horizon);
    const eDist = nearestEnemyDistance(m, view);
    const reserve = eDist <= 7 ? Math.min(safe, Math.ceil(m.growthRate * 1.5)) : 0;
    limits.set(m.id, Math.max(0, safe - reserve));
  }

  const builder = new OrderBuilder(view, limits);

  // 0. Head-on lane interception when fleetIntercept rule is active
  if (view.rules?.fleetIntercept) {
    const interceptedFleetIds = new Set<number>();
    for (const m of view.myPlanets) {
      const threats = view.enemyFleets
        .filter((f) => f.destinationId === m.id && f.turnsRemaining >= 1 && !interceptedFleetIds.has(f.id))
        .sort((a, b) => a.turnsRemaining - b.turnsRemaining || b.ships - a.ships);
      for (const ef of threats) {
        const dist = view.distance(m.id, ef.sourceId);
        if (!Number.isFinite(dist) || dist <= 0) continue;
        const avail = builder.getAvailable(m.id);
        if (avail <= 0) break;
        const timeline = simulatePlanetFuture(m, view.fleets, Math.min(horizon, ef.turnsRemaining + 1));
        const threatened = timeline.some((s) => s.turnOffset > 0 && s.owner !== 1);
        const favorableTrade = avail >= ef.ships && ef.ships >= 5;
        if (threatened || favorableTrade) {
          const sent = builder.send(m.id, ef.sourceId, Math.min(avail, ef.ships));
          if (sent > 0) {
            interceptedFleetIds.add(ef.id);
          }
        }
      }
    }
  }

  // 1. Emergency defense for threatened friendly planets
  for (const m of view.myPlanets) {
    const timeline = simulatePlanetFuture(m, view.fleets, horizon);
    let lossTurn = -1;
    let deficit = 0;
    for (let t = 1; t < timeline.length; t++) {
      if (timeline[t].owner !== 1) {
        lossTurn = t;
        deficit = timeline[t].ships + 2;
        break;
      }
    }
    if (lossTurn > 0 && deficit > 0) {
      const helpers = view.myPlanets
        .filter((h) => h.id !== m.id && builder.getAvailable(h.id) > 0)
        .map((h) => ({ id: h.id, dist: view.distance(h.id, m.id) }))
        .filter((h) => h.dist <= lossTurn)
        .sort((a, b) => a.dist - b.dist);

      let need = deficit;
      for (const h of helpers) {
        if (need <= 0) break;
        need -= builder.send(h.id, m.id, need);
      }
    }
  }

  // 2. High-tempo blitz scoring: prioritize fast neutral expansion + exposed enemy planets
  interface BlitzTarget {
    planet: Planet;
    need: number;
    score: number;
    sources: Array<{ id: number; dist: number }>;
  }

  const targets: BlitzTarget[] = [];

  for (const t of view.notMyPlanets) {
    const sources = view.myPlanets
      .filter((m) => builder.getAvailable(m.id) > 0)
      .map((m) => ({ id: m.id, dist: view.distance(m.id, t.id) }))
      .filter((s) => s.dist <= Math.min(16, turnsLeft - 1))
      .sort((a, b) => a.dist - b.dist);

    if (sources.length === 0) continue;

    // Pick earliest feasible arrival window
    for (const s of sources) {
      const eta = s.dist;
      const need = shipsNeededToCapture(t, view.fleets, eta);
      if (need === null || need <= 0) continue;

      const usable = sources.filter((x) => x.dist <= eta);
      const totalAvail = usable.reduce((sum, x) => sum + builder.getAvailable(x.id), 0);
      if (totalAvail < need) continue;

      const rem = Math.min(36, turnsLeft - eta);
      if (rem <= 2) continue;

      const isEnemy = t.owner === 2;
      const eDist = nearestEnemyDistance(t, view);
      const speedBonus = 12 / (6 + eta);
      const rawValue = isEnemy
        ? (t.growthRate * 2.1 * rem + 18) * speedBonus
        : (t.growthRate * rem + 5) * speedBonus * (eDist > eta ? 1.25 : 0.85);

      const score = rawValue / (need + 4);
      targets.push({
        planet: t,
        need,
        score,
        sources: usable.sort((a, b) => b.dist - a.dist),
      });
      break;
    }
  }

  targets.sort((a, b) => b.score - a.score);

  for (const tgt of targets) {
    const avail = tgt.sources.reduce((sum, s) => sum + builder.getAvailable(s.id), 0);
    if (avail < tgt.need) continue;

    let rem = tgt.need;
    for (const s of tgt.sources) {
      if (rem <= 0) break;
      rem -= builder.send(s.id, tgt.planet.id, rem);
    }
  }

  // 3. Blitz forward push from safe rear planets
  if (view.enemyPlanets.length > 0 && turnsLeft > 5) {
    const front = [...view.myPlanets].sort(
      (a, b) => nearestEnemyDistance(a, view) - nearestEnemyDistance(b, view)
    )[0];

    for (const m of view.myPlanets) {
      if (m.id === front.id) continue;
      const avail = builder.getAvailable(m.id);
      if (avail < 10) continue;
      if (nearestEnemyDistance(m, view) <= 6) continue;
      builder.send(m.id, front.id, Math.floor(avail * 0.8));
    }
  }

  return builder.build();
}

export const deepseekBlitzBot: Bot = {
  info: {
    id: 'deepseek-blitz',
    name: 'DeepSeek V4 · 苍穹闪电',
    level: 8,
    tagline: '高节奏闪电扩张与协同压制',
    description:
      '强调前期高机动扩张与前线兵力快速投送，结合未来时间线精确计算最小进攻兵力，持续向敌方腹地施压。',
    color: '#ec4899',
  },
  decideOrders,
};
