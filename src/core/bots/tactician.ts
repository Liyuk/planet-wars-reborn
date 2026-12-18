import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView } from '../types';
import { OrderBuilder } from './utils';

export const tacticianBot: Bot = {
  info: {
    id: 'tactician',
    name: 'Lv.4 Tactician · 战术防反',
    level: 4,
    tagline: '精准预判未来战局，守得住也抓得住战机',
    description:
      'Uses future-timeline simulation to protect threatened planets, reinforce allies in time, and snipe weakened targets with exact ship counts.',
    color: '#22c55e',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0) return [];

    // Compute safe surplus for each owned planet using future.ts
    const surplusLimits = new Map<number, number>();
    for (const p of view.myPlanets) {
      surplusLimits.set(p.id, getSafeSurplus(p, view.fleets, 24));
    }
    const builder = new OrderBuilder(view, surplusLimits);

    // 1. Defend friendly planets projected to fall within 18 turns
    for (const p of view.myPlanets) {
      const timeline = simulatePlanetFuture(p, view.fleets, 18);
      const fallStep = timeline.find((s) => s.turnOffset > 0 && s.owner !== 1);
      if (!fallStep) continue;

      // Find a nearby planet that can arrive on or before fallStep.turnOffset
      const helpers = view.myPlanets
        .filter((h) => h.id !== p.id && builder.getAvailable(h.id) > 0)
        .map((h) => ({ planet: h, dist: view.distance(h.id, p.id) }))
        .filter((h) => h.dist <= fallStep.turnOffset)
        .sort((a, b) => a.dist - b.dist);

      let needed = fallStep.ships + 2;
      for (const h of helpers) {
        if (needed <= 0) break;
        const sent = builder.send(h.planet.id, p.id, needed);
        needed -= sent;
      }
    }

    // 2. Capture / snipe best targets using exact shipsNeededToCapture
    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    for (const src of view.myPlanets) {
      const avail = builder.getAvailable(src.id);
      if (avail <= 2) continue;

      let bestDstId = -1;
      let bestNeed = 0;
      let bestScore = 0;

      for (const dst of view.notMyPlanets) {
        const dist = view.distance(src.id, dst.id);
        if (dist >= remainingTurns) continue;

        const needed = shipsNeededToCapture(dst, view.fleets, dist);
        if (needed === null || needed > avail) continue;

        const timeline = simulatePlanetFuture(dst, view.fleets, dist);
        const targetOwnerAtArrival = timeline[dist]?.owner ?? dst.owner;
        const enemyBonus = targetOwnerAtArrival === 2 ? 1.55 : 1.0;
        const paybackTurns = Math.min(30, remainingTurns - dist);
        const netGain = dst.growthRate * paybackTurns * enemyBonus - needed;
        const score = netGain / (dist + 3);

        if (score > bestScore) {
          bestScore = score;
          bestDstId = dst.id;
          bestNeed = needed;
        }
      }

      if (bestDstId !== -1 && bestNeed > 0) {
        builder.send(src.id, bestDstId, bestNeed);
      }
    }

    return builder.build();
  },
};
