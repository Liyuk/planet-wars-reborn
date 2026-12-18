import type { MapPresetId } from '../core/types';

export { ALL_BOTS, getBotById } from '../core/bots';
export { MAP_PRESETS as presets, getMapByPreset as makeMap } from '../core/mapGenerator';
export type Preset = MapPresetId;
export const newSeed = () => Math.floor(Math.random() * 1_000_000_000);

export interface SpectateConfig { blueId: string; redId: string; preset: Preset; seed: number }
