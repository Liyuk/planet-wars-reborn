import { useEffect, useMemo, useRef, useState } from 'react';
import { loadUserProfile } from '../core/auth';
import { createStrategyBot, normalizeStrategyConfig, validateCustomScript, type StrategyConfig } from '../core/customBot';
import { simulateMatch } from '../core/engine';
import { recordArenaRun, type ProgressionUpdateResult } from '../core/progression';
import type { Bot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { fetchScripts, type UploadedScript } from '../utils/workerApi';
import { ALL_BOTS, makeMap, type SpectateConfig } from './gameSetup';
import { createIsolatedBot } from './isolatedBot';

interface Tally { wins: number; draws: number; games: number }

export interface ArenaParticipantMeta {
  id: string;
  name: string;
  level?: number;
  isCustom?: boolean;
  isBuiltin?: boolean;
}

export interface CachedArenaResult {
  participants: ArenaParticipantMeta[];
  elo: number[];
  matrix: Tally[][];
  completedAt: number;
}

interface WorkshopDraft {
  mode: 'preset' | 'roll' | 'js';
  name: string;
  code: string;
  config: StrategyConfig;
}

interface ParticipantOption extends ArenaParticipantMeta {
  source: 'draft' | 'published' | 'builtin';
  bot?: Bot;
  script?: UploadedScript;
}

const WORKSHOP_DRAFT_KEY = 'planet_wars_workshop_draft_v1';
const ARENA_CACHE_KEY = 'planet_wars_arena_cache_v1';
const DRAFT_ID = '__workshop_draft__';
const seeds = [2010, 7331, 49157];

let memoryArenaCache: CachedArenaResult | undefined;

function loadWorkshopDraft(): WorkshopDraft | null {
  try {
    const raw = localStorage.getItem(WORKSHOP_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkshopDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    const mode = parsed.mode === 'preset' || parsed.mode === 'roll' || parsed.mode === 'js' ? parsed.mode : 'preset';
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'My Script';
    const code = typeof parsed.code === 'string' ? parsed.code : '';
    const config = parsed.config && typeof parsed.config === 'object' ? normalizeStrategyConfig(parsed.config) : normalizeStrategyConfig({});
    return { mode, name, code, config };
  } catch {
    return null;
  }
}

function loadArenaCache(): CachedArenaResult | undefined {
  if (memoryArenaCache) return memoryArenaCache;
  try {
    const raw = localStorage.getItem(ARENA_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<CachedArenaResult>;
    if (
      !parsed ||
      !Array.isArray(parsed.participants) ||
      !Array.isArray(parsed.elo) ||
      !Array.isArray(parsed.matrix) ||
      typeof parsed.completedAt !== 'number'
    ) {
      return undefined;
    }
    memoryArenaCache = parsed as CachedArenaResult;
    return memoryArenaCache;
  } catch {
    return undefined;
  }
}

function saveArenaCache(cache: CachedArenaResult) {
  memoryArenaCache = cache;
  try {
    localStorage.setItem(ARENA_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function clearArenaCache() {
  memoryArenaCache = undefined;
  try {
    localStorage.removeItem(ARENA_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getTierRepIds(): string[] {
  const ids: string[] = [];
  for (let lv = 1; lv <= 9; lv++) {
    const bot = ALL_BOTS.find(b => b.info.level === lv);
    if (bot) ids.push(bot.info.id);
  }
  return ids;
}

function getTop8Ids(): string[] {
  return ALL_BOTS.filter(b => b.info.level >= 7).slice(-8).map(b => b.info.id);
}

function getDefaultSelection(hasDraft: boolean): string[] {
  const ids = getTierRepIds();
  return hasDraft ? [DRAFT_ID, ...ids] : ids;
}

export function ArenaView({ onSpectate, onProgress }: { onSpectate: (config: SpectateConfig) => void; onProgress: (result: ProgressionUpdateResult) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<WorkshopDraft | null>(() => loadWorkshopDraft());
  const [publishedScripts, setPublishedScripts] = useState<UploadedScript[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => getDefaultSelection(loadWorkshopDraft() !== null));
  const [completed, setCompleted] = useState(0);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CachedArenaResult | undefined>(() => loadArenaCache());
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);

  useEffect(() => {
    setDraft(loadWorkshopDraft());
    let ignore = false;
    void fetchScripts().then(items => {
      if (ignore) return;
      const user = loadUserProfile();
      setPublishedScripts(user ? items.filter(s => s.userId === user.userId) : []);
    }).catch(() => {
      // Ignore network errors in offline mode
    });
    return () => {
      ignore = true;
      job.current?.abort();
    };
  }, []);

  const options = useMemo<ParticipantOption[]>(() => {
    const list: ParticipantOption[] = [];
    if (draft) {
      list.push({
        id: DRAFT_ID,
        name: `${draft.name} (${t('工坊草稿', 'Workshop Draft')})`,
        isCustom: true,
        source: 'draft',
      });
    }
    for (const s of publishedScripts) {
      list.push({
        id: `script:${s.id}`,
        name: s.name,
        isCustom: true,
        source: 'published',
        script: s,
      });
    }
    for (const b of ALL_BOTS) {
      list.push({
        id: b.info.id,
        name: b.info.name,
        level: b.info.level,
        isBuiltin: true,
        source: 'builtin',
        bot: b,
      });
    }
    return list;
  }, [draft, publishedScripts, t]);

  const selectedOptions = useMemo(
    () => options.filter(opt => selectedIds.includes(opt.id)),
    [options, selectedIds]
  );

  const n = selectedOptions.length;
  const total = n * Math.max(0, n - 1) * seeds.length;

  function toggleParticipant(id: string) {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  }

  function applyPreset(preset: 'placement' | 'top8' | 'all30') {
    if (preset === 'placement') {
      setSelectedIds(getDefaultSelection(draft !== null));
    } else if (preset === 'top8') {
      const top8 = getTop8Ids();
      setSelectedIds(draft ? [DRAFT_ID, ...top8] : top8);
    } else {
      setSelectedIds(ALL_BOTS.map(b => b.info.id));
    }
  }

  async function instantiateBot(opt: ParticipantOption): Promise<Bot> {
    if (opt.source === 'builtin' && opt.bot) return opt.bot;
    if (opt.source === 'draft' && draft) {
      if (draft.mode === 'js') {
        const validation = validateCustomScript(draft.code);
        if (!validation.ok) {
          throw new Error(t(`工坊 JS 脚本校验失败：${validation.error}`, `Workshop JS validation failed: ${validation.error}`));
        }
        return createIsolatedBot(opt.id, opt.name, draft.code);
      }
      return createStrategyBot(opt.id, opt.name, draft.config);
    }
    if (opt.source === 'published' && opt.script) {
      if (opt.script.mode === 'js') {
        return createIsolatedBot(opt.id, opt.name, opt.script.code ?? '');
      }
      return createStrategyBot(opt.id, opt.name, normalizeStrategyConfig(opt.script.strategyConfig ?? {}));
    }
    throw new Error(t(`无法加载参赛者：${opt.name}`, `Failed to load participant: ${opt.name}`));
  }

  async function run() {
    if (selectedOptions.length < 2) return;
    const controller = new AbortController();
    job.current = controller;
    setCompleted(0);
    setRunning(true);
    setError('');

    try {
      const bots = await Promise.all(selectedOptions.map(instantiateBot));
      if (controller.signal.aborted) return;

      const count = bots.length;
      const matrix = Array.from({ length: count }, () => Array.from({ length: count }, (): Tally => ({ wins: 0, draws: 0, games: 0 })));
      const elo = Array.from({ length: count }, () => 1200);
      let done = 0;

      for (const seed of seeds) {
        const map = makeMap('random', seed);
        for (let blue = 0; blue < count; blue++) {
          for (let red = 0; red < count; red++) {
            if (blue === red) continue;
            await new Promise<void>(resolve => window.setTimeout(resolve, 0));
            if (controller.signal.aborted) return;
            const { winner } = simulateMatch(map, bots[blue], bots[red], { maxTurns: 250, recordHistory: false });
            const b = matrix[blue][red];
            const r = matrix[red][blue];
            b.games++;
            r.games++;
            if (winner === 1) b.wins++;
            else if (winner === 2) r.wins++;
            else {
              b.draws++;
              r.draws++;
            }
            const expected = 1 / (1 + 10 ** ((elo[red] - elo[blue]) / 400));
            const adjustment = 24 * ((winner === 'draw' ? 0.5 : winner === 1 ? 1 : 0) - expected);
            elo[blue] += adjustment;
            elo[red] -= adjustment;
            setCompleted(++done);
          }
        }
      }

      const nextResult: CachedArenaResult = {
        participants: selectedOptions.map(({ id, name, level, isCustom, isBuiltin }) => ({ id, name, level, isCustom, isBuiltin })),
        elo,
        matrix,
        completedAt: Date.now(),
      };
      saveArenaCache(nextResult);
      setResult(nextResult);
      onProgress(recordArenaRun());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('模拟中断，未记录本次成绩。', 'Simulation aborted; results were not recorded.'));
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  const customPlacements = useMemo(() => {
    if (!result) return [];
    const ranked = result.participants
      .map((p, idx) => ({ p, idx, elo: result.elo[idx] }))
      .sort((a, b) => b.elo - a.elo);

    return ranked
      .filter(entry => entry.p.isCustom)
      .map(entry => {
        const rank = ranked.findIndex(r => r.idx === entry.idx) + 1;
        const row = result.matrix[entry.idx] ?? [];
        const totals = row.reduce(
          (acc, cell) => ({
            wins: acc.wins + cell.wins,
            draws: acc.draws + cell.draws,
            games: acc.games + cell.games,
          }),
          { wins: 0, draws: 0, games: 0 }
        );
        const winRate = totals.games > 0 ? Math.round((100 * (totals.wins + totals.draws * 0.5)) / totals.games) : 0;
        const outrankedLevels = ranked
          .filter(other => other.p.isBuiltin && other.p.level !== undefined && other.elo <= entry.elo)
          .map(other => other.p.level as number);
        const equivalentTier = outrankedLevels.length > 0 ? Math.max(...outrankedLevels) : 1;
        return {
          participant: entry.p,
          rank,
          totalParticipants: result.participants.length,
          elo: Math.round(entry.elo),
          winRate,
          totals,
          equivalentTier,
        };
      });
  }, [result]);

  return (
    <>
      <section className="panel readout">
        <p className="eyebrow">OFFLINE BENCHMARK</p>
        <h2>{t('本地跑分赛', 'Local Arena')}</h2>
        <p className="hint">
          {t(
            '每对参赛者在三个固定种子上交换蓝红阵营，胜率计入半场平局。初始 Elo 1200，K=24。',
            'Each pair plays both sides across 3 fixed seeds (draws count as 0.5). Initial Elo 1200, K=24.'
          )}
        </p>

        <div className="controls">
          <button type="button" disabled={running} onClick={() => applyPreset('placement')}>
            {t('🎯 我的脚本定级赛 (T1–T9)', '🎯 Placement Match (T1–T9)')}
          </button>
          <button type="button" disabled={running} onClick={() => applyPreset('top8')}>
            {t('⚡ 高阶 8 强', '⚡ Top 8 (T7–T9)')}
          </button>
          <button type="button" disabled={running} onClick={() => applyPreset('all30')}>
            {t('🌐 全 30 内置 Bot', '🌐 All 30 Built-in Bots')}
          </button>
        </div>

        <details className="arena-roster-picker">
          <summary>
            <span>{t(`参赛名单选择 · 已选 ${n} 名参赛者`, `Roster Picker · ${n} selected`)}</span>
            <span className="mono">{t('展开 / 收起', 'Toggle')}</span>
          </summary>
          <div className="arena-roster-body">
            {draft ? (
              <div className="arena-roster-group">
                <p className="eyebrow">{t('我的工坊草稿', 'My Workshop Draft')}</p>
                <div className="arena-roster-items">
                  <label className="arena-roster-item">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={selectedIds.includes(DRAFT_ID)}
                      onChange={() => toggleParticipant(DRAFT_ID)}
                    />
                    <span>{draft.name} ({draft.mode === 'js' ? 'JS' : t('可视化', 'Visual')})</span>
                  </label>
                </div>
              </div>
            ) : (
              <p className="hint">{t('暂未检测到工坊草稿；前往「脚本工坊」编写脚本后即可直接加入定级赛。', 'No Workshop draft found yet; create a script in Workshop to benchmark it here.')}</p>
            )}

            {publishedScripts.length > 0 && (
              <div className="arena-roster-group">
                <p className="eyebrow">{t('已发布脚本', 'Published Scripts')}</p>
                <div className="arena-roster-items">
                  {publishedScripts.map(s => {
                    const id = `script:${s.id}`;
                    return (
                      <label key={id} className="arena-roster-item">
                        <input
                          type="checkbox"
                          disabled={running}
                          checked={selectedIds.includes(id)}
                          onChange={() => toggleParticipant(id)}
                        />
                        <span>{s.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="arena-roster-group">
              <p className="eyebrow">{t('内置 AI (T1–T9)', 'Built-in Bots (T1–T9)')}</p>
              <div className="arena-roster-items">
                {ALL_BOTS.map(b => (
                  <label key={b.info.id} className="arena-roster-item">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={selectedIds.includes(b.info.id)}
                      onChange={() => toggleParticipant(b.info.id)}
                    />
                    <span><b className="mono">T{b.info.level}</b> {b.info.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </details>

        <div className="controls">
          <button className="primary" disabled={running || n < 2} onClick={() => void run()}>
            {t(`运行循环赛 (${n} 参战 · ${total} 局)`, `Run Round-Robin (${n} bots · ${total} games)`)}
          </button>
          {running && (
            <>
              <progress value={completed} max={total} />
              <span className="mono">{completed} / {total}</span>
              <button onClick={() => { job.current?.abort(); setRunning(false); }}>{t('取消', 'Cancel')}</button>
            </>
          )}
          {result && !running && (
            <>
              <button
                type="button"
                onClick={() => {
                  clearArenaCache();
                  setResult(undefined);
                }}
              >
                {t('清除缓存', 'Clear Cache')}
              </button>
              <span className="hint mono">
                {t('上次评测', 'Last run')}: {new Date(result.completedAt).toLocaleString()}
              </span>
            </>
          )}
        </div>
        {error && <p role="alert" className="red">{error}</p>}
      </section>

      {result && customPlacements.length > 0 && (
        <section className="panel readout arena-placement-card">
          <p className="eyebrow">CUSTOM SCRIPT PLACEMENT</p>
          <h3>{t('🎯 自定义脚本定级卡片', '🎯 Script Placement Summary')}</h3>
          <div className="arena-placement-list">
            {customPlacements.map(item => (
              <div key={item.participant.id} className="arena-placement-row">
                <div className="arena-placement-title">
                  <b>{item.participant.name}</b>
                  <span className="arena-tier-badge mono">
                    {t(`等效实力 ≈ T${item.equivalentTier}`, `Est. Tier ≈ T${item.equivalentTier}`)}
                  </span>
                </div>
                <div className="arena-placement-stats mono">
                  <span>{t('排名', 'Rank')}: <b>#{item.rank} / {item.totalParticipants}</b></span>
                  <span>Elo: <b className="blue">{item.elo}</b></span>
                  <span>{t('综合胜率', 'Win Rate')}: <b>{item.winRate}%</b></span>
                  <span>
                    {item.totals.wins}{t('胜', 'W')} {item.totals.draws}{t('平', 'D')} {item.totals.games - item.totals.wins - item.totals.draws}{t('负', 'L')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {result && (
        <div className="arena-grid">
          <section className="panel readout">
            <h3>{t('Elo 排名', 'Elo Rankings')}</h3>
            <table>
              <thead>
                <tr>
                  <th>{t('指挥官', 'Commander')}</th>
                  <th>Elo</th>
                </tr>
              </thead>
              <tbody>
                {result.participants
                  .map((p, i) => ({ p, elo: result.elo[i] ?? 1200 }))
                  .sort((a, b) => b.elo - a.elo)
                  .map(({ p, elo }) => (
                    <tr key={p.id}>
                      <td>
                        {p.isBuiltin && p.level ? <span className="mono hint">T{p.level} </span> : null}
                        {p.name}
                      </td>
                      <td className="mono">{Math.round(elo)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
          <section className="panel readout">
            <h3>{t('胜率矩阵', 'Win Rate Matrix')}</h3>
            <p className="hint">{t('行对列 · 点击内置 Bot 格子可观战首张星图', 'Row vs Col · Click a built-in Bot cell to spectate the first seed')}</p>
            <div className="table-scroll">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>{t('行 \\ 列', 'Row \\ Col')}</th>
                    {result.participants.map(p => <th key={p.id}>{p.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {result.participants.map((blue, i) => (
                    <tr key={blue.id}>
                      <th>{blue.name}</th>
                      {result.participants.map((red, j) => {
                        const cell = result.matrix[i]?.[j];
                        const games = cell?.games ?? 0;
                        const wins = cell?.wins ?? 0;
                        const draws = cell?.draws ?? 0;
                        const losses = games - wins - draws;
                        const pct = games ? Math.round((100 * (wins + draws * 0.5)) / games) : 0;
                        const tooltip = `${blue.name} vs ${red.name} · ${wins}${t('胜', 'W')} ${draws}${t('平', 'D')} ${losses}${t('负', 'L')}`;
                        const bothBuiltin = Boolean(blue.isBuiltin && red.isBuiltin);
                        return (
                          <td key={red.id}>
                            {games ? (
                              bothBuiltin ? (
                                <button
                                  title={tooltip}
                                  onClick={() => onSpectate({ blueId: blue.id, redId: red.id, preset: 'random', seed: seeds[0] })}
                                >
                                  {pct}%
                                </button>
                              ) : (
                                <span className="matrix-cell-static" title={tooltip}>
                                  {pct}%
                                </span>
                              )
                            ) : (
                              '—'
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
