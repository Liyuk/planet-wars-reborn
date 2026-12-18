import type { Bot } from '../types';
import { grokChampionBot } from './grokChampion';
import { hydrogenChampionBot } from './hydrogenChampion';
import { overlordBot } from './overlord';
import { prospectorBot } from './prospector';
import { rageBot } from './rage';
import { randomBot } from './random';
import { solChampionBot } from './solChampion';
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
];

export function getBotById(id: string): Bot {
  return ALL_BOTS.find((b) => b.info.id === id) ?? ALL_BOTS[0];
}

export {
  grokChampionBot,
  hydrogenChampionBot,
  overlordBot,
  prospectorBot,
  rageBot,
  randomBot,
  solChampionBot,
  strategistBot,
  tacticianBot,
};
