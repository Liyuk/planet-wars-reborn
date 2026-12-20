import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadUserProfile } from '../core/auth';
import { getBotById } from '../core/bots';
import { createInitialState, createSnapshot } from '../core/engine';
import { createRng, getMapByPreset } from '../core/mapGenerator';
import {
  loadProgression,
  recordSkillUsed,
  recordSpireStageWin,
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
  MAX_RELIC_LEVEL,
  RELICS,
  SPIRE_STAGES,
  SUPERNOVA_COUNTDOWN,
  applyCommanderSkill,
  computeFogIntel,
  createNewSpireRun,
  createSpireBotView,
  getActiveSynergies,
  getDailyChallenge,
  getEffectiveSkillStats,
  getRelicById,
  getRelicDescription,
  getRelicLevel,
  getRelicLevels,
  getSpireRouteInfo,
  initStageBattle,
  loadHeirloomRelics,
  loadSpireRun,
  resolveStageBotId,
  rollRelicDraft,
  saveHeirloomRelics,
  saveSpireRun,
  selectHeirloomRelics,
  stepRoguelikeTurn,
  type DailyChallenge,
  type PlanetWonder,
  type RelicDef,
  type RoguelikeBattleState,
  type SkillId,
  type SpireRunState,
  type SpireStageDef,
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
  const [run, setRun] = useState<SpireRunState>(
    () => loadSpireRun() ?? createNewSpireRun(Date.now(), loadProgression().highestNgPlus ?? 0)
  );
  const [unlockedNgPlus, setUnlockedNgPlus] = useState(() => loadProgression().highestNgPlus ?? 0);
  const [selectedNgPlus, setSelectedNgPlus] = useState(() => run.ngPlus ?? 0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showAtlas, setShowAtlas] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [skillEffect, setSkillEffect] = useState<{
    id: number;
    type: SkillId;
    targets: Array<{ x: number; y: number; z?: number }>;
  } | null>(null);
  const skillEffectIdRef = useRef(0);
  const skillEffectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (skillEffectTimerRef.current !== null) {
        window.clearTimeout(skillEffectTimerRef.current);
      }
    };
  }, []);

  const formatNgPlusTooltip = (n: number): string => {
    if (n <= 0) {
      return t(
        '标准难度（NG+0）：通关第 30/35 层自动解锁并默认进入 NG+1（继承 2 件最高阶遗物）。',
        'Normal (NG+0): Clear F30/F35 to unlock and auto-default into NG+1 (inherits top 2 relics).'
      );
    }
    const normShips = Math.round(n * 14);
    const bossShips = Math.round((n * 28 + n * n * 4) * 1.3);
    const normGrowth = Math.min(6, Math.ceil(n * 0.6));
    const bossGrowth = Math.min(14, Math.ceil(n * 1.4));
    const bossColonies = Math.min(10, Math.ceil(n / 1.4));
    const neutralPct = Math.round(n * 5);
    const aiFloor = n === 1 ? 'T5+' : n <= 3 ? 'T5–T7+' : 'T7–T9';
    return t(
      `NG+${n}（传家宝继承 + 分段透明强化）：继承 2 件最高阶遗物；随层数递增（F1 温和起步 → F35 拉满）：普通关母星兵力最高 +${normShips}%/产能 +${normGrowth}；Boss 母星兵力最高 +${bossShips}%/产能 +${bossGrowth}/额外殖民星最高 +${bossColonies}（上限 10）；中立星最高 +${neutralPct}%；AI 升格 ${aiFloor}（Boss 必为 T9）。`,
      `NG+${n} (Heirloom + Progressive Transparent): Inherits top 2 relics; scales smoothly from F1→F35: regular home ships up to +${normShips}%/growth +${normGrowth}; Boss home ships up to +${bossShips}%/growth +${bossGrowth}/extra colonies up to +${bossColonies} (cap 10); neutrals up to +${neutralPct}%; AI min ${aiFloor} (Boss T9).`
    );
  };
  const [rerollsLeft, setRerollsLeft] = useState(1);
  const daily = useMemo(() => getDailyChallenge(), []);

  const [battle, setBattle] = useState<RoguelikeBattleState>(() =>
    initStageBattle(run.currentStage, run.ownedRelicIds, run.seed + run.currentStage * 131, undefined, run.ngPlus ?? 0)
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
    if (skillEffectTimerRef.current !== null) {
      window.clearTimeout(skillEffectTimerRef.current);
      skillEffectTimerRef.current = null;
    }
    setSkillEffect(null);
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
          activeRun.ngPlus ?? 0
        )
      );
    } else {
      resetBattleUi(initDailyBattle(daily));
    }
  };

  const startNewRun = (ngOverride?: number, heirloomOverride?: readonly string[]) => {
    const ng = ngOverride ?? selectedNgPlus;
    const inherited =
      ng >= 1
        ? heirloomOverride ??
          (run.completed ? selectHeirloomRelics(run.ownedRelicIds, 2) : loadHeirloomRelics())
        : [];
    const fresh = createNewSpireRun(Date.now(), ng, inherited);
    setRun(fresh);
    setSelectedNgPlus(ng);
    setMode('spire');
    setRerollsLeft(1);
    resetBattleUi(initStageBattle(fresh.currentStage, fresh.ownedRelicIds, fresh.seed + 131, undefined, ng));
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
      initStageBattle(updated.currentStage, updated.ownedRelicIds, updated.seed + updated.currentStage * 131, undefined, updated.ngPlus ?? 0)
    );
  };

  const enterCurrentStage = () => {
    resetBattleUi(
      initStageBattle(run.currentStage, run.ownedRelicIds, run.seed + run.currentStage * 131, undefined, run.ngPlus ?? 0)
    );
  };

  const triggerSkill = useCallback(
    (skillId: SkillId) => {
      const current = battleRef.current;
      if (current.game.winner !== null) return;
      const next = applyCommanderSkill(current, skillId);
      if (next === current) return;

      const planets = current.game.planets;
      const fleetPos = (f: { sourceId: number; destinationId: number; turnsRemaining: number; totalTurns: number }) => {
        const src = planets[f.sourceId];
        const dst = planets[f.destinationId];
        if (!src || !dst) return null;
        const progress = 1 - f.turnsRemaining / Math.max(1, f.totalTurns);
        return {
          x: src.x + (dst.x - src.x) * progress,
          y: src.y + (dst.y - src.y) * progress,
        };
      };

      let targets: Array<{ x: number; y: number; z?: number }> = [];
      if (skillId === 'warp-surge') {
        targets = current.game.fleets
          .filter((f) => f.owner === 1)
          .map(fleetPos)
          .filter((pt): pt is { x: number; y: number } => pt !== null);
        if (targets.length === 0) {
          targets = planets.filter((p) => p.owner === 1).map((p) => ({ x: p.x, y: p.y }));
        }
      } else if (skillId === 'emp-freeze') {
        targets = current.game.fleets
          .filter((f) => f.owner === 2)
          .sort((a, b) => b.ships - a.ships)
          .slice(0, 3)
          .map(fleetPos)
          .filter((pt): pt is { x: number; y: number } => pt !== null);
        if (targets.length === 0) {
          targets = planets.filter((p) => p.owner === 2).map((p) => ({ x: p.x, y: p.y }));
        }
      } else {
        targets = planets
          .filter((p) => p.owner === 1)
          .sort((a, b) => a.ships - b.ships)
          .slice(0, 3)
          .map((p) => ({ x: p.x, y: p.y }));
      }

      if (skillEffectTimerRef.current !== null) {
        window.clearTimeout(skillEffectTimerRef.current);
      }
      setSkillEffect({ id: ++skillEffectIdRef.current, type: skillId, targets });
      skillEffectTimerRef.current = window.setTimeout(() => {
        skillEffectTimerRef.current = null;
        setSkillEffect(null);
      }, 1600);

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
        const progressRes = recordSpireStageWin(current.stage, mode === 'daily', run.ngPlus ?? 0);
        setUnlockedNgPlus(progressRes.state.highestNgPlus ?? 0);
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
            ngPlus: run.ngPlus ?? 0,
            floor: current.stage,
            turns: next.game.turn,
            relicCount: run.ownedRelicIds.length,
            pilotName,
          });
          if (run.currentStage < SPIRE_STAGES.length) {
            const draft = rollRelicDraft(run.ownedRelicIds, run.seed + run.currentStage * 97, 3);
            if (draft.length > 0) {
              setRerollsLeft(1);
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
            const heirlooms = selectHeirloomRelics(run.ownedRelicIds, 2);
            saveHeirloomRelics(heirlooms);
            const nextNg = (run.ngPlus ?? 0) + 1;
            setSelectedNgPlus(nextNg);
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
    resetBattleUi(initStageBattle(nextStage, nextRun.ownedRelicIds, nextRun.seed + nextStage * 131, undefined, nextRun.ngPlus ?? 0));
  };

  const rerollDraft = () => {
    if (rerollsLeft <= 0) return;
    const nextDraft = rollRelicDraft(
      run.ownedRelicIds,
      run.seed + run.currentStage * 97 + rerollsLeft * 7919,
      3
    );
    setRerollsLeft((n) => Math.max(0, n - 1));
    setDraftRelics(nextDraft);
  };

  const snapshot = useMemo(() => createSnapshot(battle.game), [battle.game]);
  const stageDef = SPIRE_STAGES.find((s) => s.stage === battle.stage) ?? SPIRE_STAGES[0];
  const preset = mode === 'daily' ? daily.preset : stageDef.preset;
  const botInfo = getBotById(battle.botId).info;
  const winner = snapshot.winner;
  const relicLevels = useMemo(() => getRelicLevels(run.ownedRelicIds), [run.ownedRelicIds]);
  const ownedRelicEntries = useMemo(
    () =>
      Array.from(relicLevels.entries())
        .map(([id, level]) => {
          const relic = getRelicById(id) ?? RELICS.find((item) => item.id === id);
          return relic ? { relic, level } : null;
        })
        .filter((x): x is { relic: RelicDef; level: number } => x !== null),
    [relicLevels]
  );
  const synergies = useMemo(() => getActiveSynergies(run.ownedRelicIds), [run.ownedRelicIds]);
  const activeSynergies = useMemo(() => synergies.filter((s) => s.points > 0), [synergies]);
  const synergyMap = useMemo(() => new Map(synergies.map((s) => [s.archetype, s])), [synergies]);

  const acts = useMemo(() => {
    const groups: { act: 1 | 2 | 3 | 4 | 5 | 6 | 7; actTitle: string; stages: SpireStageDef[] }[] = [];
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
    <div className="play-root">
      {/* Mode Toggle + Spire Progress / Daily Banner */}
      <section className="panel setup setup-overlay">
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
                {unlockedNgPlus > 0 && (
                  <label
                    className="mono"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    title={formatNgPlusTooltip(selectedNgPlus)}
                  >
                    {t('周目', 'Cycle')}
                    <select
                      value={selectedNgPlus}
                      onChange={(e) => setSelectedNgPlus(Number(e.target.value))}
                      title={formatNgPlusTooltip(selectedNgPlus)}
                    >
                      {Array.from({ length: unlockedNgPlus + 1 }, (_, i) => (
                        <option key={i} value={i}>
                          {i === 0 ? t('NG+0 (标准)', 'NG+0 (Normal)') : `NG+${i}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button type="button" aria-expanded={showAtlas} onClick={() => setShowAtlas(v => !v)}>
                  {showAtlas
                    ? t('▲ 收起星图', '▲ Hide Map')
                    : t(`🗺️ F${run.currentStage}/${SPIRE_STAGES.length} 星图`, `🗺️ F${run.currentStage}/${SPIRE_STAGES.length} Map`)}
                </button>
                <span className="mono hint">{t(`遗物 ${ownedRelicEntries.length}`, `Relics ${ownedRelicEntries.length}`)}</span>
                <button type="button" onClick={() => setGuideOpen(true)}>
                  {t('📖 玩法与 API 百科', '📖 Rules & API Guide')}
                </button>
                <button onClick={() => startNewRun()}>{t('↻ 重开爬塔', '↻ New Spire Run')}</button>
              </>
            )}
          </div>
        </div>

        {mode === 'spire' && showAtlas && (
          <div className="atlas-drawer">
          <div className="spire-bar">
            <div className="spire-acts" aria-label={t('35层爬塔星图', '35-Floor Spire Map')}>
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
                        const resolvedBotId = resolveStageBotId(s, run.ngPlus ?? 0, run.seed + s.stage * 131, run.bossBotId);
                        const stageBot = getBotById(resolvedBotId).info;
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
              <span className="eyebrow">RELICS ({ownedRelicEntries.length}/{RELICS.length}):</span>
              {ownedRelicEntries.length === 0 ? (
                <span className="hint">{t('暂无遗物 — 击败本层敌军即可三选一（可重复升级至 Lv.3）', 'No relics yet — clear a floor to draft 1 of 3 (upgradeable to Lv.3)')}</span>
              ) : (
                ownedRelicEntries.map(({ relic, level }) => {
                  const desc = getRelicDescription(relic, level);
                  return (
                    <span
                      key={relic.id}
                      tabIndex={0}
                      className={`relic-pill${level >= MAX_RELIC_LEVEL ? ' maxed' : ''}`}
                      style={{ borderColor: relic.color, color: relic.color }}
                      title={`${relic.archetypeLabel} · Lv.${level}/${MAX_RELIC_LEVEL} · ${desc}`}
                    >
                      ◆ {relic.name} <small className="mono">Lv.{level}{level >= MAX_RELIC_LEVEL ? ' MAX' : ''}</small>
                      <span className="relic-tooltip" role="tooltip">
                        <b style={{ color: relic.color }}>◆ {relic.name} (Lv.{level}/{MAX_RELIC_LEVEL})</b>{' '}
                        <small>[{relic.archetypeLabel}]</small>
                        <span>{desc}</span>
                      </span>
                    </span>
                  );
                })
              )}
            </div>
            {activeSynergies.length > 0 && (
              <div className="relic-strip" aria-label={t('流派羁绊', 'Archetype Synergies')}>
                <span className="eyebrow">SYNERGY:</span>
                {activeSynergies.map((syn) => (
                  <span
                    key={syn.archetype}
                    tabIndex={0}
                    className={`relic-pill${syn.tier >= 1 ? ' synergy-active' : ''}`}
                    style={{
                      borderColor: syn.tier >= 1 ? syn.color : 'rgba(148,163,184,0.45)',
                      color: syn.tier >= 1 ? syn.color : '#94a3b8',
                    }}
                  >
                    {syn.tier === 2 ? '🔥 ' : syn.tier === 1 ? '✨ ' : ''}
                    {syn.label} <small className="mono">{syn.points}/4</small>
                    <span className="relic-tooltip" role="tooltip">
                      <b style={{ color: syn.color }}>{syn.label} ({syn.points}/4)</b>
                      <span style={{ opacity: syn.tier >= 1 ? 1 : 0.6 }}>{syn.tier1Desc}</span>
                      <span style={{ opacity: syn.tier >= 2 ? 1 : 0.6 }}>{syn.tier2Desc}</span>
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>
          </div>
        )}
        {mode === 'daily' && (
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
      <div className="game-layout client-battle">
        <section className="panel battle-panel">
          <div className="battle-float-top">
          <div className="battle-title">
            <span className="blue">{t('玩家指挥部', 'Player Command')}</span>
            <b className="mono">
              {mode === 'spire' ? `${stageDef.title} · ` : t('每日挑战 · ', 'Daily · ')}T{snapshot.turn} / {battle.game.maxTurns}
            </b>
            <span className="red">
              {botInfo.name} (T{botInfo.level})
            </span>
          </div>
          <div className="battle-float-metrics">
            <b className="blue">{snapshot.stats.p1Ships} {t('舰', 'Ships')} · +{snapshot.stats.p1Growth}</b>
            <span className="mono">VS</span>
            <b className="red">{snapshot.stats.p2Ships} {t('舰', 'Ships')} · +{snapshot.stats.p2Growth}</b>
          </div>
          </div>

          <div className="battle-float-side">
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
              {(run.ngPlus ?? 0) > 0 && (
                <span
                  className="wonder-pill"
                  style={{ borderColor: '#f43f5e', color: '#fda4af' }}
                  title={formatNgPlusTooltip(run.ngPlus ?? 0)}
                >
                  🔥 NG+{run.ngPlus}
                </span>
              )}
              {stageDef.challengeTagZh && (
                <span className="wonder-pill" style={{ borderColor: '#facc15', color: '#fde047' }}>
                  {lang === 'en' ? stageDef.challengeTagEn : stageDef.challengeTagZh}
                </span>
              )}
              {battle.bountyPlanetIds && battle.bountyPlanetIds.length > 0 && (
                <span className="wonder-pill" style={{ borderColor: '#facc15', color: '#fde047' }}>
                  🏆 {t(`赏金星 #${battle.bountyPlanetIds.join(' #')}`, `Bounty #${battle.bountyPlanetIds.join(' #')}`)}
                </span>
              )}
              {battle.maxOrdersPerTurn !== undefined && (
                <span className="wonder-pill" style={{ borderColor: '#fb923c', color: '#fdba74' }}>
                  📡 {t(`指令上限 ${battle.maxOrdersPerTurn}/T`, `Order Cap ${battle.maxOrdersPerTurn}/T`)}
                </span>
              )}
              {battle.planetShipCap !== undefined && (
                <span className="wonder-pill" style={{ borderColor: '#f472b6', color: '#f9a8d4' }}>
                  ⚠️ {t(`过载停产 ${battle.planetShipCap}`, `Ship Cap ${battle.planetShipCap}`)}
                </span>
              )}
              {battle.solarFlarePeriod !== undefined && (
                <span className="wonder-pill" style={{ borderColor: '#ef4444', color: '#fca5a5' }}>
                  ☀️ {t(`耀斑 ${battle.solarFlarePeriod - (snapshot.turn % battle.solarFlarePeriod)}T`, `Flare ${battle.solarFlarePeriod - (snapshot.turn % battle.solarFlarePeriod)}T`)}
                </span>
              )}
              {battle.neutralAwakenPeriod !== undefined && (
                <span className="wonder-pill" style={{ borderColor: '#2dd4bf', color: '#5eead4' }}>
                  🛡️ {t(`苏醒 ${battle.neutralAwakenPeriod - (snapshot.turn % battle.neutralAwakenPeriod)}T`, `Awaken ${battle.neutralAwakenPeriod - (snapshot.turn % battle.neutralAwakenPeriod)}T`)}
                </span>
              )}
              {battle.game.fleetIntercept && (
                <span className="wonder-pill" style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}>
                  {t('✈️ 空战截击', '✈️ Fleet Intercept')}
                </span>
              )}
              {battle.game.space3d && (
                <span className="wonder-pill" style={{ borderColor: '#a78bfa', color: '#c4b5fd' }}>
                  {t('🌐 真 3D 空间', '🌐 True 3D Space')}
                </span>
              )}
            </div>
          )}

          {battle.topology?.fogOfWar && (() => {
            const intel = computeFogIntel(
              snapshot,
              battle.game.turn > 0 ? createSnapshot(battle.game) : null,
              1,
              battle.topology.fogOfWar.sensorRadius,
              battle.topology.fogOfWar.jammingClouds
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
          </div>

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
              skillEffect={skillEffect}
              onSelect={winner === null ? handleSelect : undefined}
              onSend={handleSend}
            />

            {skillEffect && (
              <div key={skillEffect.id} className={`skill-flash ${skillEffect.type}`} aria-hidden="true" />
            )}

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
                  {mode === 'spire' && run.completed && (() => {
                    const previewIds = selectHeirloomRelics(run.ownedRelicIds, 2);
                    const previewLevels = getRelicLevels(previewIds);
                    if (previewLevels.size === 0) return null;
                    return (
                      <p className="hint" style={{ marginTop: 4 }}>
                        {t('🏺 传家宝将继承：', '🏺 Heirlooms to carry over: ')}
                        {[...previewLevels.entries()]
                          .map(([id, lv]) => {
                            const r = getRelicById(id);
                            return r ? `${r.name} Lv.${lv}` : id;
                          })
                          .join(' · ')}
                      </p>
                    );
                  })()}
                  <div className="controls">
                    {mode === 'spire' ? (
                      <>
                        {winner === 1 && !run.completed && (
                          <button className="primary" onClick={enterCurrentStage}>
                            {t(`➡️ 进入第 ${run.currentStage} 层`, `➡️ Advance to Floor ${run.currentStage}`)}
                          </button>
                        )}
                        {winner === 1 && run.completed && (() => {
                          const nextNg = (run.ngPlus ?? 0) + 1;
                          const heirloomIds = selectHeirloomRelics(run.ownedRelicIds, 2);
                          return (
                            <button className="primary" onClick={() => startNewRun(nextNg, heirloomIds)}>
                              {t(`🔥 进入 NG+${nextNg} 周目（继承传家宝）`, `🔥 Start NG+${nextNg} (Keep Heirlooms)`)}
                            </button>
                          );
                        })()}
                        {winner !== 1 && (
                          <button className="primary" onClick={retryCurrent}>
                            {t('重试本层', 'Retry Floor')}
                          </button>
                        )}
                        <button onClick={() => startNewRun()}>{t('开启新一轮爬塔', 'Start New Run')}</button>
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

          <div className="battle-float-dock">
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
                const { cost, cooldown } = getEffectiveSkillStats(battle, skill.id);
                const disabled = winner !== null || battle.energy < cost || cd > 0;
                return (
                  <span key={skill.id} className="skill-btn-wrap">
                    <button
                      className="skill-btn"
                      disabled={disabled}
                      onClick={() => triggerSkill(skill.id)}
                    >
                      <span>
                        {skill.name} <kbd>{skill.hotkey}</kbd>
                      </span>
                      <span className="mono skill-meta">
                        ⚡{cost}
                        {cd > 0 ? ` · CD ${cd}` : ''}
                      </span>
                    </button>
                    <span className="skill-tooltip" role="tooltip">
                      <strong>
                        {skill.name} <kbd>{skill.hotkey}</kbd>
                      </strong>
                      <span>{skill.description}</span>
                      <small>
                        {t(`消耗 ${cost} 能量 · 冷却 ${cooldown} 回合`, `Cost ${cost} Energy · CD ${cooldown} turns`)}
                        {cd > 0 ? t(`（剩余冷却 ${cd} 回合）`, ` (${cd} turns left)`) : ''}
                      </small>
                    </span>
                  </span>
                );
              })}
            </div>
          </div>
          </div>
          <button type="button" className="feed-toggle" aria-expanded={feedOpen} onClick={() => setFeedOpen(v => !v)}>
            {feedOpen ? t('✕ 收起', '✕ Hide') : t('📋 战况', '📋 Feed')}
          </button>
          {feedOpen && <aside className="panel readout feed-drawer">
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
        </aside>}
        </section>
      </div>

      {/* Relic Draft Modal */}
      {draftRelics && draftRelics.length > 0 && (
        <Modal
          title={t(`第 ${run.currentStage} 层胜利 · 遗物选秀 (${draftRelics.length} 选 1)`, `Floor ${run.currentStage} Cleared · Draft a Relic`)}
          onClose={() => pickRelic(draftRelics[0])}
        >
          <div className="controls" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <p className="hint">{t(`选择新遗物或将已有遗物升级至更高阶（最高 Lv.${MAX_RELIC_LEVEL}），随后进入第 ${run.currentStage + 1} 层。`, `Pick a new relic or upgrade an owned relic (up to Lv.${MAX_RELIC_LEVEL}) to advance to Floor ${run.currentStage + 1}.`)}</p>
            {rerollsLeft > 0 && (
              <button type="button" onClick={rerollDraft}>
                {t(`🎲 免费换一批 (${rerollsLeft})`, `🎲 Free Reroll (${rerollsLeft})`)}
              </button>
            )}
          </div>
          <div className="relic-draft-grid">
            {draftRelics.map((relic) => {
              const currentLv = getRelicLevel(run.ownedRelicIds, relic.id);
              const nextLv = Math.min(MAX_RELIC_LEVEL, currentLv + 1);
              const isUpgrade = currentLv >= 1;
              const syn = synergyMap.get(relic.archetype);
              const currentPts = syn?.points ?? 0;
              const nextPts = currentPts + 1;
              const unlocksTier =
                currentPts < 4 && nextPts >= 4 ? 2 : currentPts < 2 && nextPts >= 2 ? 1 : 0;
              const hasSynergy = currentPts > 0;
              return (
                <button
                  key={relic.id}
                  className={`relic-draft-card${isUpgrade ? ' upgrade' : hasSynergy ? ' synergy' : ''}`}
                  style={{ borderColor: relic.color }}
                  onClick={() => pickRelic(relic)}
                >
                  <div className="relic-card-top">
                    <span className="relic-tag" style={{ borderColor: relic.color, color: relic.color }}>
                      ◆ {relic.archetypeLabel}
                    </span>
                    <span className={`relic-level-badge mono${isUpgrade ? ' is-upgrade' : ''}`}>
                      {isUpgrade ? `⬆️ Lv.${currentLv} → Lv.${nextLv}` : '✨ NEW · Lv.1'}
                    </span>
                  </div>
                  <strong className="relic-card-title">{relic.name}</strong>
                  <span className="hint">{getRelicDescription(relic, nextLv)}</span>
                  {isUpgrade && (
                    <span className="hint" style={{ fontSize: '0.72rem', opacity: 0.72 }}>
                      {t(`当前 Lv.${currentLv}：`, `Current Lv.${currentLv}: `)}{getRelicDescription(relic, currentLv)}
                    </span>
                  )}
                  {unlocksTier === 2 ? (
                    <span className="synergy-badge">{t(`🔥 激活 4 级羁绊 · ${relic.archetypeLabel}`, `🔥 Unlocks 4pt ${relic.archetypeLabel}`)}</span>
                  ) : unlocksTier === 1 ? (
                    <span className="synergy-badge">{t(`🔥 激活 2 级羁绊 · ${relic.archetypeLabel}`, `🔥 Unlocks 2pt ${relic.archetypeLabel}`)}</span>
                  ) : hasSynergy ? (
                    <span className="synergy-badge">{t(`✨ 羁绊 ${currentPts} → ${nextPts}/4`, `✨ Synergy ${currentPts} → ${nextPts}/4`)}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
      {/* Rules & API Guide Modal */}
      {guideOpen && (
        <Modal
          title={t('📖 星海爬塔玩法与 API 百科 (Act I–VII · 35 层)', '📖 Spire Rules & view.rules API Guide (Acts I–VII · 35F)')}
          onClose={() => setGuideOpen(false)}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, fontSize: '0.88rem', width: '100%' }}>
            <div className="opponent-card" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
              <b>{t('🗺️ 七幕进阶路线（F1–F35 + 无限 NG+）', '🗺️ 7-Act Progression (F1–F35 + Infinite NG+)')}</b>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.65 }}>
                <li><b>ACT I–II (F1–F10)</b>：{t('经典规则与 2010 基准 AI，学习贪心、ROI、防守与时间线。', 'Classic rules & 2010 baselines: greedy, ROI, defense, timeline.')}</li>
                <li><b>ACT III–IV (F11–F20)</b>：{t('陨石带、超空间航道、黑洞禁飞区（通过 view.distance(a,b) 透明暴露）。', 'Asteroid belt, hyperspace lanes, black holes (exposed via view.distance).')}</li>
                <li><b>ACT V (F21–F25)</b>：{t('A+B 战争迷雾（暗幕 + 随机干扰星云）、单跳燃料上限、动态漂移风暴与虫洞。', 'A+B Fog of War (shroud + jamming nebulae), fuel range, drifting storm & wormholes.')}</li>
                <li><b>ACT VI (F26–F30)</b>：{t('宏大星域（36→52 颗星球）、敌方双/三星夹击、中央 8–10 产核心星、120T 闪电战。', 'Mega-Galaxy (36→52 planets), enemy twin/triple cores, 8–10 growth center, 120T blitz.')}</li>
                <li><b>ACT VII (F31–F35)</b>：{t('法则重构：赏金星、电磁静默（限指令条数）、过载停产、太阳耀斑与中立苏醒（全部通过 view.rules 透明暴露！）。', 'Lawbreaker: Bounty planets, EM Silence order cap, ship cap, solar flare & neutral awakening (all exposed via view.rules!).')}</li>
                <li><b>v2.1 立体法则</b>：{t('✈️ 空战截击（rules.fleetIntercept）：同航线对向舰队在中段迎面互毁；🌐 真 3D 空间（rules.space3d）：星球具备 Z 轴立体高度（planet.z），影响真实飞行回合。', '✈️ Fleet Intercept (rules.fleetIntercept): opposing fleets on the same lane clash mid-flight; 🌐 True 3D Space (rules.space3d): planets carry Z-axis elevation (planet.z) altering flight turns.')}</li>
              </ul>
            </div>
            <div className="opponent-card" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
              <b>{t('🔌 脚本 API（100% 兼容旧脚本，新字段均为可选）', '🔌 Bot API (100% Backward Compatible)')}</b>
              <pre className="mono" style={{ marginTop: 8, padding: 10, borderRadius: 8, background: 'rgba(2,6,23,0.75)', maxWidth: '100%', boxSizing: 'border-box', overflowX: 'auto', fontSize: '0.76rem' }}>{`function decideOrders(state) {
  const rules = state.rules || {};
  const bounties = new Set(rules.bountyPlanetIds || []); // F31/34/35
  const cap = rules.planetShipCap || Infinity;           // F33/35
  const maxOrders = rules.maxOrdersPerTurn || 50;        // F32/34/35
  const flareSoon = (rules.solarFlareInTurns ?? 99) <= 2;

  const orders = [];
  for (const src of state.myPlanets) {
    if (src.ships < 12) continue;
    const target = state.notMyPlanets
      .filter(p => Number.isFinite(state.distance(src.id, p.id)))
      .sort((a, b) => {
        const ab = bounties.has(a.id) ? 5 : 1;
        const bb = bounties.has(b.id) ? 5 : 1;
        const scoreA = (a.growthRate * ab) / (state.distance(src.id, a.id) + 1);
        const scoreB = (b.growthRate * bb) / (state.distance(src.id, b.id) + 1);
        return scoreB - scoreA;
      })[0];
    if (!target) continue;
    const ratio = (src.ships >= cap * 0.85 || flareSoon) ? 0.8 : 0.55;
    orders.push({
      sourceId: src.id,
      destinationId: target.id,
      ships: Math.floor(src.ships * ratio),
    });
  }
  return orders.slice(0, maxOrders);
}`}</pre>
            </div>
            <div className="opponent-card" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
              <b>{t('🎲 八大遗物流派（32 件可升级至 Lv.3）', '🎲 8 Relic Archetypes (32 Upgradeable Relics)')}</b>
              <p className="hint" style={{ marginTop: 6 }}>
                {t(
                  '曲速流 · 经济流 · 堡垒流 · 狙击流 · 航道流 · 指挥官流 · 蜂群流 · 奇点流。每流派 4 件遗物，三选一可重复升级 Lv.1→Lv.3，等级总和达 2 / 4 激活强力羁绊！',
                  'Warp · Economy · Fortress · Sniper · Navigator · Commander · Swarm · Singularity. 4 relics each, upgradeable Lv.1→Lv.3 with 2pt/4pt synergies.'
                )}
              </p>
            </div>
            <div className="opponent-card" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
              <b>{t('🔥 无限周目（NG+）传家宝继承 & 分段敌军强化（100% 透明）', '🔥 Infinite NG+ Heirlooms & Progressive Escalation (100% Transparent)')}</b>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.65 }}>
                <li>{t('默认进阶与传家宝：通关 F30/F35 后默认进入下一周目（NG+1、NG+2…），并继承上一轮等级最高的 2 件核心遗物（保留 Lv.1–3 等级）。', 'Auto NG+ & Heirlooms: Clearing F30/F35 defaults you to the next NG+ cycle and carries over your top 2 highest-level relics (preserving Lv.1–3).')}</li>
                <li>{t('分段递增系数（避免 F1 劝退）：强化强度随层数从 F1 的 0.35× 线性递增至 F35 的 1.0×；F1–F10 普通关不额外增加开局殖民星。', 'Stage-progressive scaling: Intensity ramps smoothly from 0.35× on F1 to 1.0× on F35; F1–F10 regular floors add no extra enemy colonies.')}</li>
                <li>{t('Boss 关强化（终局真正高墙）：母星兵力随周目二次递增、产能最高 +14；额外殖民星最高扩展至 10 颗包围网（打破旧 3 星上限）；殖民星兵力与产能同步上调。', 'Boss floors: Homeworld ships scale quadratically with cycle, growth up to +14; extra starting colonies scale up to 10 (breaking the old 3-colony cap).')}</li>
                <li>{t('中立星与 AI 升格：中立守军随层数微幅增厚；F1–F10 温和升格（NG+1–3 保底 T5+，NG+4+ 保底 T7+），F11+ 全塔加速升格至 T9；所有 Boss 必为 T9。', 'Neutrals & AI promotion: Neutral garrisons thicken gently; F1–F10 promote softly (T5+ → T7+), F11+ ramp up to T9; Bosses are always T9.')}</li>
                <li>{t('透明原则：无任何隐藏免伤或加攻乘区，所有敌方兵力、殖民星与产能均直接在 view.planets 中可见。', 'Transparency: zero hidden damage/defense multipliers — all enemy ships, colonies & growth rates are visible directly in view.planets.')}</li>
              </ul>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
