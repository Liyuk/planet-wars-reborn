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

export const ALL_BOTS: Bot[] = [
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
].sort((a, b) => a.info.level - b.info.level);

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
