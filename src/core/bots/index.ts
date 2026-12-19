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
  // T1
  random: { level: 1, elo: 656 },
  'pacifist-turtle': { level: 1, elo: 708 },
  // T2
  'expand-2010': { level: 2, elo: 754 },
  'bully-2010': { level: 2, elo: 771 },
  'dual-2010': { level: 2, elo: 781 },
  'greed-miner': { level: 2, elo: 830 },
  // T3
  rage: { level: 3, elo: 866 },
  'fortress-keeper': { level: 3, elo: 929 },
  prospector: { level: 3, elo: 945 },
  // T4
  'shadow-poacher': { level: 4, elo: 1023 },
  'flank-raider': { level: 4, elo: 1073 },
  'swarm-rusher': { level: 4, elo: 1126 },
  // T5
  'vulture-sniper': { level: 5, elo: 1149 },
  'iron-counter': { level: 5, elo: 1182 },
  'wave-synchronizer': { level: 5, elo: 1205 },
  // T6
  'voronoi-warden': { level: 6, elo: 1227 },
  'tempo-crusher': { level: 6, elo: 1273 },
  'endgame-reaper': { level: 6, elo: 1314 },
  // T7
  'knapsack-econ': { level: 7, elo: 1340 },
  'sol-voronoi': { level: 7, elo: 1356 },
  strategist: { level: 7, elo: 1365 },
  tactician: { level: 7, elo: 1428 },
  // T8
  'deepseek-bocsimacko': { level: 8, elo: 1452 },
  'hydrogen-minimax': { level: 8, elo: 1484 },
  'frontline-relay': { level: 8, elo: 1553 },
  overlord: { level: 8, elo: 1590 },
  // T9
  'deepseek-blitz': { level: 9, elo: 1611 },
  'grok-champion': { level: 9, elo: 1612 },
  'hydrogen-champion': { level: 9, elo: 1634 },
  'sol-champion': { level: 9, elo: 1764 },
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
