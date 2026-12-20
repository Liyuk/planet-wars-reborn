import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COOP_SLOTS,
  computeCoopStats,
  createCoopBotView,
  createInitialCoopState,
  generateCoopMap,
  stepCoopTurn,
  toCanvasSnapshot,
  type CoopSlot,
  type CoopState,
} from '../core/coop';
import { assign3DElevation } from '../core/mapGenerator';
import {
  createTopologyForMode,
  segmentIntersectsCircle,
  type HazardMode,
  type SpireTopology,
} from '../core/roguelike';
import {
  recordCoopReinforce,
  recordCoopWin,
  type BackdropId,
  type FleetSkinId,
  type PlanetSkinId,
  type ProgressionUpdateResult,
  type ThemeId,
} from '../core/progression';
import type { Bot, Order, Planet } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import { BotSelect } from './Controls';
import { loadCustomScriptOptions, resolveBotOrScript, type CustomScriptOption } from './customScripts';
import { ALL_BOTS, getBotById, newSeed } from './gameSetup';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';

interface CoopViewProps {
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  planetSkinId?: PlanetSkinId;
  playerColor?: number;
  backdropId?: BackdropId;
  onProgress?: (r: ProgressionUpdateResult) => void;
}

interface CoopConfig {
  allyId: string;
  enemyAId: string;
  enemyBId: string;
  seed: number;
  hazardMode: HazardMode;
  space3d: boolean;
  topology?: SpireTopology;
}

interface LogLine {
  id: number;
  text: string;
}

const RATIOS = [0.25, 0.5, 0.75, 1];

function pickRandomBotId(): string {
  const idx = Math.floor(Math.random() * ALL_BOTS.length);
  return ALL_BOTS[idx]?.info.id ?? ALL_BOTS[0].info.id;
}

function initCoopMatch(
  seed: number,
  hazardMode: HazardMode,
  space3d: boolean
): { state: CoopState; topology?: SpireTopology } {
  const raw = generateCoopMap(seed);
  const planets = space3d ? assign3DElevation(raw, seed) : raw;
  const topology = createTopologyForMode(planets as unknown as Planet[], hazardMode, seed);
  return { state: createInitialCoopState(planets), topology };
}

export function CoopView({ themeId, fleetSkinId, planetSkinId, playerColor, backdropId, onProgress }: CoopViewProps) {
  const { t } = useI18n();
  const defaultAlly = ALL_BOTS[1]?.info.id ?? ALL_BOTS[0].info.id;
  const defaultEnemyA = ALL_BOTS[2]?.info.id ?? ALL_BOTS[0].info.id;
  const defaultEnemyB = ALL_BOTS[3]?.info.id ?? ALL_BOTS[0].info.id;

  const [allyId, setAllyId] = useState(defaultAlly);
  const [enemyAId, setEnemyAId] = useState(defaultEnemyA);
  const [enemyBId, setEnemyBId] = useState(defaultEnemyB);
  const [pilotId, setPilotId] = useState('manual');
  const [customScripts, setCustomScripts] = useState<CustomScriptOption[]>([]);
  const [seed, setSeed] = useState(() => 202502);
  const [hazardMode, setHazardMode] = useState<HazardMode>('none');
  const [space3d, setSpace3d] = useState(false);
  const [initialMatch] = useState(() => initCoopMatch(202502, 'none', false));
  const [config, setConfig] = useState<CoopConfig>(() => ({
    allyId: defaultAlly,
    enemyAId: defaultEnemyA,
    enemyBId: defaultEnemyB,
    seed: 202502,
    hazardMode: 'none',
    space3d: false,
    topology: initialMatch.topology,
  }));
  const [allyBot, setAllyBot] = useState<Bot>(() => getBotById(defaultAlly));

  const [coopState, setCoopState] = useState<CoopState>(() => initialMatch.state);
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.2);
  const [watchAllAi, setWatchAllAi] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);
  const [showResult, setShowResult] = useState(true);
  const [feedOpen, setFeedOpen] = useState(false);
  const [round, setRound] = useState(0);

  const stateRef = useRef<CoopState>(coopState);
  stateRef.current = coopState;
  const allyBotRef = useRef<Bot>(allyBot);
  allyBotRef.current = allyBot;
  const pilotBotRef = useRef<Bot | null>(null);
  const queuedRef = useRef<Order[]>([]);
  const logIdRef = useRef(0);

  const append = useCallback((text: string) => {
    const id = logIdRef.current++;
    setLog((lines) => [{ id, text }, ...lines].slice(0, 20));
  }, []);

  useEffect(() => {
    let ignore = false;
    void loadCustomScriptOptions().then((opts) => {
      if (!ignore) setCustomScripts(opts);
    });
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    if (pilotId === 'manual') {
      pilotBotRef.current = null;
      return;
    }
    let cancelled = false;
    pilotBotRef.current = null;
    void resolveBotOrScript(pilotId, customScripts)
      .then((bot) => {
        if (!cancelled) pilotBotRef.current = bot;
      })
      .catch((err) => {
        if (!cancelled) {
          pilotBotRef.current = null;
          setAuto(false);
          append(err instanceof Error ? err.message : t('我方脚本编译失败。', 'Blue pilot script compilation failed.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [append, customScripts, pilotId, t]);

  useEffect(() => {
    let cancelled = false;
    void resolveBotOrScript(config.allyId, customScripts)
      .then((bot) => {
        if (!cancelled) {
          allyBotRef.current = bot;
          setAllyBot(bot);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuto(false);
          append(err instanceof Error ? err.message : t('友军脚本编译失败。', 'Ally script compilation failed.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [append, config.allyId, customScripts, t]);

  const begin = useCallback(async (next: Omit<CoopConfig, 'topology'>, keepWatchMode?: boolean) => {
    try {
      const resolvedAlly = await resolveBotOrScript(next.allyId, customScripts);
      allyBotRef.current = resolvedAlly;
      setAllyBot(resolvedAlly);
    } catch (err) {
      append(err instanceof Error ? err.message : t('友军脚本编译失败。', 'Ally script compilation failed.'));
      return;
    }
    const { state: fresh, topology } = initCoopMatch(next.seed, next.hazardMode, next.space3d);
    stateRef.current = fresh;
    queuedRef.current = [];
    setConfig({ ...next, topology });
    setCoopState(fresh);
    setOrders([]);
    setSelected(new Set());
    setAuto(Boolean(keepWatchMode));
    setShowResult(true);
    setLog([]);
    setRound((r) => r + 1);
  }, [append, customScripts, t]);

  const randomizeTeams = () => {
    const nextAlly = pickRandomBotId();
    const nextEnemyA = pickRandomBotId();
    const nextEnemyB = pickRandomBotId();
    setAllyId(nextAlly);
    setEnemyAId(nextEnemyA);
    setEnemyBId(nextEnemyB);
    void begin({ allyId: nextAlly, enemyAId: nextEnemyA, enemyBId: nextEnemyB, seed, hazardMode, space3d }, watchAllAi);
    soundEngine.playClick();
  };

  const deployNewMap = () => {
    const nextSeed = newSeed();
    setSeed(nextSeed);
    void begin({ allyId, enemyAId, enemyBId, seed: nextSeed, hazardMode, space3d }, watchAllAi);
    soundEngine.playClick();
  };

  const step = useCallback(() => {
    const prev = stateRef.current;
    if (prev.winnerTeam !== null) return;

    const currentAllyBot = allyBotRef.current;
    const enemyABot = getBotById(config.enemyAId);
    const enemyBBot = getBotById(config.enemyBId);

    let slot1Orders: Order[] = queuedRef.current;
    let slot2Orders: Order[] = [];
    let slot3Orders: Order[] = [];
    let slot4Orders: Order[] = [];

    try {
      if (watchAllAi) {
        slot1Orders = currentAllyBot.decideOrders(createCoopBotView(prev, 1, config.topology));
      } else if (pilotId !== 'manual') {
        if (!pilotBotRef.current) {
          setAuto(false);
          append(t('我方脚本正在加载或编译失败。', 'Blue pilot script is loading or failed to compile.'));
          return;
        }
        const manualOrders = queuedRef.current;
        const aiOrders = pilotBotRef.current.decideOrders(createCoopBotView(prev, 1, config.topology));
        const manualSources = new Set(manualOrders.map((o) => o.sourceId));
        slot1Orders = [...manualOrders, ...aiOrders.filter((o) => !manualSources.has(o.sourceId))];
      }
      slot2Orders = currentAllyBot.decideOrders(createCoopBotView(prev, 2, config.topology));
      slot3Orders = enemyABot.decideOrders(createCoopBotView(prev, 3, config.topology));
      slot4Orders = enemyBBot.decideOrders(createCoopBotView(prev, 4, config.topology));
    } catch (err) {
      setAuto(false);
      append(err instanceof Error ? err.message : t('AI 脚本执行异常。', 'AI execution failed.'));
      return;
    }

    const next = stepCoopTurn(prev, {
      1: slot1Orders,
      2: slot2Orders,
      3: slot3Orders,
      4: slot4Orders,
    }, config.topology);

    if (!watchAllAi && slot1Orders.length > 0) {
      append(
        t(
          `T${next.turn} · 你下达 ${slot1Orders.length} 条指令`,
          `T${next.turn} · You issued ${slot1Orders.length} order(s)`
        )
      );
    }

    for (const p of next.planets) {
      const oldOwner = prev.planets[p.id]?.owner ?? 0;
      if (p.owner !== oldOwner && p.owner !== 0) {
        const slotName =
          p.owner === 1
            ? t('你', 'You')
            : p.owner === 2
              ? t('友军 AI', 'Ally AI')
              : p.owner === 3
                ? t('敌将 A', 'Enemy A')
                : t('敌将 B', 'Enemy B');
        append(
          t(
            `T${next.turn} · ${slotName}占领星球 #${p.id}`,
            `T${next.turn} · ${slotName} captured Planet #${p.id}`
          )
        );
      }
    }

    stateRef.current = next;
    queuedRef.current = [];
    setCoopState(next);
    setOrders([]);
    setSelected((ids) => new Set([...ids].filter((id) => next.planets[id]?.owner === 1)));

    if (next.winnerTeam !== null) {
      setAuto(false);
      if (next.winnerTeam === 1) {
        soundEngine.playVictory();
        onProgress?.(recordCoopWin());
      } else if (next.winnerTeam === 2) {
        soundEngine.playDefeat();
      }
    }
  }, [append, config.enemyAId, config.enemyBId, onProgress, t, watchAllAi]);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(step, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [auto, speed, step]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (
        ev.defaultPrevented ||
        ev.repeat ||
        ev.altKey ||
        ev.metaKey ||
        ev.ctrlKey ||
        document.querySelector('dialog[open]')
      ) {
        return;
      }
      if (
        ev.target instanceof HTMLElement &&
        (ev.target.closest('input,textarea,select,[contenteditable]') ||
          (ev.code === 'Space' && ev.target.closest('button,a')))
      ) {
        return;
      }
      if (ev.key === 'Escape') {
        setSelected(new Set());
        queuedRef.current = [];
        setOrders([]);
      } else if (/^[1-4]$/.test(ev.key)) {
        setRatio(RATIOS[Number(ev.key) - 1]);
      } else if (ev.code === 'Space') {
        ev.preventDefault();
        step();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  const select = (ids: number[], additive: boolean) => {
    if (watchAllAi) return;
    setSelected((current) => {
      const next = new Set(additive ? current : []);
      for (const id of ids) {
        if (additive && ids.length === 1 && next.has(id)) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const send = (sources: readonly number[], destinationId: number, sendRatio: number) => {
    if (watchAllAi || stateRef.current.winnerTeam !== null) return;
    const next = [...queuedRef.current];
    let added = 0;
    for (const sourceId of new Set(sources)) {
      const p = stateRef.current.planets[sourceId];
      const dst = stateRef.current.planets[destinationId];
      if (sourceId === destinationId || p?.owner !== 1 || !dst) continue;
      if (
        config.topology?.blackHole &&
        segmentIntersectsCircle(
          p.x,
          p.y,
          dst.x,
          dst.y,
          config.topology.blackHole.cx,
          config.topology.blackHole.cy,
          config.topology.blackHole.radius
        )
      ) {
        append(t(`航线受阻：#${sourceId} → #${destinationId} 无法穿越黑洞禁飞区`, `Route blocked: #${sourceId} → #${destinationId} cannot cross black hole`));
        continue;
      }
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) {
        next.push({ sourceId, destinationId, ships });
        added += 1;
      }
    }
    queuedRef.current = next;
    setOrders(next);
    if (added > 0 && stateRef.current.planets[destinationId]?.owner === 2) {
      onProgress?.(recordCoopReinforce());
    }
  };

  const { snapshot, slotOwners, fleetSlots } = useMemo(() => toCanvasSnapshot(coopState), [coopState]);
  const stats = useMemo(() => computeCoopStats(coopState), [coopState]);
  const winnerTeam = coopState.winnerTeam;

  const allyInfo = allyBot.info;
  const enemyAInfo = getBotById(config.enemyAId).info;
  const enemyBInfo = getBotById(config.enemyBId).info;

  const slotLabels: Record<CoopSlot, string> = {
    1: watchAllAi ? t('AI 指挥 (你)', `AI Pilot (${allyInfo.name})`) : t('你 (蓝方)', 'You (Blue)'),
    2: t(`友军: ${allyInfo.name}`, `Ally: ${allyInfo.name}`),
    3: t(`敌将A: ${enemyAInfo.name}`, `Enemy A: ${enemyAInfo.name}`),
    4: t(`敌将B: ${enemyBInfo.name}`, `Enemy B: ${enemyBInfo.name}`),
  };

  const resultTitle =
    winnerTeam === 1
      ? t('蓝方同盟胜利 / BLUE ALLIANCE VICTORY', 'BLUE ALLIANCE VICTORY')
      : winnerTeam === 2
        ? t('红方同盟胜利 / RED COALITION VICTORY', 'RED COALITION VICTORY')
        : t('平局 / DRAW', 'DRAW');

  return (
    <div className="play-root">
      <section className="panel setup setup-overlay controls">
        <BotSelect
          label={t('我方操盘 (蓝方)', 'Blue Pilot (You)')}
          value={pilotId}
          onChange={setPilotId}
          customScripts={customScripts}
          manualOptionLabel={t('🖐️ 手动操作', '🖐️ Manual Play')}
          includeBuiltins={false}
        />
        <BotSelect
          label={t('友军 AI (翡翠)', 'Ally AI (Emerald)')}
          value={allyId}
          onChange={setAllyId}
          customScripts={customScripts}
        />
        <BotSelect label={t('敌将 A (珊瑚)', 'Enemy A (Coral)')} value={enemyAId} onChange={setEnemyAId} />
        <BotSelect label={t('敌将 B (琥珀)', 'Enemy B (Amber)')} value={enemyBId} onChange={setEnemyBId} />
        <button type="button" onClick={randomizeTeams}>
          {t('🎲 随机阵容', '🎲 Random Teams')}
        </button>
        <button type="button" onClick={deployNewMap}>
          {t('🗺️ 新地图', '🗺️ New Map')}
        </button>
        <label>{t('星域地形', 'Sector Terrain')}
          <select
            value={hazardMode}
            onChange={(e) => {
              const nextMode = e.target.value as HazardMode;
              setHazardMode(nextMode);
              void begin({ allyId, enemyAId, enemyBId, seed, hazardMode: nextMode, space3d }, watchAllAi);
            }}
          >
            <option value="none">{t('经典 2010', 'Classic 2010')}</option>
            <option value="asteroid">{t('☄️ 陨石带 + ⚡ 航道', '☄️ Asteroid + ⚡ Lanes')}</option>
            <option value="blackhole">{t('🕳️ 黑洞禁飞 + ⚡ 航道', '🕳️ Black Hole + ⚡ Lanes')}</option>
            <option value="fog">{t('🌫️ 战争迷雾 + ⚡ 航道', '🌫️ Fog of War + ⚡ Lanes')}</option>
          </select>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
          <input
            type="checkbox"
            checked={space3d}
            onChange={(e) => {
              const nextVal = e.target.checked;
              setSpace3d(nextVal);
              void begin({ allyId, enemyAId, enemyBId, seed, hazardMode, space3d: nextVal }, watchAllAi);
            }}
          />
          <span>{t('🌐 真 3D 坐标 (XYZ)', '🌐 True 3D (XYZ)')}</span>
        </label>
        <button
          type="button"
          aria-pressed={watchAllAi}
          onClick={() => {
            const nextWatch = !watchAllAi;
            setWatchAllAi(nextWatch);
            if (nextWatch) {
              setSelected(new Set());
              queuedRef.current = [];
              setOrders([]);
            }
          }}
        >
          {watchAllAi ? t('👁️ AI 全托管观战：开', '👁️ Watch All-AI 2v2: ON') : t('👁️ AI 全托管观战', '👁️ Watch All-AI 2v2')}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => void begin({ allyId, enemyAId, enemyBId, seed, hazardMode, space3d }, watchAllAi)}
        >
          {t('部署 2v2 对局', 'Deploy 2v2')}
        </button>
      </section>

      <div className="game-layout client-battle">
        <section className="panel battle-panel">
          <div className="battle-stage">
            <SpaceCanvas
              key={round}
              themeId={themeId}
              fleetSkinId={fleetSkinId}
              planetSkinId={planetSkinId}
              playerColor={playerColor}
              backdropId={backdropId}
              snapshot={snapshot}
              slotOwners={slotOwners}
              fleetSlots={fleetSlots}
              topology={config.topology}
              seed={config.seed}
              turnMs={auto ? 1000 / speed : 300}
              selected={selected}
              orders={orders}
              sendRatio={ratio}
              onSelect={winnerTeam === null && !watchAllAi ? select : undefined}
              onSend={send}
            />

            <div className="battle-float-top">
              <div className="battle-title">
                <span className="blue">
                  {t('蓝方同盟：你 + 友军 AI', 'Blue Alliance: You + Ally AI')}
                </span>
                <b className="mono">
                  T{coopState.turn} / {coopState.maxTurns} · #{config.seed}
                </b>
                <span className="red">
                  {t('红方同盟：敌将 A + 敌将 B', 'Red Coalition: Enemy A + Enemy B')}
                </span>
              </div>
              <div className="battle-float-metrics">
                <b className="blue">{stats.teamAShips} {t('舰', 'Ships')} · +{stats.teamAGrowth}</b>
                <span className="mono">VS</span>
                <b className="red">{stats.teamBShips} {t('舰', 'Ships')} · +{stats.teamBGrowth}</b>
              </div>
            </div>

            {winnerTeam !== null && showResult && (
              <div className="result-overlay">
                <div className="panel">
                  <p className="eyebrow">2v2 CO-OP REPORT / T{coopState.turn}</p>
                  <h2>{resultTitle}</h2>
                  <p className="mono">
                    <span className="blue">
                      {t('蓝方同盟', 'Blue Alliance')}: {stats.teamAShips} {t('舰', 'Ships')} ({stats.teamAPlanets} {t('星', 'Planets')})
                    </span>
                    {' · '}
                    <span className="red">
                      {t('红方同盟', 'Red Coalition')}: {stats.teamBShips} {t('舰', 'Ships')} ({stats.teamBPlanets} {t('星', 'Planets')})
                    </span>
                  </p>
                  <div className="controls">
                    <button className="primary" onClick={() => void begin(config, watchAllAi)}>
                      {t('再战', 'Rematch')}
                    </button>
                    <button onClick={deployNewMap}>{t('🗺️ 新地图', '🗺️ New Map')}</button>
                    <button onClick={() => setShowResult(false)}>{t('关闭', 'Close')}</button>
                  </div>
                </div>
              </div>
            )}

            <div className="battle-float-dock">
              <div className="transport controls battle-controls">
                <span className="ratio-label">{t('出兵比例', 'Send')}</span>
                <div className="segmented" aria-label={t('出兵比例', 'Send Ratio')}>
                  {RATIOS.map((r, i) => (
                    <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)} disabled={watchAllAi}>
                      {r * 100}% <kbd>{i + 1}</kbd>
                    </button>
                  ))}
                </div>
                <button className="primary" disabled={winnerTeam !== null} onClick={step}>
                  {t('下一回合', 'Next Turn')} <kbd>Space</kbd>
                </button>
                <button aria-pressed={auto} disabled={winnerTeam !== null} onClick={() => setAuto((a) => !a)}>
                  {auto ? t('Ⅱ 停止实时', 'Ⅱ Pause') : t('▶ 实时推进', '▶ Auto Play')}
                </button>
                <label>
                  {t('回合/秒', 'Turns/s')}
                  <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                    {[0.8, 1.2, 2].map((v) => (
                      <option key={v} value={v}>
                        {v.toFixed(1)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <button
              type="button"
              className="feed-toggle"
              aria-expanded={feedOpen}
              onClick={() => setFeedOpen((v) => !v)}
            >
              {feedOpen ? t('✕ 收起', '✕ Hide') : t('📋 2v2 战况', '📋 2v2 Feed')}
            </button>

            {feedOpen && (
              <aside className="panel readout feed-drawer">
                <p className="eyebrow">2v2 FACTION SCOREBOARD / {t('阵营战报', 'STATUS')}</p>

                <div className="battle-metrics">
                  <div>
                    <b className="blue">
                      {t('蓝方同盟', 'Blue Alliance')}: {stats.teamAShips} {t('舰', 'Ships')} · +{stats.teamAGrowth}
                    </b>
                    <div className="hint mono">
                      {stats.teamAPlanets} {t('颗星球', 'planets')}
                    </div>
                  </div>
                  <div>
                    <b className="red">
                      {t('红方同盟', 'Red Coalition')}: {stats.teamBShips} {t('舰', 'Ships')} · +{stats.teamBGrowth}
                    </b>
                    <div className="hint mono">
                      {stats.teamBPlanets} {t('颗星球', 'planets')}
                    </div>
                  </div>
                </div>

                <WinRateBar
                  p1Label={t('蓝方同盟', 'Blue Alliance')}
                  p2Label={t('红方同盟', 'Red Coalition')}
                  p1Ships={stats.teamAShips}
                  p2Ships={stats.teamBShips}
                  p1Growth={stats.teamAGrowth}
                  p2Growth={stats.teamBGrowth}
                  turn={coopState.turn}
                  maxTurns={coopState.maxTurns}
                  winner={winnerTeam}
                />

                <div className="coop-slots" style={{ display: 'grid', gap: '0.35rem', margin: '0.5rem 0' }}>
                  {([1, 2, 3, 4] as CoopSlot[]).map((slot) => (
                    <div
                      key={slot}
                      className="mono coop-slot-row"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '0.25rem 0.5rem',
                        borderLeft: `3px solid ${COOP_SLOTS[slot].color}`,
                        background: 'rgba(15, 23, 42, 0.45)',
                        borderRadius: '4px',
                        fontSize: '0.82rem',
                      }}
                    >
                      <span
                        className="coop-slot-label"
                        style={{
                          color: COOP_SLOTS[slot].color,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {slotLabels[slot]}
                      </span>
                      <span className="coop-slot-stats" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {stats.slotShips[slot]} {t('舰', 'S')} · {stats.slotPlanets[slot]} {t('星', 'P')}
                      </span>
                    </div>
                  ))}
                </div>

                <p className="hint">
                  {watchAllAi
                    ? t('AI 全托管观战模式已开启，正在由 AI 接管蓝方 1 号位。', 'Watch All-AI 2v2 mode active: Slot 1 is piloted by AI.')
                    : t(
                        '你控制蓝色星球 (1号位)，翡翠友军 (2号位) 会与你协同作战并共享增援。1–4 调出兵比例，Space 推进回合，Esc 清除。',
                        'You command Blue planets (Slot 1). Emerald Ally (Slot 2) coordinates and shares friendly reinforcement. 1–4 ratio, Space step, Esc clear.'
                      )}
                </p>

                {!watchAllAi && (
                  <p className="mono">
                    {t(`已选 ${selected.size} · 已排队 ${orders.length}`, `Selected ${selected.size} · Queued ${orders.length}`)}
                  </p>
                )}

                {winnerTeam !== null && !showResult && (
                  <button onClick={() => setShowResult(true)}>{t('查看战果', 'View Report')}</button>
                )}

                <ol className="ticker" aria-label={t('战况播报', 'Battle Ticker')}>
                  {log.length ? log.map((e) => <li key={e.id}>{e.text}</li>) : <li>{t('等待舰队指令。', 'Awaiting fleet orders.')}</li>}
                </ol>
              </aside>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
