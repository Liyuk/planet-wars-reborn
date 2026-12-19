import { useCallback, useEffect, useRef, useState } from 'react';
import { createInitialState, createSnapshot } from '../core/engine';
import {
  computeFogIntel,
  createTopologyBotView,
  createTopologyForMode,
  getSpireRouteInfo,
  stepTurnWithTopology,
  type HazardMode,
  type SpireTopology,
} from '../core/roguelike';
import {
  createCompactReplay,
  estimateReplayBytes,
  exportReplayJson,
  saveLocalReplay,
  type CompactReplay,
} from '../core/replay';
import type { Bot, GameState, Order, TurnSnapshot } from '../core/types';
import * as progression from '../core/progression';
import { recordPvEMatch, recordReplaySaved, type ProgressionUpdateResult } from '../core/progression';
import { loadUserProfile } from '../core/auth';
import { useI18n } from '../utils/i18n';
import { submitPvEScore } from '../utils/workerApi';
import { soundEngine } from '../utils/sound';
import { ALL_BOTS, getBotById, makeMap, type Preset } from './gameSetup';
import { BotSelect, MapFields } from './Controls';
import { loadCustomScriptOptions, resolveBotOrScript, type CustomScriptOption } from './customScripts';
import { Replay, type Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';

interface MatchConfig { bot: Bot; preset: Preset; seed: number; topology?: SpireTopology }
interface PlayProps {
  cosmetics: Cosmetics;
  opponent?: Bot;
  initialPilotBot?: Bot;
  initialHazardMode?: HazardMode;
  initialSeed?: number;
  initialPreset?: Preset;
  initialAuto?: boolean;
  blueLabel?: string;
  onProgress?: (result: ProgressionUpdateResult) => void;
  onFinish?: (winner: Exclude<GameState['winner'], null>) => void;
}
interface Log { id: number; text: string }
const ratios = [0.25, 0.5, 0.75, 1];
const init = ({ preset, seed }: MatchConfig) => createInitialState(makeMap(preset, seed));
const computePvE = (botLevel: number, turns: number, planetRatio = 0.5): number => {
  const fn = (progression as { computePvECombatPower?: (botLevel: number, turns: number, planetRatio?: number) => number }).computePvECombatPower;
  if (typeof fn === 'function') return fn(botLevel, turns, planetRatio);
  return Math.round(botLevel * 1000 + Math.max(0, 200 - turns) * 10 + planetRatio * 500);
};
const toTuples = (list: readonly Order[]): [number, number, number][] =>
  list
    .map((o) => [o.sourceId, o.destinationId, Math.floor(o.ships)] as [number, number, number])
    .filter(([src, dst, ships]) => src !== dst && Number.isFinite(ships) && ships > 0);
function downloadReplayJson(replayData: CompactReplay) {
  const blob = new Blob([exportReplayJson(replayData)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pw-replay-${replayData.preset}-${replayData.seed}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function PlayView({
  cosmetics,
  opponent,
  initialPilotBot,
  initialHazardMode,
  initialSeed,
  initialPreset,
  initialAuto,
  blueLabel,
  onProgress,
  onFinish,
}: PlayProps) {
  const { t } = useI18n();
  const [customScripts, setCustomScripts] = useState<CustomScriptOption[]>([]);
  const [pilotId, setPilotId] = useState(initialPilotBot ? '__arena_pilot__' : 'manual');
  const [botId, setBotId] = useState(ALL_BOTS[0].info.id);
  const [preset, setPreset] = useState<Preset>(initialPreset ?? 'random');
  const [seed, setSeed] = useState(initialSeed ?? 2010);
  const [hazardMode, setHazardMode] = useState<HazardMode>(initialHazardMode ?? 'none');
  const [config, setConfig] = useState<MatchConfig>(() => {
    const p = initialPreset ?? 'random';
    const s = initialSeed ?? 2010;
    const h = initialHazardMode ?? 'none';
    const planets = makeMap(p, s);
    return {
      bot: opponent ?? ALL_BOTS[0],
      preset: p,
      seed: s,
      topology: createTopologyForMode(planets, h, s),
    };
  });
  const [initial] = useState(() => init(config));
  const [snapshot, setSnapshot] = useState(() => createSnapshot(initial));
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(Boolean(initialAuto));
  const [speed, setSpeed] = useState(1.2);
  const [log, setLog] = useState<Log[]>([]);
  const [reward, setReward] = useState<ProgressionUpdateResult>();
  const [earnedPower, setEarnedPower] = useState<number | null>(null);
  const [replay, setReplay] = useState(false);
  const [showResult, setShowResult] = useState(true);
  const [savedMsg, setSavedMsg] = useState(false);
  const [round, setRound] = useState(0);
  const state = useRef(initial), queued = useRef<Order[]>([]), history = useRef<TurnSnapshot[]>([snapshot]);
  const prevSnapshotRef = useRef<TurnSnapshot | null>(null);
  const pilotBotRef = useRef<Bot | null>(initialPilotBot ?? null);
  const ordersLog = useRef<CompactReplay['orders']>([]);
  const logId = useRef(0), fleetMax = useRef(0), behind = useRef(false);
  const append = useCallback((message: string) => { const id = logId.current++; setLog(lines => [{ id, text: message }, ...lines].slice(0, 18)); }, []);
  useEffect(() => {
    let ignore = false;
    void loadCustomScriptOptions().then(opts => {
      if (!ignore) setCustomScripts(opts);
    });
    return () => { ignore = true; };
  }, []);
  useEffect(() => {
    if (pilotId === 'manual') {
      pilotBotRef.current = null;
      return;
    }
    if (pilotId === '__arena_pilot__') {
      pilotBotRef.current = initialPilotBot ?? null;
      return;
    }
    let cancelled = false;
    pilotBotRef.current = null;
    void resolveBotOrScript(pilotId, customScripts)
      .then(bot => {
        if (!cancelled) pilotBotRef.current = bot;
      })
      .catch(err => {
        if (!cancelled) {
          pilotBotRef.current = null;
          setAuto(false);
          append(err instanceof Error ? err.message : t('蓝方脚本编译失败。', 'Blue pilot script compilation failed.'));
        }
      });
    return () => { cancelled = true; };
  }, [append, customScripts, initialPilotBot, pilotId, t]);
  function makeConfig(bot: Bot, nextPreset: Preset, nextSeed: number, mode: HazardMode): MatchConfig {
    const planets = makeMap(nextPreset, nextSeed);
    return {
      bot,
      preset: nextPreset,
      seed: nextSeed,
      topology: createTopologyForMode(planets, mode, nextSeed),
    };
  }
  function begin(next: MatchConfig) {
    state.current = init(next); const frame = createSnapshot(state.current); history.current = [frame];
    prevSnapshotRef.current = null;
    queued.current = []; ordersLog.current = []; fleetMax.current = 0; behind.current = false;
    setOrders([]); setSelected(new Set()); setAuto(false); setReward(undefined); setEarnedPower(null); setReplay(false); setShowResult(true); setSavedMsg(false);
    setConfig(next); setSnapshot(frame); setLog([]); setRound(x => x + 1);
  }
  const step = useCallback(() => {
    const previous = state.current;
    if (previous.winner !== null) return;
    let next: GameState;
    let p1Orders: Order[] = queued.current;
    let p2Orders: Order[];
    try {
      if (pilotId !== 'manual') {
        if (!pilotBotRef.current) {
          setAuto(false);
          append(t('蓝方脚本正在加载或编译失败。', 'Blue pilot script is loading or failed to compile.'));
          return;
        }
        const manualOrders = queued.current;
        const aiOrders = pilotBotRef.current.decideOrders(createTopologyBotView(previous, 1, config.topology));
        const manualSources = new Set(manualOrders.map(o => o.sourceId));
        p1Orders = [...manualOrders, ...aiOrders.filter(o => !manualSources.has(o.sourceId))];
      }
      p2Orders = config.bot.decideOrders(createTopologyBotView(previous, 2, config.topology));
      next = stepTurnWithTopology(previous, p1Orders, p2Orders, config.topology);
    }
    catch (err) {
      setAuto(false);
      append(err instanceof Error ? err.message : t('脚本运行失败。', 'Script execution failed.'));
      return;
    }
    const p1Tuples = toTuples(p1Orders);
    const p2Tuples = toTuples(p2Orders);
    if (p1Tuples.length || p2Tuples.length) {
      ordersLog.current.push({ t: previous.turn, p1: p1Tuples, p2: p2Tuples });
    }
    prevSnapshotRef.current = history.current[history.current.length - 1] ?? null;
    setSavedMsg(false);
    for (const order of p1Orders) fleetMax.current = Math.max(fleetMax.current, order.ships);
    if (p1Orders.length) append(t(`T${next.turn} · 蓝方发出 ${p1Orders.length} 条舰队指令`, `T${next.turn} · Blue issued ${p1Orders.length} fleet order(s)`));
    for (const p of next.planets) if (p.owner !== previous.planets[p.id].owner) append(t(`T${next.turn} · ${p.owner === 1 ? '蓝方' : '红方'}夺取星球 #${p.id}`, `T${next.turn} · ${p.owner === 1 ? 'Blue' : 'Red'} captured Planet #${p.id}`));
    state.current = next; queued.current = []; setOrders([]);
    const frame = createSnapshot(next);
    history.current.push(frame); setSnapshot(frame);
    setSelected(ids => new Set([...ids].filter(id => next.planets[id]?.owner === 1)));
    if (frame.stats.p1Ships < frame.stats.p2Ships * 0.65) behind.current = true;
    if (next.winner !== null) {
      setAuto(false);
      if (next.winner === 1) soundEngine.playVictory();
      else if (next.winner === 2) soundEngine.playDefeat();
      onFinish?.(next.winner);
      if (!opponent) {
        const planetRatio = frame.planets.length > 0 ? frame.stats.p1Planets / frame.planets.length : 0;
        const result = recordPvEMatch({ won: next.winner === 1, draw: next.winner === 'draw', turns: next.turn,
          botId: config.bot.info.id, botLevel: config.bot.info.level, mapId: config.preset, maxSingleFleet: fleetMax.current,
          wasBehind: behind.current, finalPlanetShare: planetRatio });
        setReward(result); onProgress?.(result);
        if (next.winner === 1) {
          const user = loadUserProfile();
          const score = computePvE(config.bot.info.level, next.turn, planetRatio);
          setEarnedPower(score);
          const entry = { nickname: user?.nickname ?? t('星际指挥官', 'Star Commander'), botId: config.bot.info.id, turns: next.turn, score };
          saveHallEntry(entry);
          if (user) void submitPvEScore({ ...entry, userId: user.userId, token: user.token });
        }
      }
    }
  }, [append, config, onFinish, onProgress, opponent, pilotId, t]);
  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(step, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [auto, speed, step]);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.repeat || ev.altKey || ev.metaKey || ev.ctrlKey || replay || document.querySelector('dialog[open]')) return;
      if (ev.target instanceof HTMLElement && (ev.target.closest('input,textarea,select,[contenteditable]') || (ev.code === 'Space' && ev.target.closest('button,a')))) return;
      if (ev.key === 'Escape') { setSelected(new Set()); queued.current = []; setOrders([]); }
      else if (/^[1-4]$/.test(ev.key)) setRatio(ratios[Number(ev.key) - 1]);
      else if (ev.code === 'Space') { ev.preventDefault(); step(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [replay, step]);
  const select = (ids: number[], additive: boolean) => setSelected(current => {
    const next = new Set(additive ? current : []);
    for (const id of ids) if (additive && ids.length === 1 && next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  function send(sources: readonly number[], destinationId: number, sendRatio: number) {
    if (state.current.winner !== null) return;
    const next = [...queued.current];
    for (const sourceId of new Set(sources)) {
      const p = state.current.planets[sourceId];
      if (sourceId === destinationId || p?.owner !== 1) continue;
      if (config.topology) {
        const route = getSpireRouteInfo({ game: state.current, topology: config.topology }, sourceId, destinationId);
        if (route.blocked) {
          append(t(`航线受阻：#${sourceId} → #${destinationId} 无法穿越黑洞禁飞区`, `Route blocked: #${sourceId} → #${destinationId} cannot cross black hole`));
          continue;
        }
      }
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queued.current = next; setOrders(next);
  }
  const winner = snapshot.winner;
  const resultName = (w: GameState['winner']) =>
    w === 1 ? t('胜利 / VICTORY', 'VICTORY') : w === 2 ? t('战败 / DEFEAT', 'DEFEAT') : t('平局 / DRAW', 'DRAW');
  const currentReplay = snapshot.turn > 0 ? createCompactReplay({
    preset: config.preset,
    seed: config.seed,
    maxTurns: initial.maxTurns,
    p1Name: t('玩家', 'Player'),
    p2Name: config.bot.info.name,
    winner: winner ?? 'draw',
    totalTurns: snapshot.turn,
    orders: ordersLog.current,
  }) : null;
  const replayKb = currentReplay ? (estimateReplayBytes(currentReplay) / 1024).toFixed(1) : '0.0';
  const handleSaveReplay = () => {
    if (!currentReplay) return;
    saveLocalReplay(currentReplay);
    setSavedMsg(true);
    onProgress?.(recordReplaySaved());
  };
  return <>
    {!opponent && <section className="panel setup controls">
      <BotSelect
        label={t('蓝方操盘', 'Blue Pilot')}
        value={pilotId}
        onChange={setPilotId}
        customScripts={customScripts}
        manualOptionLabel={t('🖐️ 手动操作', '🖐️ Manual Play')}
        includeBuiltins={false}
      />
      <BotSelect label={t('红方对手', 'Red Opponent')} value={botId} onChange={setBotId} />
      <MapFields preset={preset} seed={seed} setPreset={setPreset} setSeed={setSeed}
        onRandom={s => begin(makeConfig(getBotById(botId), 'random', s, hazardMode))} />
      <label>{t('星域地形', 'Sector Terrain')}
        <select value={hazardMode} onChange={e => setHazardMode(e.target.value as HazardMode)}>
          <option value="none">{t('经典 2010', 'Classic 2010')}</option>
          <option value="asteroid">{t('☄️ 陨石带 + ⚡ 航道', '☄️ Asteroid + ⚡ Lanes')}</option>
          <option value="blackhole">{t('🕳️ 黑洞禁飞 + ⚡ 航道', '🕳️ Black Hole + ⚡ Lanes')}</option>
          <option value="fog">{t('🌫️ 战争迷雾 + ⚡ 航道', '🌫️ Fog of War + ⚡ Lanes')}</option>
        </select>
      </label>
      <button className="primary" onClick={() => begin(makeConfig(getBotById(botId), preset, seed, hazardMode))}>{t('部署新对局', 'Deploy Match')}</button></section>}
    {replay && winner !== null ? <><button onClick={() => setReplay(false)}>{t('‹ 返回战果', '‹ Back to Report')}</button>
      <Replay match={{ winner, turns: snapshot.turn, history: history.current, finalStats: snapshot.stats }} blue={blueLabel ?? t('玩家', 'Player')} red={config.bot.info.name} preset={config.preset} cosmetics={cosmetics} topology={config.topology} replaySeed={config.seed} hazardMode={hazardMode} turnOrders={ordersLog.current} /></> :
    <div className="game-layout"><section className="panel battle-panel">
      <div className="battle-title"><span className="blue">{blueLabel ?? t('玩家指挥部', 'Player Command')}</span><b className="mono">T{snapshot.turn} / {initial.maxTurns} · #{config.seed}</b><span className="red">{config.bot.info.name}</span></div>
      {opponent && initialPilotBot && (
        <div className="controls" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <span className="hint">
            {pilotId === '__arena_pilot__'
              ? t('🤖 脚本实时托管中：点击/拖拽星球即可随时人工干预，本回合优先执行你的指令。', '🤖 Script live pilot active: click/drag planets anytime to override this turn.')
              : t('🖐️ 当前为纯手动接管模式。', '🖐️ Pure manual control active.')}
          </span>
          <button
            type="button"
            aria-pressed={pilotId === '__arena_pilot__'}
            onClick={() => setPilotId(p => (p === '__arena_pilot__' ? 'manual' : '__arena_pilot__'))}
          >
            {pilotId === '__arena_pilot__'
              ? t('🖐️ 切换纯手动接管', '🖐️ Switch to Manual')
              : t('🤖 恢复脚本托管', '🤖 Resume Script Pilot')}
          </button>
        </div>
      )}
      {config.topology?.fogOfWar && (() => {
        const intel = computeFogIntel(
          snapshot,
          prevSnapshotRef.current,
          1,
          config.topology.fogOfWar.sensorRadius,
          config.topology.fogOfWar.jammingClouds
        );
        return (
          <div className="wonder-banner" aria-label={t('迷雾情报辅助', 'Fog of War Intel')}>
            <span className="eyebrow">FOG INTEL</span>
            <span className="wonder-pill">🛰️ {t(`雷达覆盖敌星 ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`, `Radar ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`)}</span>
            <span className="wonder-pill">👁️ {t(`可见敌舰 ${intel.visibleEnemyFleetsCount} 支 (${intel.visibleEnemyFleetShips} 舰)`, `Visible ${intel.visibleEnemyFleetsCount} (${intel.visibleEnemyFleetShips})`)}</span>
            <span className="wonder-pill">📈 {t(`敌方产能 +${intel.enemyGrowth}/T`, `Enemy Growth +${intel.enemyGrowth}/T`)}</span>
            {intel.suspectedHiddenLaunches.map((h) => (
              <span key={h.planetId} className="wonder-pill hazard-asteroid">
                ⚠️ {t(`疑似迷雾出兵 #${h.planetId} (-${h.shipDrop})`, `Hidden Launch #${h.planetId} (-${h.shipDrop})`)}
              </span>
            ))}
          </div>
        );
      })()}
      <div className="battle-stage"><SpaceCanvas key={round} {...cosmetics} snapshot={snapshot} preset={config.preset} topology={config.topology} turnMs={auto ? 1000 / speed : 300}
        selected={selected} orders={orders} sendRatio={ratio} onSelect={winner === null ? select : undefined} onSend={send} />
      {winner !== null && showResult && <div className="result-overlay"><div className="panel"><p className="eyebrow">MISSION REPORT / T{snapshot.turn}</p><h2>{resultName(winner)}</h2>
        {reward && <><p className="blue">+{reward.xpGained} XP</p>{earnedPower !== null && <p className="mono">{t('获得 PVE 战力值：', 'Earned PvE Power: ')}<b className="blue">+{earnedPower}</b></p>}{reward.newlyUnlocked.map(a => <p key={a.id}>{a.icon} {a.name}</p>)}</>}
        <div className="controls"><button className="primary" onClick={() => setReplay(true)}>{t('查看回放', 'Watch Replay')}</button>{!opponent && <button onClick={() => begin(config)}>{t('再战', 'Rematch')}</button>}<button onClick={() => setShowResult(false)}>{t('关闭', 'Close')}</button></div>
        {currentReplay && <div className="controls" style={{ marginTop: '.5rem' }}>
          <button onClick={handleSaveReplay}>{savedMsg ? t('✓ 已保存录像', '✓ Saved Replay') : t(`💾 保存录像 (${replayKb} KB)`, `💾 Save Replay (${replayKb} KB)`)}</button>
          <button onClick={() => downloadReplayJson(currentReplay)}>{t('📤 导出 .json', '📤 Export .json')}</button>
        </div>}
      </div></div>}</div>
      <div className="transport controls battle-controls"><span className="ratio-label">{t('出兵比例', 'Send')}</span><div className="segmented" aria-label={t('出兵比例', 'Send Ratio')}>{ratios.map((r, i) => <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)}>{r * 100}% <kbd>{i + 1}</kbd></button>)}</div>
        <button className="primary" disabled={winner !== null} onClick={step}>{t('下一回合', 'Next Turn')} <kbd>Space</kbd></button>
        <button aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto(a => !a)}>{auto ? t('Ⅱ 停止实时', 'Ⅱ Pause') : t('▶ 实时推进', '▶ Auto Play')}</button>
        <label>{t('回合/秒', 'Turns/s')}<select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[0.8, 1.2, 2].map(v => <option key={v} value={v}>{v.toFixed(1)}</option>)}</select></label></div>
    </section><aside className="panel readout"><p className="eyebrow">TACTICAL FEED / {t('战况', 'STATUS')}</p>
      <div className="battle-metrics"><b className="blue">{snapshot.stats.p1Ships} {t('舰', 'Ships')} · +{snapshot.stats.p1Growth}</b><b className="red">{snapshot.stats.p2Ships} {t('舰', 'Ships')} · +{snapshot.stats.p2Growth}</b></div>
      <WinRateBar
        p1Label={t('玩家', 'Player')}
        p2Label={config.bot.info.name}
        p1Ships={snapshot.stats.p1Ships}
        p2Ships={snapshot.stats.p2Ships}
        p1Growth={snapshot.stats.p1Growth}
        p2Growth={snapshot.stats.p2Growth}
        turn={snapshot.turn}
        maxTurns={initial.maxTurns}
        winner={winner}
      />
      <p className="hint">{t('点击或 Shift 多选，空白处拖框；点击敌星、右击任意目标或拖线下令。Esc 清除选择和指令。', 'Click or Shift-click to select, drag empty space to box-select. Click target, right-click, or drag to send fleets. Esc clears.')}</p>
      <p className="mono">{t(`已选 ${selected.size} · 已排队 ${orders.length}`, `Selected ${selected.size} · Queued ${orders.length}`)}</p>
      {currentReplay && <div className="controls">
        <button onClick={handleSaveReplay}>{savedMsg ? t('✓ 已保存', '✓ Saved') : t(`💾 保存录像 (${replayKb} KB)`, `💾 Save (${replayKb} KB)`)}</button>
        <button onClick={() => downloadReplayJson(currentReplay)}>{t('📤 导出 .json', '📤 Export .json')}</button>
      </div>}
      {winner !== null && !showResult && <button onClick={() => setShowResult(true)}>{t('查看战果', 'View Report')}</button>}
      <ol className="ticker" aria-label={t('战况播报', 'Battle Ticker')}>{log.length ? log.map(e => <li key={e.id}>{e.text}</li>) : <li>{t('等待舰队指令。', 'Awaiting fleet orders.')}</li>}</ol>
    </aside></div>}
  </>;
}

export interface HallEntry { nickname: string; botId: string; turns: number; score: number }
const hallKey = 'planet_wars_hall_ui_v1';
export function loadHall(): HallEntry[] {
  try { const data: unknown = JSON.parse(localStorage.getItem(hallKey) ?? '[]'); return Array.isArray(data) ? data : []; } catch { return []; }
}
function saveHallEntry(entry: HallEntry) {
  try { localStorage.setItem(hallKey, JSON.stringify([...loadHall(), entry].sort((a, b) => b.score - a.score).slice(0, 30))); } catch { /* Storage unavailable. */ }
}