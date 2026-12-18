import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBotById } from '../core/bots';
import { createBotView, createInitialState, createSnapshot } from '../core/engine';
import { createRng, getMapByPreset } from '../core/mapGenerator';
import type { AchievementDef, FleetSkinId, ThemeId } from '../core/progression';
import {
  COMMANDER_SKILLS,
  INITIAL_ENERGY,
  MAX_ENERGY,
  RELICS,
  SPIRE_STAGES,
  SUPERNOVA_COUNTDOWN,
  applyCommanderSkill,
  createNewSpireRun,
  getDailyChallenge,
  getRelicById,
  initStageBattle,
  loadSpireRun,
  rollRelicDraft,
  saveSpireRun,
  stepRoguelikeTurn,
  type DailyChallenge,
  type PlanetWonder,
  type RelicDef,
  type RoguelikeBattleState,
  type SkillId,
  type SpireRunState,
} from '../core/roguelike';
import type { Order } from '../core/types';
import { soundEngine } from '../utils/sound';
import { Modal } from './Modal';
import { SpaceCanvas } from './SpaceCanvas';

interface RoguelikeViewProps {
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  onAchievements?: (unlocked: AchievementDef[]) => void;
}

type RoguelikeMode = 'spire' | 'daily';

interface LogLine {
  id: number;
  text: string;
}

const RATIOS = [0.25, 0.5, 0.75, 1];

function initDailyBattle(daily: DailyChallenge): RoguelikeBattleState {
  const planets = getMapByPreset(daily.preset, daily.seed);

  if (daily.mutator.id === 'center-fortress-10') {
    const neutrals = planets.filter((p) => p.owner === 0);
    if (neutrals.length > 0) {
      let centerPlanet = neutrals[0];
      let bestDist = Math.hypot(centerPlanet.x - 15, centerPlanet.y - 15);
      for (const n of neutrals) {
        const d = Math.hypot(n.x - 15, n.y - 15);
        if (d < bestDist) {
          bestDist = d;
          centerPlanet = n;
        }
      }
      centerPlanet.growthRate = 10;
      centerPlanet.ships = 80;
    }
  }

  if (daily.mutator.id === 'boss-headstart-50') {
    const p2Home = planets.find((p) => p.owner === 2);
    if (p2Home) p2Home.ships += 50;
  }

  const wonders: PlanetWonder[] = [];
  const rng = createRng(daily.seed ^ 0x9e3779b9);
  const neutrals = planets.filter((p) => p.owner === 0);
  const shuffled = [...neutrals];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  if (daily.mutator.id === 'double-supernova') {
    for (let i = 0; i < 2 && i < shuffled.length; i++) {
      wonders.push({
        planetId: shuffled[i].id,
        type: 'supernova',
        label: '超新星奇点',
        description: '25 回合后爆发，摧毁自身驻军并重创周围 6 格内星球',
        countdown: SUPERNOVA_COUNTDOWN,
      });
    }
  } else if (shuffled.length > 0) {
    wonders.push({
      planetId: shuffled[0].id,
      type: 'warp-gate',
      label: '曲速星门',
      description: '从此星球出发的舰队飞行时间减半',
    });
  }

  return {
    game: createInitialState(planets),
    stage: 6,
    botId: daily.botId,
    relicIds: [],
    wonders,
    mutator: daily.mutator,
    energy: INITIAL_ENERGY,
    skillCooldowns: {
      'warp-surge': 0,
      'emp-freeze': 0,
      mobilize: 0,
    },
    events: [],
  };
}

function wonderBadgeText(w: PlanetWonder): string {
  if (w.type === 'warp-gate') return `🌀 跃迁门 #${w.planetId}`;
  if (w.type === 'fortress') return `🏰 要塞 #${w.planetId}`;
  if (w.countdown !== undefined && w.countdown > 0) {
    return `💥 超新星 #${w.planetId} (T-${w.countdown})`;
  }
  return `🕳️ 坍缩奇点 #${w.planetId}`;
}

export function RoguelikeView({ themeId, fleetSkinId }: RoguelikeViewProps) {
  const [mode, setMode] = useState<RoguelikeMode>('spire');
  const [run, setRun] = useState<SpireRunState>(() => loadSpireRun() ?? createNewSpireRun());
  const daily = useMemo(() => getDailyChallenge(), []);

  const [battle, setBattle] = useState<RoguelikeBattleState>(() =>
    initStageBattle(run.currentStage, run.ownedRelicIds, run.seed + run.currentStage * 131)
  );
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.2);
  const [log, setLog] = useState<LogLine[]>([]);
  const [draftRelics, setDraftRelics] = useState<RelicDef[] | null>(null);
  const [round, setRound] = useState(0);

  const battleRef = useRef(battle);
  battleRef.current = battle;
  const queuedRef = useRef<Order[]>([]);
  const logIdRef = useRef(0);

  const appendLogs = useCallback((lines: string[]) => {
    if (lines.length === 0) return;
    setLog((prev) => {
      const added = lines.map((text) => ({ id: logIdRef.current++, text }));
      return [...added.reverse(), ...prev].slice(0, 24);
    });
  }, []);

  const resetBattleUi = useCallback((nextBattle: RoguelikeBattleState) => {
    battleRef.current = nextBattle;
    queuedRef.current = [];
    setBattle(nextBattle);
    setOrders([]);
    setSelected(new Set());
    setAuto(false);
    setLog([]);
    setDraftRelics(null);
    setRound((r) => r + 1);
  }, []);

  const switchMode = (nextMode: RoguelikeMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (nextMode === 'spire') {
      const activeRun = loadSpireRun() ?? run;
      setRun(activeRun);
      resetBattleUi(
        initStageBattle(
          activeRun.currentStage,
          activeRun.ownedRelicIds,
          activeRun.seed + activeRun.currentStage * 131
        )
      );
    } else {
      resetBattleUi(initDailyBattle(daily));
    }
  };

  const startNewRun = () => {
    const fresh = createNewSpireRun(Date.now());
    setRun(fresh);
    setMode('spire');
    resetBattleUi(initStageBattle(fresh.currentStage, fresh.ownedRelicIds, fresh.seed + 131));
  };

  const retryCurrent = () => {
    if (mode === 'daily') {
      resetBattleUi(initDailyBattle(daily));
      return;
    }
    const updated: SpireRunState = { ...run, failed: false };
    saveSpireRun(updated);
    setRun(updated);
    resetBattleUi(
      initStageBattle(updated.currentStage, updated.ownedRelicIds, updated.seed + updated.currentStage * 131)
    );
  };

  const triggerSkill = useCallback(
    (skillId: SkillId) => {
      const current = battleRef.current;
      if (current.game.winner !== null) return;
      const next = applyCommanderSkill(current, skillId);
      if (next === current) return;
      battleRef.current = next;
      setBattle(next);
      soundEngine.playClick();
      if (next.events.length > current.events.length) {
        const added = next.events.slice(current.events.length).map((e) => `T${next.game.turn} · ${e}`);
        appendLogs(added);
      }
    },
    [appendLogs]
  );

  const step = useCallback(() => {
    const current = battleRef.current;
    if (current.game.winner !== null) return;

    const bot = getBotById(current.botId);
    let p2Orders: Order[] = [];
    try {
      p2Orders = bot.decideOrders(createBotView(current.game, 2));
    } catch (err) {
      setAuto(false);
      appendLogs([err instanceof Error ? err.message : '敌方 AI 执行异常']);
      return;
    }

    const next = stepRoguelikeTurn(current, queuedRef.current, p2Orders);
    const turnLogs: string[] = [];
    if (queuedRef.current.length > 0) {
      turnLogs.push(`T${next.game.turn} · 蓝方下达 ${queuedRef.current.length} 条指令`);
    }
    for (const p of next.game.planets) {
      if (p.owner !== current.game.planets[p.id]?.owner) {
        turnLogs.push(`T${next.game.turn} · ${p.owner === 1 ? '蓝方' : '红方'}占领星球 #${p.id}`);
      }
    }
    for (const ev of next.events) {
      turnLogs.push(`T${next.game.turn} · ${ev}`);
    }
    appendLogs(turnLogs);

    battleRef.current = next;
    queuedRef.current = [];
    setBattle(next);
    setOrders([]);
    setSelected((ids) => new Set([...ids].filter((id) => next.game.planets[id]?.owner === 1)));

    if (next.game.winner !== null) {
      setAuto(false);
      if (next.game.winner === 1) {
        soundEngine.playVictory();
        if (mode === 'spire') {
          if (run.currentStage < SPIRE_STAGES.length) {
            const draft = rollRelicDraft(run.ownedRelicIds, run.seed + run.currentStage * 97);
            if (draft.length > 0) {
              setDraftRelics(draft);
            } else {
              const nextRun: SpireRunState = { ...run, currentStage: run.currentStage + 1 };
              saveSpireRun(nextRun);
              setRun(nextRun);
            }
          } else {
            const completedRun: SpireRunState = { ...run, completed: true };
            saveSpireRun(completedRun);
            setRun(completedRun);
          }
        }
      } else {
        soundEngine.playDefeat();
        if (mode === 'spire') {
          const failedRun: SpireRunState = { ...run, failed: true };
          saveSpireRun(failedRun);
          setRun(failedRun);
        }
      }
    }
  }, [appendLogs, mode, run]);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(step, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [auto, speed, step]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.defaultPrevented ||
        ev.repeat ||
        ev.altKey ||
        ev.metaKey ||
        ev.ctrlKey ||
        draftRelics !== null ||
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
      } else {
        const upper = ev.key.toUpperCase();
        const skill = COMMANDER_SKILLS.find((s) => s.hotkey === upper);
        if (skill) {
          ev.preventDefault();
          triggerSkill(skill.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftRelics, step, triggerSkill]);

  const handleSelect = (ids: number[], additive: boolean) => {
    setSelected((current) => {
      const next = new Set(additive ? current : []);
      for (const id of ids) {
        if (additive && ids.length === 1 && next.has(id)) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const handleSend = (sources: readonly number[], destinationId: number, sendRatio: number) => {
    const current = battleRef.current;
    if (current.game.winner !== null) return;
    const next = [...queuedRef.current];
    for (const sourceId of new Set(sources)) {
      const p = current.game.planets[sourceId];
      if (sourceId === destinationId || p?.owner !== 1) continue;
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queuedRef.current = next;
    setOrders(next);
  };

  const pickRelic = (relic: RelicDef) => {
    const nextStage = Math.min(SPIRE_STAGES.length, run.currentStage + 1);
    const nextRun: SpireRunState = {
      ...run,
      currentStage: nextStage,
      ownedRelicIds: [...run.ownedRelicIds, relic.id],
      failed: false,
    };
    saveSpireRun(nextRun);
    setRun(nextRun);
    resetBattleUi(initStageBattle(nextStage, nextRun.ownedRelicIds, nextRun.seed + nextStage * 131));
  };

  const snapshot = useMemo(() => createSnapshot(battle.game), [battle.game]);
  const stageDef = SPIRE_STAGES.find((s) => s.stage === battle.stage) ?? SPIRE_STAGES[0];
  const preset = mode === 'daily' ? daily.preset : stageDef.preset;
  const botInfo = getBotById(battle.botId).info;
  const winner = snapshot.winner;

  return (
    <>
      {/* Mode Toggle + Spire Progress / Daily Banner */}
      <section className="panel setup">
        <div className="roguelike-header">
          <div className="segmented" role="group" aria-label="肉鸽模式切换">
            <button aria-pressed={mode === 'spire'} onClick={() => switchMode('spire')}>
              🏔️ 星海爬塔 (6关)
            </button>
            <button aria-pressed={mode === 'daily'} onClick={() => switchMode('daily')}>
              📅 每日挑战 (Daily Seed)
            </button>
          </div>
          {mode === 'spire' && (
            <div className="controls">
              <span className="mono hint">Seed #{run.seed}</span>
              <button onClick={startNewRun}>↻ 重开爬塔</button>
            </div>
          )}
        </div>

        {mode === 'spire' ? (
          <div className="spire-bar">
            <div className="spire-stages" aria-label="爬塔进度">
              {SPIRE_STAGES.map((s) => {
                const cleared = run.completed || s.stage < run.currentStage;
                const active = !run.completed && s.stage === run.currentStage;
                return (
                  <div
                    key={s.stage}
                    className={`spire-node${active ? ' active' : ''}${cleared ? ' cleared' : ''}${s.isBoss ? ' boss' : ''}`}
                    title={`${s.title} · 对手 ${getBotById(s.botId).info.name}`}
                  >
                    <span className="mono">#{s.stage}</span>
                    <span>{s.isBoss ? '👑 Boss' : s.title.split('·')[1]?.trim() ?? s.title}</span>
                  </div>
                );
              })}
            </div>
            <div className="relic-strip" aria-label="已拥有遗物">
              <span className="eyebrow">RELICS ({run.ownedRelicIds.length}):</span>
              {run.ownedRelicIds.length === 0 ? (
                <span className="hint">暂无遗物 — 击败本层敌军即可三选一</span>
              ) : (
                run.ownedRelicIds.map((id) => {
                  const relic = getRelicById(id) ?? RELICS.find((r) => r.id === id);
                  if (!relic) return null;
                  return (
                    <span
                      key={id}
                      className="relic-pill"
                      style={{ borderColor: relic.color, color: relic.color }}
                      title={`${relic.archetypeLabel} · ${relic.description}`}
                    >
                      ◆ {relic.name}
                    </span>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="daily-banner">
            <span className="relic-pill" style={{ borderColor: '#38bdf8', color: '#38bdf8' }}>
              📅 {daily.dateKey} · Seed #{daily.seed}
            </span>
            <span className="relic-pill" style={{ borderColor: '#facc15', color: '#facc15' }} title={daily.mutator.description}>
              ⚡ 词缀：{daily.mutator.name} — {daily.mutator.description}
            </span>
            <span className="relic-pill" style={{ borderColor: '#ff829a', color: '#ff829a' }}>
              👑 Boss：{botInfo.name} (Lv.{botInfo.level})
            </span>
          </div>
        )}
      </section>

      {/* Main Battle Layout */}
      <div className="game-layout">
        <section className="panel battle-panel">
          <div className="battle-title">
            <span className="blue">玩家指挥部</span>
            <b className="mono">
              {mode === 'spire' ? `${stageDef.title} · ` : '每日挑战 · '}T{snapshot.turn} / {battle.game.maxTurns}
            </b>
            <span className="red">
              {botInfo.name} (Lv.{botInfo.level})
            </span>
          </div>

          {battle.wonders.length > 0 && (
            <div className="wonder-banner" aria-label="星图奇观">
              <span className="eyebrow">WONDERS</span>
              {battle.wonders.map((w) => (
                <span key={`${w.planetId}-${w.type}`} className="wonder-pill" title={w.description}>
                  {wonderBadgeText(w)}
                </span>
              ))}
            </div>
          )}

          <div className="battle-stage">
            <SpaceCanvas
              key={round}
              themeId={themeId}
              fleetSkinId={fleetSkinId}
              snapshot={snapshot}
              preset={preset}
              turnMs={auto ? 1000 / speed : 300}
              selected={selected}
              orders={orders}
              sendRatio={ratio}
              onSelect={winner === null ? handleSelect : undefined}
              onSend={handleSend}
            />

            {winner !== null && draftRelics === null && (
              <div className="result-overlay">
                <div className="panel">
                  <p className="eyebrow">
                    {mode === 'spire' ? `SPIRE STAGE ${run.currentStage} / 6` : `DAILY CHALLENGE · ${daily.dateKey}`}
                  </p>
                  <h2>
                    {winner === 1
                      ? mode === 'spire' && run.completed
                        ? '🏆 星海登顶 / SPIRE CLEARED!'
                        : '胜利 / VICTORY'
                      : winner === 2
                        ? '战败 / DEFEAT'
                        : '平局 / DRAW'}
                  </h2>
                  <p className="hint">回合数：T{snapshot.turn}</p>
                  <div className="controls">
                    {mode === 'spire' ? (
                      <>
                        {winner !== 1 && (
                          <button className="primary" onClick={retryCurrent}>
                            重试本层
                          </button>
                        )}
                        <button onClick={startNewRun}>开启新一轮爬塔</button>
                      </>
                    ) : (
                      <button className="primary" onClick={retryCurrent}>
                        再战今日挑战
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Transport + Commander Skill Bar */}
          <div className="transport controls">
            <div className="segmented" aria-label="出兵比例">
              {RATIOS.map((r, i) => (
                <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)}>
                  {r * 100}% <kbd>{i + 1}</kbd>
                </button>
              ))}
            </div>
            <button className="primary" disabled={winner !== null} onClick={step}>
              下一回合 <kbd>Space</kbd>
            </button>
            <button aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto((a) => !a)}>
              {auto ? 'Ⅱ 停止实时' : '▶ 实时推进'}
            </button>
            <label>
              回合/秒
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {[0.8, 1.2, 2].map((v) => (
                  <option key={v} value={v}>
                    {v.toFixed(1)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="skill-bar" aria-label="指挥官技能栏">
            <div className="energy-meter">
              <div className="energy-label">
                <span className="eyebrow">ENERGY</span>
                <b className="mono blue">
                  {battle.energy} / {MAX_ENERGY}
                </b>
              </div>
              <progress max={MAX_ENERGY} value={battle.energy} />
            </div>
            <div className="skill-buttons controls">
              {COMMANDER_SKILLS.map((skill) => {
                const cd = battle.skillCooldowns[skill.id];
                const disabled = winner !== null || battle.energy < skill.cost || cd > 0;
                return (
                  <button
                    key={skill.id}
                    className="skill-btn"
                    disabled={disabled}
                    title={`${skill.description}（消耗 ${skill.cost} 能量，冷却 ${skill.cooldown} 回合）`}
                    onClick={() => triggerSkill(skill.id)}
                  >
                    <span>
                      {skill.name} <kbd>{skill.hotkey}</kbd>
                    </span>
                    <span className="mono skill-meta">
                      ⚡{skill.cost}
                      {cd > 0 ? ` · CD ${cd}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <aside className="panel readout">
          <p className="eyebrow">TACTICAL FEED / 战况</p>
          <div className="battle-metrics">
            <b className="blue">
              {snapshot.stats.p1Ships} 舰 · +{snapshot.stats.p1Growth}
            </b>
            <b className="red">
              {snapshot.stats.p2Ships} 舰 · +{snapshot.stats.p2Growth}
            </b>
          </div>
          <p className="hint">
            <kbd>Q</kbd>/<kbd>W</kbd>/<kbd>E</kbd> 释放指挥官技能，<kbd>1</kbd>–<kbd>4</kbd> 调出兵比例，<kbd>Space</kbd> 推进回合。
          </p>
          <p className="mono">
            已选 {selected.size} · 已排队 {orders.length}
          </p>
          <ol className="ticker" aria-label="战况与奇观事件">
            {log.length ? log.map((e) => <li key={e.id}>{e.text}</li>) : <li>等待舰队指令。</li>}
          </ol>
        </aside>
      </div>

      {/* Relic Draft Modal */}
      {draftRelics && draftRelics.length > 0 && (
        <Modal
          title={`第 ${run.currentStage} 层胜利 · 遗物三选一`}
          onClose={() => pickRelic(draftRelics[0])}
        >
          <p className="hint">选择一件遗物加入你的星海构筑，随后自动进入第 {run.currentStage + 1} 层。</p>
          <div className="relic-draft-grid">
            {draftRelics.map((relic) => (
              <button
                key={relic.id}
                className="relic-draft-card"
                style={{ borderColor: relic.color }}
                onClick={() => pickRelic(relic)}
              >
                <span className="eyebrow" style={{ color: relic.color }}>
                  {relic.archetypeLabel}
                </span>
                <strong>◆ {relic.name}</strong>
                <span className="hint">{relic.description}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
