import type { Bot, BotGameView } from '../types';
import { OrderBuilder } from './utils';

export const rageBot: Bot = {
  info: {
    id: 'rage',
    name: 'Lv.2 Rage · 激进莽夫',
    level: 2,
    tagline: '眼里只有敌方星球的狂暴进攻狂',
    description:
      'Aggressively funnels fleets straight at the weakest or nearest enemy planets, ignoring defense and neutral expansion.',
    color: '#f97316',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    const builder = new OrderBuilder(view);

    const targets = view.enemyPlanets.length > 0 ? view.enemyPlanets : view.notMyPlanets;

    for (const src of view.myPlanets) {
      if (src.ships < 14) continue;
      // Pick closest + weakest target
      let bestTarget = targets[0];
      let bestScore = -Infinity;
      for (const dst of targets) {
        const dist = view.distance(src.id, dst.id);
        const score = (dst.owner === 2 ? 25 : 0) - dst.ships * 0.6 - dist * 2.5 + dst.growthRate * 2;
        if (score > bestScore) {
          bestScore = score;
          bestTarget = dst;
        }
      }
      if (bestTarget) {
        const sendShips = Math.floor(src.ships * 0.58);
        builder.send(src.id, bestTarget.id, sendShips);
      }
    }

    return builder.build();
  },
};
