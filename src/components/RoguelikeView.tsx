import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadUserProfile } from '../core/auth';
import { getBotById } from '../core/bots';
import { createInitialState, createSnapshot } from '../core/engine';
import { createRng, getMapByPreset } from '../core/mapGenerator';
import {
  loadProgression,
  recordSkillUsed,
  recordSpireStageWin,
  resetSpireTalents,
  setSpirePureMode,
  upgradeSpireTalent,
  type AchievementDef,
  type BackdropId,
  type FleetSkinId,
  type PlanetSkinId,
  type ProgressionUpdateResult,
  type ThemeId,
} from '../core/progression';
import {
  COMMANDER_SKILLS,
  INITIAL_ENERGY,
  MAX_ENERGY,
  RELICS,
  SPIRE_STAGES,
  SPIRE_TALENTS,
  SUPERNOVA_COUNTDOWN,
  applyCommanderSkill,
  computeFogIntel,
  createNewSpireRun,
  createSpireBotView,
  getDailyChallenge,
  getRelicById,
  getSpireRouteInfo,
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
  type SpireStageDef,
  type SpireTalentId,
  type SpireTalentLevels,
} from '../core/roguelike';
import type { Bot, Order } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import { submitSpireScore } from '../utils/workerApi';
import { BotSelect } from './Controls';
import { loadCustomScriptOptions, resolveBotOrScript, type CustomScriptOption } from './customScripts';
import { Modal } from './Modal';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';

interface RoguelikeViewProps {
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  planetSkinId?: PlanetSkinId;
  playerColor?: number;
  backdropId?: BackdropId;
  onAchievements?: (unlocked: AchievementDef[]) => void;
  onProgress?: (result: ProgressionUpdateResult) => void;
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

export function RoguelikeView({ themeId, fleetSkinId, planetSkinId, playerColor, backdropId, onAchievements, onProgress }: RoguelikeViewProps) {
  const { lang, t } = useI18n();
  const [mode, setMode] = useState<RoguelikeMode>('spire');
  const [customScripts, setCustomScripts] = useState<CustomScriptOption[]>([]);
  const [pilotId, setPilotId] = useState('manual');
  const [run, setRun] = useState<SpireRunState>(() => loadSpireRun() ?? createNewSpireRun());
  const [prog, setProg] = useState(() => loadProgression());
  const [talentsOpen, setTalentsOpen] = useState(false);
  const [rerollsLeft, setRerollsLeft] = useState(() =>
    prog.spirePureMode ? 0 : (prog.spireTalents?.['econ-reroll'] ?? 0)
  );
  const daily = useMemo(() => getDailyChallenge(), []);

  const effectiveTalents = useMemo<SpireTalentLevels>(
    () => (prog.spirePureMode ? {} : (prog.spireTalents as SpireTalentLevels) ?? {}),
    [prog.spirePureMode, prog.spireTalents]
  );

  const [battle, setBattle] = useState<RoguelikeBattleState>(() =>
    initStageBattle(run.currentStage, run.ownedRelicIds, run.seed + run.currentStage * 131, undefined, prog.spirePureMode ? {} : (prog.spireTalents as SpireTalentLevels))
  );
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.2);
  const [log, setLog] = useState<LogLine[]>([]);
  const [draftRelics, setDraftRelics] = useState<RelicDef[] | null>(null);
  const [round, setRound] = useState(0);
  const [banner, setBanner] = useState<{ id: number; text: string; tone: 'skill' | 'warning' | 'relic' } | null>(null);

  const battleRef = useRef(battle);
  battleRef.current = battle;
  const queuedRef = useRef<Order[]>([]);
  const pilotBotRef = useRef<Bot | null>(null);
  const logIdRef = useRef(0);
  const bannerTimerRef = useRef<number | undefined>(undefined);

  const showBanner = useCallback((text: string, tone: 'skill' | 'warning' | 'relic') => {
    if (bannerTimerRef.current !== undefined) {
      window.clearTimeout(bannerTimerRef.current);
    }
    const id = logIdRef.current++;
    setBanner({ id, text, tone });
    bannerTimerRef.current = window.setTimeout(() => {
      setBanner((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== undefined) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const appendLogs = useCallback((lines: string[]) => {
    if (lines.length === 0) return;
    setLog((prev) => {
      const added = lines.map((text) => ({ id: logIdRef.current++, text }));
      return [...added.reverse(), ...prev].slice(0, 24);
    });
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
          appendLogs([err instanceof Error ? err.message : t('自动发兵脚本编译失败', 'Auto-pilot script compile error')]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [appendLogs, customScripts, pilotId, t]);

  const resetBattleUi = useCallback((nextBattle: RoguelikeBattleState) => {
    battleRef.current = nextBattle;
    queuedRef.current = [];
    setBattle(nextBattle);
    setOrders([]);
    setSelected(new Set());
    setAuto(false);
    setLog([]);
    setDraftRelics(null);
    setBanner(null);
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
          activeRun.seed + activeRun.currentStage * 131,
          undefined,
          effectiveTalents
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
    setRerollsLeft(effectiveTalents['econ-reroll'] ?? 0);
    resetBattleUi(initStageBattle(fresh.currentStage, fresh.ownedRelicIds, fresh.seed + 131, undefined, effectiveTalents));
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
      initStageBattle(updated.currentStage, updated.ownedRelicIds, updated.seed + updated.currentStage * 131, undefined, effectiveTalents)
    );
  };

  const enterCurrentStage = () => {
    resetBattleUi(
      initStageBattle(run.currentStage, run.ownedRelicIds, run.seed + run.currentStage * 131, undefined, effectiveTalents)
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
      const progressRes = recordSkillUsed();
      if (onProgress) {
        onProgress(progressRes);
      } else if (progressRes.newlyUnlocked.length > 0) {
        onAchievements?.(progressRes.newlyUnlocked);
      }
      if (next.events.length > current.events.length) {
        const added = next.events.slice(current.events.length);
        appendLogs(added.map((e) => `T${next.game.turn} · ${e}`));
        showBanner(`⚡ ${added[added.length - 1]}`, 'skill');
      }
    },
    [appendLogs, onAchievements, onProgress, showBanner]
  );

  const step = useCallback(() => {
    const current = battleRef.current;
    if (current.game.winner !== null) return;

    const bot = getBotById(current.botId);
    let p1Orders: Order[] = queuedRef.current;
    if (pilotId !== 'manual' && pilotBotRef.current) {
      try {
        const manualOrders = queuedRef.current;
        const aiOrders = pilotBotRef.current.decideOrders(createSpireBotView(current, 1));
        const manualSources = new Set(manualOrders.map((o) => o.sourceId));
        p1Orders = [...manualOrders, ...aiOrders.filter((o) => !manualSources.has(o.sourceId))];
      } catch (err) {
        appendLogs([err instanceof Error ? err.message : t('自动发兵脚本执行异常', 'Auto-pilot script execution error')]);
        p1Orders = queuedRef.current;
      }
    }

    let p2Orders: Order[] = [];
    try {
      p2Orders = bot.decideOrders(createSpireBotView(current, 2));
    } catch (err) {
      setAuto(false);
      appendLogs([err instanceof Error ? err.message : t('敌方 AI 执行异常', 'Enemy AI execution error')]);
      return;
    }

    const next = stepRoguelikeTurn(current, p1Orders, p2Orders);
    const turnLogs: string[] = [];
    if (p1Orders.length > 0) {
      turnLogs.push(t(`T${next.game.turn} · 蓝方下达 ${p1Orders.length} 条指令`, `T${next.game.turn} · Blue issued ${p1Orders.length} order(s)`));
    }
    for (const p of next.game.planets) {
      if (p.owner !== current.game.planets[p.id]?.owner) {
        turnLogs.push(t(`T${next.game.turn} · ${p.owner === 1 ? '蓝方' : '红方'}占领星球 #${p.id}`, `T${next.game.turn} · ${p.owner === 1 ? 'Blue' : 'Red'} captured Planet #${p.id}`));
      }
    }
    for (const ev of next.events) {
      turnLogs.push(`T${next.game.turn} · ${ev}`);
    }
    appendLogs(turnLogs);

    const mercyEvent = next.events.find((ev) => ev.includes('敌军全线溃散'));
    const eruptingEvent = next.events.find((ev) => ev.includes('超新星爆发'));
    const relicEvent = next.events.find((ev) => ev.includes('殖民返还') || ev.includes('反击协议'));
    const nearSupernova = next.wonders.find(
      (w) => w.type === 'supernova' && w.countdown !== undefined && w.countdown > 0 && w.countdown <= 5
    );
    if (mercyEvent) {
      showBanner(`🏳️ ${mercyEvent}`, 'relic');
    } else if (eruptingEvent) {
      showBanner(`💥 ${eruptingEvent}`, 'warning');
    } else if (nearSupernova) {
      showBanner(
        `⚠️ 超新星奇点 #${nearSupernova.planetId} 将在 ${nearSupernova.countdown} 回合后爆发！`,
        'warning'
      );
    } else if (relicEvent) {
      showBanner(`◆ ${relicEvent}`, 'relic');
    }

    battleRef.current = next;
    queuedRef.current = [];
    setBattle(next);
    setOrders([]);
    setSelected((ids) => new Set([...ids].filter((id) => next.game.planets[id]?.owner === 1)));

    if (next.game.winner !== null) {
      setAuto(false);
      if (next.game.winner === 1) {
        soundEngine.playVictory();
        const progressRes = recordSpireStageWin(current.stage, mode === 'daily');
        setProg(progressRes.state);
        if (onProgress) {
          onProgress(progressRes);
        } else if (progressRes.newlyUnlocked.length > 0) {
          onAchievements?.(progressRes.newlyUnlocked);
        }
        if (mode === 'spire') {
          const user = loadUserProfile();
          const pilotName =
            pilotId === 'manual'
              ? t('手动指挥', 'Manual')
              : customScripts.find((s) => s.id === pilotId)?.label ?? pilotId;
          void submitSpireScore({
            userId: user?.userId,
            token: user?.token,
            nickname: user?.nickname ?? t('星际指挥官', 'Star Commander'),
            floor: current.stage,
            turns: next.game.turn,
            relicCount: run.ownedRelicIds.length,
            pilotName,
          });
          if (run.currentStage < SPIRE_STAGES.length) {
            const draftCount = (effectiveTalents['econ-draft'] ?? 0) >= 1 ? 4 : 3;
            const draft = rollRelicDraft(run.ownedRelicIds, run.seed + run.currentStage * 97, draftCount);
            if (draft.length > 0) {
              setDraftRelics(draft);
            } else {
              const nextRun: SpireRunState = {
                ...run,
                currentStage: run.currentStage + 1,
                completed: false,
                failed: false,
              };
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
  }, [appendLogs, mode, onAchievements, onProgress, pilotId, run, showBanner, t]);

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
    let blockedCount = 0;
    for (const sourceId of new Set(sources)) {
      const p = current.game.planets[sourceId];
      if (sourceId === destinationId || p?.owner !== 1) continue;
      if (getSpireRouteInfo(current, sourceId, destinationId).blocked) {
        blockedCount++;
        continue;
      }
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    if (blockedCount > 0) {
      appendLogs([
        t(
          `🚫 航线被黑洞禁飞区阻断（#${destinationId}），已拦截 ${blockedCount} 条指令`,
          `🚫 Route to #${destinationId} blocked by Black Hole (${blockedCount} order(s) rejected)`
        ),
      ]);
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
    resetBattleUi(initStageBattle(nextStage, nextRun.ownedRelicIds, nextRun.seed + nextStage * 131, undefined, effectiveTalents));
  };

  const rerollDraft = () => {
    if (rerollsLeft <= 0) return;
    const draftCount = (effectiveTalents['econ-draft'] ?? 0) >= 1 ? 4 : 3;
    const nextDraft = rollRelicDraft(
      run.ownedRelicIds,
      run.seed + run.currentStage * 97 + rerollsLeft * 7919,
      draftCount
    );
    setRerollsLeft((n) => Math.max(0, n - 1));
    setDraftRelics(nextDraft);
  };

  const snapshot = useMemo(() => createSnapshot(battle.game), [battle.game]);
  const stageDef = SPIRE_STAGES.find((s) => s.stage === battle.stage) ?? SPIRE_STAGES[0];
  const preset = mode === 'daily' ? daily.preset : stageDef.preset;
  const botInfo = getBotById(battle.botId).info;
  const winner = snapshot.winner;
  const ownedArchetypes = useMemo(() => {
    const set = new Set<string>();
    for (const id of run.ownedRelicIds) {
      const r = getRelicById(id) ?? RELICS.find((item) => item.id === id);
      if (r) set.add(r.archetype);
    }
    return set;
  }, [run.ownedRelicIds]);

  const acts = useMemo(() => {
    const groups: { act: 1 | 2 | 3 | 4 | 5; actTitle: string; stages: SpireStageDef[] }[] = [];
    for (const s of SPIRE_STAGES) {
      let g = groups.find((item) => item.act === s.act);
      if (!g) {
        g = { act: s.act, actTitle: s.actTitle, stages: [] };
        groups.push(g);
      }
      g.stages.push(s);
    }
    return groups;
  }, []);

  return (
    <>
      {/* Mode Toggle + Spire Progress / Daily Banner */}
      <section className="panel setup">
        <div className="roguelike-header">
          <div className="segmented" role="group" aria-label={t('肉鸽模式切换', 'Roguelike Mode')}>
            <button aria-pressed={mode === 'spire'} onClick={() => switchMode('spire')}>
              {t(`🏔️ 星海爬塔 (${SPIRE_STAGES.length}层)`, `🏔️ Cosmic Spire (${SPIRE_STAGES.length}F)`)}
            </button>
            <button aria-pressed={mode === 'daily'} onClick={() => switchMode('daily')}>
              {t('📅 每日挑战 (Daily Seed)', '📅 Daily Challenge')}
            </button>
          </div>
          <div className="controls">
            <BotSelect
              label={t('自动发兵脚本', 'Auto-Pilot Script')}
              value={pilotId}
              onChange={setPilotId}
              customScripts={customScripts}
              manualOptionLabel={t('🖐️ 手动发兵', '🖐️ Manual Control')}
              includeBuiltins={false}
            />
            {mode === 'spire' && (
              <>
                <span className="mono hint">Seed #{run.seed}</span>
                <button type="button" onClick={() => setTalentsOpen(true)}>
                  {t(`🌌 天赋树 (✨ ${prog.starlight ?? 0})`, `🌌 Talents (✨ ${prog.starlight ?? 0})`)}
                </button>
                <button onClick={startNewRun}>{t('↻ 重开爬塔', '↻ New Spire Run')}</button>
              </>
            )}
          </div>
        </div>

        {mode === 'spire' ? (
          <div className="spire-bar">
            <div className="spire-acts" aria-label={t('25层爬塔星图', '25-Floor Spire Map')}>
              {acts.map((actGroup) => {
                const actCleared = run.completed || actGroup.stages.every((s) => s.stage < run.currentStage);
                const actActive = !run.completed && actGroup.stages.some((s) => s.stage === run.currentStage);
                return (
                  <div
                    key={actGroup.act}
                    className={`spire-act-row${actActive ? ' active-act' : ''}${actCleared ? ' cleared-act' : ''}`}
                  >
                    <div className="spire-act-label">
                      <span className="mono">ACT {actGroup.act}</span>
                      <b>{actGroup.actTitle}</b>
                    </div>
                    <div className="spire-act-nodes">
                      {actGroup.stages.map((s) => {
                        const cleared = run.completed || s.stage < run.currentStage;
                        const active = !run.completed && s.stage === run.currentStage;
                        const locked = !cleared && !active;
                        const stageBot = getBotById(s.isBoss ? run.bossBotId : s.botId).info;
                        const startShips = (s as SpireStageDef & { enemyStartingShips?: number }).enemyStartingShips;
                        const statusIcon = cleared ? '✓' : active ? (s.isBoss ? '👑' : '◈') : s.isBoss ? '👑' : '🔒';
                        return (
                          <div
                            key={s.stage}
                            className={`spire-node${active ? ' active' : ''}${cleared ? ' cleared' : ''}${locked ? ' locked' : ''}${s.isBoss ? ' boss' : ''}`}
                            title={`${s.title} · ${stageBot.name} (T${stageBot.level})${startShips !== undefined ? ` · ${startShips} ${t('舰', 'ships')}` : ''} · ${lang === 'en' ? s.algoTagEn : s.algoTag}`}
                          >
                            <div className="spire-node-head">
                              <span className="spire-status-icon" aria-hidden="true">{statusIcon}</span>
                              <span className="mono">F{s.stage}</span>
                            </div>
                            <span className="spire-node-title">{s.isBoss ? `👑 ${stageBot.name}` : stageBot.name}</span>
                            <span className="spire-node-meta mono">
                              T{stageBot.level}{startShips !== undefined ? ` · 🚀${startShips}` : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="relic-strip" aria-label={t('已拥有遗物', 'Owned Relics')}>
              <span className="eyebrow">RELICS ({run.ownedRelicIds.length}):</span>
              {run.ownedRelicIds.length === 0 ? (
                <span className="hint">{t('暂无遗物 — 击败本层敌军即可三选一', 'No relics yet — clear a floor to draft 1 of 3')}</span>
              ) : (
                run.ownedRelicIds.map((id) => {
                  const relic = getRelicById(id) ?? RELICS.find((r) => r.id === id);
                  if (!relic) return null;
                  return (
                    <span
                      key={id}
                      tabIndex={0}
                      className="relic-pill"
                      style={{ borderColor: relic.color, color: relic.color }}
                      title={`${relic.archetypeLabel} · ${relic.description}`}
                    >
                      ◆ {relic.name}
                      <span className="relic-tooltip" role="tooltip">
                        <b style={{ color: relic.color }}>◆ {relic.name}</b>{' '}
                        <small>[{relic.archetypeLabel}]</small>
                        <span>{relic.description}</span>
                      </span>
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
              ⚡ {t('词缀：', 'Mutator: ')}{daily.mutator.name} — {daily.mutator.description}
            </span>
            <span className="relic-pill" style={{ borderColor: '#ff829a', color: '#ff829a' }}>
              👑 Boss：{botInfo.name} (T{botInfo.level})
            </span>
          </div>
        )}
      </section>

      {/* Main Battle Layout */}
      <div className="game-layout">
        <section className="panel battle-panel">
          <div className="battle-title">
            <span className="blue">{t('玩家指挥部', 'Player Command')}</span>
            <b className="mono">
              {mode === 'spire' ? `${stageDef.title} · ` : t('每日挑战 · ', 'Daily · ')}T{snapshot.turn} / {battle.game.maxTurns}
            </b>
            <span className="red">
              {botInfo.name} (T{botInfo.level})
            </span>
          </div>

          {mode === 'spire' && (
            <div className="spire-lore-strip" aria-label={t('星图档案与战术提示', 'Sector Lore & Tactical Tip')}>
              <span className="spire-lore-text">📜 {lang === 'en' ? stageDef.loreEn : stageDef.lore}</span>
              <span className="spire-algo-text">🧮 {t('算法考题：', 'Algo Exam: ')}{lang === 'en' ? stageDef.algoTagEn : stageDef.algoTag}</span>
              <span className="spire-tip-text">💡 {lang === 'en' ? stageDef.tipEn : stageDef.tip}</span>
            </div>
          )}

          {(battle.wonders.length > 0 ||
            battle.topology?.asteroidBelt ||
            battle.topology?.blackHole ||
            battle.topology?.fogOfWar ||
            battle.topology?.fuelRange ||
            battle.topology?.wormholeShiftPeriod ||
            (battle.topology?.hyperspaceLanes.length ?? 0) > 0) && (
            <div className="wonder-banner" aria-label={t('星图奇观与地形', 'Star Wonders & Hazards')}>
              <span className="eyebrow">TOPOLOGY & WONDERS</span>
              {battle.topology?.fogOfWar && (
                <span
                  className="wonder-pill hazard-hyperspace"
                  title={t('仅显示己方星球/舰队雷达半径内的敌方舰队', 'Enemy fleets are only visible inside friendly sensor radius')}
                >
                  🌫️ {t(`战争迷雾 (视野 ${battle.topology.fogOfWar.sensorRadius})`, `Fog of War (R=${battle.topology.fogOfWar.sensorRadius})`)}
                </span>
              )}
              {battle.topology?.fuelRange && (
                <span
                  className="wonder-pill hazard-asteroid"
                  title={t('单次直飞不可超过航程上限（超空间航道不受限制）', 'Single-hop direct flights cannot exceed fuel range (hyperspace lanes bypass this)')}
                >
                  ⛽ {t(`单跳航程 ≤${battle.topology.fuelRange}`, `Fuel Range ≤${battle.topology.fuelRange}`)}
                </span>
              )}
              {(battle.topology?.asteroidBelt?.orbit || battle.topology?.wormholeShiftPeriod) && (
                <span
                  className="wonder-pill hazard-blackhole"
                  title={t('陨石风暴每 10 回合公转、虫洞航道每 20 回合重连', 'Asteroid storm orbits every 10T; wormholes re-pair every 20T')}
                >
                  🌀 {t('动态天体', 'Dynamic Graph')}
                </span>
              )}
              {battle.topology?.asteroidBelt && (
                <span
                  className="wonder-pill hazard-asteroid"
                  title={t('穿过陨石带的舰队航程 +2 回合并损失 10% 战舰', 'Fleets crossing the asteroid belt suffer +2T delay and 10% attrition')}
                >
                  ☄️ {t('陨石带 (+2T / -10%)', 'Asteroid Belt (+2T / -10%)')}
                </span>
              )}
              {(battle.topology?.hyperspaceLanes.length ?? 0) > 0 && (
                <span
                  className="wonder-pill hazard-hyperspace"
                  title={t('连接节点间航程减半（最短 1 回合）', 'Halves flight time between linked planets (min 1T)')}
                >
                  ⚡ {t(`超空间航道 ×${battle.topology!.hyperspaceLanes.length}`, `Hyperspace Lane ×${battle.topology!.hyperspaceLanes.length}`)}
                </span>
              )}
              {battle.topology?.blackHole && (
                <span
                  className="wonder-pill hazard-blackhole"
                  title={t('黑洞事件视界禁止任何直穿航线', 'Event horizon blocks all direct fleet routes')}
                >
                  🕳️ {t('黑洞禁飞区', 'Black Hole No-Fly')}
                </span>
              )}
              {battle.wonders.map((w) => (
                <span key={`${w.planetId}-${w.type}`} className="wonder-pill" title={w.description}>
                  {wonderBadgeText(w)}
                </span>
              ))}
            </div>
          )}

          {battle.topology?.fogOfWar && (() => {
            const intel = computeFogIntel(
              snapshot,
              battle.game.turn > 0 ? createSnapshot(battle.game) : null,
              1,
              battle.topology.fogOfWar.sensorRadius
            );
            return (
              <div className="wonder-banner" aria-label={t('迷雾情报辅助', 'Fog of War Intel')}>
                <span className="eyebrow">FOG INTEL</span>
                <span className="wonder-pill">🛰️ {t(`雷达覆盖敌星 ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`, `Radar ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`)}</span>
                <span className="wonder-pill">👁️ {t(`可见敌舰 ${intel.visibleEnemyFleetsCount} 支 (${intel.visibleEnemyFleetShips} 舰)`, `Visible ${intel.visibleEnemyFleetsCount} (${intel.visibleEnemyFleetShips})`)}</span>
                <span className="wonder-pill">📈 {t(`敌方产能 +${intel.enemyGrowth}/T`, `Enemy Growth +${intel.enemyGrowth}/T`)}</span>
              </div>
            );
          })()}

          <div className="battle-stage">
            <SpaceCanvas
              key={round}
              themeId={themeId}
              fleetSkinId={fleetSkinId}
              planetSkinId={planetSkinId}
              playerColor={playerColor}
              backdropId={backdropId}
              snapshot={snapshot}
              preset={preset}
              turnMs={auto ? 1000 / speed : 300}
              selected={selected}
              orders={orders}
              wonders={battle.wonders}
              topology={battle.topology}
              sendRatio={ratio}
              onSelect={winner === null ? handleSelect : undefined}
              onSend={handleSend}
            />

            {banner && (
              <div key={banner.id} className={`tactical-banner ${banner.tone}`} role="status" aria-live="polite">
                {banner.text}
              </div>
            )}

            {winner !== null && draftRelics === null && (
              <div className="result-overlay">
                <div className="panel">
                  <p className="eyebrow">
                    {mode === 'spire'
                      ? winner === 1 && !run.completed
                        ? `SPIRE FLOOR ${battle.stage} CLEARED · NEXT: F${run.currentStage} / ${SPIRE_STAGES.length}`
                        : `SPIRE STAGE ${run.currentStage} / ${SPIRE_STAGES.length}`
                      : `DAILY CHALLENGE · ${daily.dateKey}`}
                  </p>
                  <h2>
                    {winner === 1
                      ? mode === 'spire' && run.completed
                        ? t('🏆 星海登顶 / SPIRE CLEARED!', '🏆 SPIRE CLEARED!')
                        : t('胜利 / VICTORY', 'VICTORY')
                      : winner === 2
                        ? t('战败 / DEFEAT', 'DEFEAT')
                        : t('平局 / DRAW', 'DRAW')}
                  </h2>
                  <p className="hint">{t('回合数：', 'Turns: ')}T{snapshot.turn}</p>
                  <div className="controls">
                    {mode === 'spire' ? (
                      <>
                        {winner === 1 && !run.completed && (
                          <button className="primary" onClick={enterCurrentStage}>
                            {t(`➡️ 进入第 ${run.currentStage} 层`, `➡️ Advance to Floor ${run.currentStage}`)}
                          </button>
                        )}
                        {winner !== 1 && (
                          <button className="primary" onClick={retryCurrent}>
                            {t('重试本层', 'Retry Floor')}
                          </button>
                        )}
                        <button onClick={startNewRun}>{t('开启新一轮爬塔', 'Start New Run')}</button>
                      </>
                    ) : (
                      <button className="primary" onClick={retryCurrent}>
                        {t('再战今日挑战', 'Retry Daily')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Transport + Commander Skill Bar */}
          <div className="transport controls battle-controls">
            <span className="ratio-label">{t('出兵比例', 'Send')}</span>
            <div className="segmented" aria-label={t('出兵比例', 'Send Ratio')}>
              {RATIOS.map((r, i) => (
                <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)}>
                  {r * 100}% <kbd>{i + 1}</kbd>
                </button>
              ))}
            </div>
            <button className="primary" disabled={winner !== null} onClick={step}>
              {t('下一回合', 'Next Turn')} <kbd>Space</kbd>
            </button>
            <button aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto((a) => !a)}>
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

          <div className="skill-bar" aria-label={t('指挥官技能栏', 'Commander Skills')}>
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
                    title={`${skill.description}（${t(`消耗 ${skill.cost} 能量，冷却 ${skill.cooldown} 回合`, `Cost ${skill.cost} Energy, CD ${skill.cooldown} turns`)}）`}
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
          <p className="eyebrow">TACTICAL FEED / {t('战况', 'STATUS')}</p>
          <div className="battle-metrics">
            <b className="blue">
              {snapshot.stats.p1Ships} {t('舰', 'Ships')} · +{snapshot.stats.p1Growth}
            </b>
            <b className="red">
              {snapshot.stats.p2Ships} {t('舰', 'Ships')} · +{snapshot.stats.p2Growth}
            </b>
          </div>
          <WinRateBar
            p1Label={t('玩家', 'Player')}
            p2Label={botInfo.name}
            p1Ships={snapshot.stats.p1Ships}
            p2Ships={snapshot.stats.p2Ships}
            p1Growth={snapshot.stats.p1Growth}
            p2Growth={snapshot.stats.p2Growth}
            turn={snapshot.turn}
            maxTurns={battle.game.maxTurns}
            winner={winner}
          />
          <p className="hint">
            {t(
              'Q/W/E 释放指挥官技能，1–4 调出兵比例，Space 推进回合。',
              'Q/W/E for Commander Skills, 1–4 for send ratio, Space to advance turn.'
            )}
          </p>
          <p className="mono">
            {t(`已选 ${selected.size} · 已排队 ${orders.length}`, `Selected ${selected.size} · Queued ${orders.length}`)}
          </p>
          <ol className="ticker" aria-label={t('战况与奇观事件', 'Battle & Wonder Events')}>
            {log.length ? log.map((e) => <li key={e.id}>{e.text}</li>) : <li>{t('等待舰队指令。', 'Awaiting fleet orders.')}</li>}
          </ol>
        </aside>
      </div>

      {/* Relic Draft Modal */}
      {draftRelics && draftRelics.length > 0 && (
        <Modal
          title={t(`第 ${run.currentStage} 层胜利 · 遗物选秀 (${draftRelics.length} 选 1)`, `Floor ${run.currentStage} Cleared · Draft a Relic`)}
          onClose={() => pickRelic(draftRelics[0])}
        >
          <div className="controls" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <p className="hint">{t(`选择一件遗物加入你的星海构筑，随后自动进入第 ${run.currentStage + 1} 层。`, `Choose 1 relic to add to your build and advance to Floor ${run.currentStage + 1}.`)}</p>
            {rerollsLeft > 0 && (
              <button type="button" onClick={rerollDraft}>
                {t(`🎲 换一批遗物 (剩余 ${rerollsLeft} 次)`, `🎲 Reroll Relics (${rerollsLeft} left)`)}
              </button>
            )}
          </div>
          <div className="relic-draft-grid">
            {draftRelics.map((relic) => {
              const hasSynergy = ownedArchetypes.has(relic.archetype);
              return (
                <button
                  key={relic.id}
                  className={`relic-draft-card${hasSynergy ? ' synergy' : ''}`}
                  style={{ borderColor: relic.color }}
                  onClick={() => pickRelic(relic)}
                >
                  <div className="relic-card-top">
                    <span className="relic-tag" style={{ borderColor: relic.color, color: relic.color }}>
                      ◆ {relic.archetypeLabel}
                    </span>
                    {hasSynergy && <span className="synergy-badge">{t('✨ 流派连携', '✨ Synergy')}</span>}
                  </div>
                  <strong className="relic-card-title">{relic.name}</strong>
                  <span className="hint">{relic.description}</span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {/* Starlight Talent Tree Modal */}
      {talentsOpen && (
        <Modal
          title={t('🌌 星尘天赋树 · 局外永久成长', '🌌 Starlight Talent Tree')}
          onClose={() => setTalentsOpen(false)}
        >
          <div className="controls" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <span className="mono blue" style={{ fontWeight: 700 }}>
              ✨ {t('可用星尘：', 'Starlight: ')}{prog.starlight ?? 0}
            </span>
            <div className="controls">
              <button
                type="button"
                aria-pressed={Boolean(prog.spirePureMode)}
                onClick={() => setProg(setSpirePureMode(!prog.spirePureMode))}
              >
                {prog.spirePureMode
                  ? t('⚡ 零天赋纯净模式：开', '⚡ Pure 0-Talent Mode: ON')
                  : t('⚡ 零天赋纯净模式：关', '⚡ Pure 0-Talent Mode: OFF')}
              </button>
              <button
                type="button"
                onClick={() => setProg(resetSpireTalents())}
              >
                {t('↺ 重置天赋 (全额返还)', '↺ Reset Talents (100% Refund)')}
              </button>
            </div>
          </div>
          <p className="hint" style={{ marginBottom: 12 }}>
            {t(
              '每次爬塔过关都会自动获得星尘（✨）。升级天赋将在「开启新一轮爬塔 / 进入下一层」时生效；硬核速通玩家可开启零天赋纯净模式。',
              'Earn Starlight (✨) on every Spire floor clear. Talents take effect on your next floor or new run; toggle Pure Mode for 0-talent speedruns.'
            )}
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {(['economy', 'tactics', 'navigation'] as const).map((branch) => {
              const branchNodes = SPIRE_TALENTS.filter((n) => n.branch === branch);
              const branchTitle = lang === 'en' ? branchNodes[0].branchLabelEn : branchNodes[0].branchLabel;
              return (
                <div key={branch} className="panel readout" style={{ display: 'grid', gap: 8 }}>
                  <b className="blue">{branchTitle}</b>
                  {branchNodes.map((node) => {
                    const lv = prog.spireTalents?.[node.id] ?? 0;
                    const maxed = lv >= node.maxLevel;
                    const reqMet = !node.requires || (prog.spireTalents?.[node.requires] ?? 0) >= 1;
                    const reqNode = node.requires ? SPIRE_TALENTS.find((n) => n.id === node.requires) : undefined;
                    const cost = maxed ? 0 : node.costs[lv];
                    const canAfford = !maxed && reqMet && (prog.starlight ?? 0) >= cost;
                    return (
                      <div key={node.id} className="opponent-card" style={{ padding: 10 }}>
                        <div className="opponent-card-head">
                          <b>{lang === 'en' ? node.nameEn : node.name}</b>
                          <span className="uid-badge mono">Lv.{lv}/{node.maxLevel}</span>
                        </div>
                        <p className="hint" style={{ fontSize: '0.76rem', margin: '4px 0 8px' }}>
                          {lang === 'en' ? node.descriptionEn : node.description}
                        </p>
                        {!reqMet && reqNode && (
                          <p className="hint red" style={{ fontSize: '0.72rem', marginBottom: 6 }}>
                            🔒 {t(`需先解锁：${reqNode.name}`, `Requires: ${reqNode.nameEn}`)}
                          </p>
                        )}
                        <button
                          type="button"
                          className={canAfford ? 'primary' : undefined}
                          disabled={!canAfford}
                          onClick={() => {
                            const res = upgradeSpireTalent(node.id as SpireTalentId);
                            if (res.ok) setProg(res.state);
                          }}
                        >
                          {maxed
                            ? t('✓ 已满级', '✓ Maxed')
                            : t(`升级 · ✨ ${cost}`, `Upgrade · ✨ ${cost}`)}
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
}
