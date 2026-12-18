import type { Bot, BotGameView } from '../types';
import { OrderBuilder } from './utils';

export const randomBot: Bot = {
  info: {
    id: 'random',
    name: 'Lv.1 Random · 萌新乱打',
    level: 1,
    tagline: '凭直觉随机出兵，毫无章法的星海新手',
    description:
      'Randomizes source planets and targets without evaluating distance, growth rate, or incoming threats. Great for learning the ropes.',
    color: '#94a3b8',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    const builder = new OrderBuilder(view);

    // Pick up to 2 planets with > 10 ships and send a random fraction to a random target
    const candidates = view.myPlanets.filter((p) => p.ships > 10);
    if (candidates.length === 0) return [];

    const count = Math.min(2, candidates.length);
    for (let i = 0; i < count; i++) {
      const src = candidates[Math.floor(Math.random() * candidates.length)];
      const dst = view.notMyPlanets[Math.floor(Math.random() * view.notMyPlanets.length)];
      const avail = builder.getAvailable(src.id);
      if (avail > 6) {
        const frac = 0.35 + Math.random() * 0.3;
        builder.send(src.id, dst.id, Math.floor(avail * frac));
      }
    }

    return builder.build();
  },
};
