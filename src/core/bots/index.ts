import type { Bot } from '../types';
import { deepseekBlitzBot } from './deepseekBlitz';
import { deepseekBocsimackoBot } from './deepseekBocsimacko';
import { grokChampionBot } from './grokChampion';
import { hydrogenChampionBot } from './hydrogenChampion';
import { hydrogenMinimaxBot } from './hydrogenMinimax';
import { overlordBot } from './overlord';
import { prospectorBot } from './prospector';
import { rageBot } from './rage';
import { randomBot } from './random';
import { ROSTER_2010_BOTS } from './roster2010';
import { solChampionBot } from './solChampion';
import { solVoronoiBot } from './solVoronoi';
import { strategistBot } from './strategist';
import { tacticianBot } from './tactician';

const ELO_CALIBRATION: Record<string, { level: number; elo: number }> = {
  // Lv.1
  random: { level: 1, elo: 755 },
  'pacifist-turtle': { level: 1, elo: 777 },
  // Lv.2
  'bully-2010': { level: 2, elo: 822 },
  rage: { level: 2, elo: 834 },
  'dual-2010': { level: 2, elo: 838 },
  'expand-2010': { level: 2, elo: 839 },
  // Lv.3
  'greed-miner': { level: 3, elo: 900 },
  prospector: { level: 3, elo: 914 },
  // Lv.4
  'fortress-keeper': { level: 4, elo: 1004 },
  'wave-synchronizer': { level: 4, elo: 1093 },
  'flank-raider': { level: 4, elo: 1123 },
  // Lv.5
  'vulture-sniper': { level: 5, elo: 1132 },
  'shadow-poacher': { level: 5, elo: 1171 },
  'sol-voronoi': { level: 5, elo: 1198 },
  // Lv.6
  'swarm-rusher': { level: 6, elo: 1207 },
  'voronoi-warden': { level: 6, elo: 1233 },
  'tempo-crusher': { level: 6, elo: 1250 },
  'iron-counter': { level: 6, elo: 1280 },
  // Lv.7
  'endgame-reaper': { level: 7, elo: 1346 },
  strategist: { level: 7, elo: 1359 },
  'knapsack-econ': { level: 7, elo: 1370 },
  overlord: { level: 7, elo: 1406 },
  // Lv.8
  'deepseek-bocsimacko': { level: 8, elo: 1418 },
  tactician: { level: 8, elo: 1443 },
  'grok-champion': { level: 8, elo: 1468 },
  'hydrogen-champion': { level: 8, elo: 1491 },
  // Lv.9
  'hydrogen-minimax': { level: 9, elo: 1496 },
  'frontline-relay': { level: 9, elo: 1497 },
  'deepseek-blitz': { level: 9, elo: 1620 },
  'sol-champion': { level: 9, elo: 1717 },
};

const RAW_BOTS: Bot[] = [
  randomBot,
  rageBot,
  prospectorBot,
  tacticianBot,
  strategistBot,
  overlordBot,
  solChampionBot,
  hydrogenChampionBot,
  grokChampionBot,
  deepseekBlitzBot,
  deepseekBocsimackoBot,
  solVoronoiBot,
  hydrogenMinimaxBot,
  ...ROSTER_2010_BOTS,
];

function calibrateBot(bot: Bot): Bot {
  const cal = ELO_CALIBRATION[bot.info.id];
  if (!cal) return bot;
  return {
    ...bot,
    info: {
      ...bot.info,
      level: cal.level,
    },
  };
}

export const ALL_BOTS: Bot[] = RAW_BOTS.map(calibrateBot).sort((a, b) => {
  if (a.info.level !== b.info.level) return a.info.level - b.info.level;
  const eloA = ELO_CALIBRATION[a.info.id]?.elo ?? 0;
  const eloB = ELO_CALIBRATION[b.info.id]?.elo ?? 0;
  return eloA - eloB;
});

export function getBotById(id: string): Bot {
  return ALL_BOTS.find((b) => b.info.id === id) ?? ALL_BOTS[0];
}

export {
  deepseekBlitzBot,
  deepseekBocsimackoBot,
  grokChampionBot,
  hydrogenChampionBot,
  hydrogenMinimaxBot,
  overlordBot,
  prospectorBot,
  rageBot,
  randomBot,
  ROSTER_2010_BOTS,
  solChampionBot,
  solVoronoiBot,
  strategistBot,
  tacticianBot,
};
