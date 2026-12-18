import type { Bot, BotGameView } from '../types';
import { OrderBuilder, incomingFriendlyTo } from './utils';

export const prospectorBot: Bot = {
  info: {
    id: 'prospector',
    name: 'Lv.3 Prospector · 精明扩张',
    level: 3,
    tagline: '精打细算抢占高性价比中立矿星',
    description:
      'Evaluates planet ROI (growth vs. capture cost and travel distance) and sends measured fleets while leaving a small garrison.',
    color: '#eab308',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    const builder = new OrderBuilder(view);

    // Reserve a modest garrison on each planet
    const reserveFor = (ships: number, growth: number) => Math.min(ships, Math.max(4, growth + 2));

    // Score all non-owned planets that don't already have enough friendly fleets en route
    for (const src of view.myPlanets) {
      const usable = builder.getAvailable(src.id) - reserveFor(src.ships, src.growthRate);
      if (usable <= 3) continue;

      let bestDst = null as (typeof view.notMyPlanets)[number] | null;
      let bestRoi = 0;
      let bestNeed = 0;

      for (const dst of view.notMyPlanets) {
        const dist = view.distance(src.id, dst.id);
        const alreadyComing = incomingFriendlyTo(dst.id, view);
        const projectedEnemy = dst.owner === 2 ? dst.ships + dst.growthRate * dist : dst.ships;
        const needed = projectedEnemy + 2 - alreadyComing;
        if (needed <= 0 || needed > usable) continue;

        const roi = ((dst.growthRate + 0.5) * 18) / ((needed + 4) * (dist + 2));
        if (roi > bestRoi) {
          bestRoi = roi;
          bestDst = dst;
          bestNeed = needed;
        }
      }

      if (bestDst) {
        builder.send(src.id, bestDst.id, bestNeed);
      }
    }

    return builder.build();
  },
};
