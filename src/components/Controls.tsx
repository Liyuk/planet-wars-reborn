import type { Bot } from '../core/types';
import { useI18n } from '../utils/i18n';
import type { CustomScriptOption } from './customScripts';
import { ALL_BOTS, newSeed, presets, type Preset } from './gameSetup';

export function BotSelect({
  label,
  value,
  onChange,
  bots = ALL_BOTS,
  customScripts,
  manualOptionLabel,
  includeBuiltins = true,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  bots?: Bot[];
  customScripts?: readonly CustomScriptOption[];
  manualOptionLabel?: string;
  includeBuiltins?: boolean;
}) {
  const { t } = useI18n();
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
        {manualOptionLabel !== undefined && <option value="manual">{manualOptionLabel}</option>}
        {customScripts && customScripts.length > 0 && (
          <optgroup label={t('🤖 我的/社区脚本', '🤖 Custom Scripts')}>
            {customScripts.map(s => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </optgroup>
        )}
        {includeBuiltins && (
          <optgroup label={t('内置 AI (T1–T9)', 'Built-in AI (T1–T9)')}>
            {bots.map(b => (
              <option key={b.info.id} value={b.info.id}>
                T{b.info.level} · {b.info.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

export function MapFields({ preset, seed, setPreset, setSeed, onRandom }: { preset: Preset; seed: number; setPreset: (v: Preset) => void; setSeed: (v: number) => void; onRandom?: (seed: number) => void }) {
  const { t } = useI18n();
  return <><label>{t('星图', 'Map')}<select aria-label={t('星图', 'Map')} value={preset} onChange={e => setPreset(e.target.value as Preset)}>
    {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
  </select></label><label>{t('种子', 'Seed')}<input type="number" value={seed} onChange={e => setSeed(Number.isFinite(e.target.valueAsNumber) ? Math.trunc(e.target.valueAsNumber) : 0)} /></label>
    <button type="button" onClick={() => { const next = newSeed(); setPreset('random'); setSeed(next); onRandom?.(next); }}>{t('⟳ 随机新图', '⟳ Random Map')}</button></>;
}

export const outcomeLabel = (winner: number | 'draw' | null, t: (zh: string, en: string) => string = (zh) => zh) =>
  winner === 'draw' ? t('平局', 'Draw') : winner === 1 ? t('蓝方获胜', 'Blue Wins') : winner === 2 ? t('红方获胜', 'Red Wins') : t('交战中', 'In Progress');
