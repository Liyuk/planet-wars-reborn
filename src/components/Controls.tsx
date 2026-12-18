import type { Bot } from '../core/types';
import { ALL_BOTS, newSeed, presets, type Preset } from './gameSetup';

export function BotSelect({ label, value, onChange, bots = ALL_BOTS }: { label: string; value: string; onChange: (id: string) => void; bots?: Bot[] }) {
  return <label>{label}<select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
    {bots.map(b => <option key={b.info.id} value={b.info.id}>{b.info.name} · Lv.{b.info.level}</option>)}
  </select></label>;
}

export function MapFields({ preset, seed, setPreset, setSeed, onRandom }: { preset: Preset; seed: number; setPreset: (v: Preset) => void; setSeed: (v: number) => void; onRandom?: (seed: number) => void }) {
  return <><label>星图<select aria-label="星图" value={preset} onChange={e => setPreset(e.target.value as Preset)}>
    {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
  </select></label><label>种子<input type="number" value={seed} onChange={e => setSeed(Number.isFinite(e.target.valueAsNumber) ? Math.trunc(e.target.valueAsNumber) : 0)} /></label>
    <button type="button" onClick={() => { const next = newSeed(); setPreset('random'); setSeed(next); onRandom?.(next); }}>⟳ 随机新图</button></>;
}

export const outcomeLabel = (winner: number | 'draw' | null) => winner === 'draw' ? '平局' : winner === 1 ? '蓝方获胜' : winner === 2 ? '红方获胜' : '交战中';
