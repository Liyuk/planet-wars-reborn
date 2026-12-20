import { useCallback, useEffect, useRef, useState } from 'react';
import { getBotById } from '../core/bots';
import {
  buildChallengeBattleState,
  CHALLENGE_LIMITS,
  encodeChallengeHash,
  normalizeChallengeConfig,
  type CustomChallengeConfig,
} from '../core/challenge';
import { createSnapshot } from '../core/engine';
import {
  createSpireBotView,
  getSpireRouteInfo,
  stepRoguelikeTurn,
  type HazardMode,
  type RoguelikeBattleState,
} from '../core/roguelike';
import type { Order, TurnSnapshot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import { BotSelect, MapFields } from './Controls';
import type { Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';
import { newSeed, type Preset } from './gameSetup';

interface Draft {
  title: string;
  note: string;
  preset: Preset;
  seed: number;
  hazardMode: HazardMode;
  botId: string;
  enemyStartingShips: number;
  enemyExtraColonies: number;
  maxTurns: number;
  bountyPlanets: number;
  maxOrdersPerTurn: number;
  planetShipCap: number;
  solarFlarePeriod: number;
  neutralAwakenPeriod: number;
  fleetIntercept: boolean;
  space3d: boolean;
}

const ratios = [0.25, 0.5, 0.75, 1];

function draftFrom(cfg?: CustomChallengeConfig): Draft {
  return {
    title: cfg?.title ?? '自定义挑战',
    note: cfg?.note ?? '',
    preset: cfg?.preset ?? 'random',
    seed: cfg?.seed ?? 2010,
    hazardMode: cfg?.hazardMode ?? 'none',
    botId: cfg?.botId ?? 'strategist',
    enemyStartingShips: cfg?.enemyStartingShips ?? 100,
    enemyExtraColonies: cfg?.enemyExtraColonies ?? 0,
    maxTurns: cfg?.maxTurns ?? 200,
    bountyPlanets: cfg?.bountyPlanets ?? 0,
    maxOrdersPerTurn: cfg?.maxOrdersPerTurn ?? 0,
    planetShipCap: cfg?.planetShipCap ?? 0,
    solarFlarePeriod: cfg?.solarFlarePeriod ?? 0,
    neutralAwakenPeriod: cfg?.neutralAwakenPeriod ?? 0,
    fleetIntercept: Boolean(cfg?.fleetIntercept),
    space3d: Boolean(cfg?.space3d),
  };
}

function configFromDraft(draft: Draft): CustomChallengeConfig {
  return normalizeChallengeConfig({
    v: 1,
    title: draft.title,
    note: draft.note,
    preset: draft.preset,
    seed: draft.seed,
    hazardMode: draft.hazardMode,
    botId: draft.botId,
    enemyStartingShips: draft.enemyStartingShips,
    enemyExtraColonies: draft.enemyExtraColonies,
    maxTurns: draft.maxTurns,
    bountyPlanets: draft.bountyPlanets || undefined,
    maxOrdersPerTurn: draft.maxOrdersPerTurn || undefined,
    planetShipCap: draft.planetShipCap || undefined,
    solarFlarePeriod: draft.solarFlarePeriod || undefined,
    neutralAwakenPeriod: draft.neutralAwakenPeriod || undefined,
    fleetIntercept: draft.fleetIntercept || undefined,
    space3d: draft.space3d || undefined,
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ChallengeView({
  cosmetics,
  initialChallenge,
}: {
  cosmetics: Cosmetics;
  initialChallenge?: CustomChallengeConfig;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(initialChallenge));
  const [config, setConfig] = useState<CustomChallengeConfig | null>(initialChallenge ?? null);
  const [battle, setBattle] = useState<RoguelikeBattleState | null>(() =>
    initialChallenge ? buildChallengeBattleState(initialChallenge) : null
  );
  const [snapshot, setSnapshot] = useState<TurnSnapshot | null>(() =>
    initialChallenge ? createSnapshot(buildChallengeBattleState(initialChallenge).game) : null
  );
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.2);
  const [copied, setCopied] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const queued = useRef<Order[]>([]);
  const battleRef = useRef(battle);
  battleRef.current = battle;

  const launch = useCallback((nextDraft: Draft) => {
    const next = configFromDraft(nextDraft);
    const state = buildChallengeBattleState(next);
    queued.current = [];
    setConfig(next);
    setBattle(state);
    setSnapshot(createSnapshot(state.game));
    setOrders([]);
    setSelected(new Set());
    setAuto(false);
    setLog([t(`挑战「${next.title}」已部署。`, `Challenge “${next.title}” deployed.`)]);
  }, [t]);

  const share = async () => {
    const next = configFromDraft(draft);
    const hash = encodeChallengeHash(next);
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
    const ok = await copyText(url);
    setCopied(ok);
    setDraft(draftFrom(next));
  };

  const step = useCallback(() => {
    const current = battleRef.current;
    if (!current || current.game.winner !== null) return;
    const bot = getBotById(current.botId);
    let p2: Order[] = [];
    try {
      p2 = bot.decideOrders(createSpireBotView(current, 2));
    } catch (err) {
      setAuto(false);
      setLog((lines) => [err instanceof Error ? err.message : t('对手脚本失败。', 'Opponent script failed.'), ...lines].slice(0, 12));
      return;
    }
    const next = stepRoguelikeTurn(current, queued.current, p2);
    queued.current = [];
    setOrders([]);
    setBattle(next);
    setSnapshot(createSnapshot(next.game));
    if (next.events.length) setLog((lines) => [...next.events, ...lines].slice(0, 12));
    setSelected((ids) => new Set([...ids].filter((id) => next.game.planets[id]?.owner === 1)));
    if (next.game.winner === 1) soundEngine.playVictory();
    else if (next.game.winner === 2) soundEngine.playDefeat();
  }, [t]);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(step, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [auto, speed, step]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.repeat || ev.altKey || ev.metaKey || ev.ctrlKey || !battleRef.current || document.querySelector('dialog[open]')) return;
      if (ev.target instanceof HTMLElement && ev.target.closest('input,textarea,select,[contenteditable]')) return;
      if (/^[1-4]$/.test(ev.key)) setRatio(ratios[Number(ev.key) - 1]);
      else if (ev.code === 'Space') {
        ev.preventDefault();
        step();
      } else if (ev.key === 'Escape') {
        queued.current = [];
        setOrders([]);
        setSelected(new Set());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  const send = (sources: readonly number[], destinationId: number, sendRatio: number) => {
    const current = battleRef.current;
    if (!current || current.game.winner !== null) return;
    const next = [...queued.current];
    for (const sourceId of new Set(sources)) {
      const planet = current.game.planets[sourceId];
      if (!planet || planet.owner !== 1 || sourceId === destinationId) continue;
      if (current.topology) {
        const route = getSpireRouteInfo(current, sourceId, destinationId);
        if (route.blocked) {
          setLog((lines) => [t(`航线受阻：#${sourceId} → #${destinationId}`, `Route blocked: #${sourceId} → #${destinationId}`), ...lines].slice(0, 12));
          continue;
        }
      }
      const reserved = next.reduce((sum, order) => sum + (order.sourceId === sourceId ? order.ships : 0), 0);
      const ships = Math.floor((planet.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queued.current = next;
    setOrders(next);
  };

  const patch = (partial: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...partial }));
  const active = config ?? configFromDraft(draft);
  const lawChips = [
    active.bountyPlanets ? t(`赏金 ×${active.bountyPlanets}`, `Bounty ×${active.bountyPlanets}`) : '',
    active.maxOrdersPerTurn ? t(`指令上限 ${active.maxOrdersPerTurn}`, `Max orders ${active.maxOrdersPerTurn}`) : '',
    active.planetShipCap ? t(`停产 ${active.planetShipCap}`, `Cap ${active.planetShipCap}`) : '',
    active.solarFlarePeriod ? t(`耀斑 ${active.solarFlarePeriod}T`, `Flare ${active.solarFlarePeriod}T`) : '',
    active.neutralAwakenPeriod ? t(`苏醒 ${active.neutralAwakenPeriod}T`, `Awaken ${active.neutralAwakenPeriod}T`) : '',
    active.fleetIntercept ? t('✈️ 空战截击', '✈️ Fleet Intercept') : '',
    active.space3d ? t('🌐 真 3D 坐标', '🌐 True 3D') : '',
  ].filter(Boolean);

  if (!battle || !snapshot || !config) {
    return (
      <section className="panel" style={{ display: 'grid', gap: 12 }}>
        <div>
          <p className="eyebrow">CUSTOM CHALLENGE</p>
          <h2>{t('自定义挑战', 'Custom Challenge')}</h2>
          <p className="hint">{t('配置星图、地形、对手与 Act VII 法则，复制 #challenge= 链接即可开战。', 'Set the map, terrain, opponent, and Act VII laws, then share a #challenge= link that launches straight into battle.')}</p>
        </div>
        <div className="controls" style={{ flexWrap: 'wrap' }}>
          <label>{t('标题', 'Title')}
            <input maxLength={CHALLENGE_LIMITS.title} value={draft.title} onChange={(ev) => patch({ title: ev.target.value })} />
          </label>
          <label>{t('备注', 'Note')}
            <input maxLength={CHALLENGE_LIMITS.note} value={draft.note} onChange={(ev) => patch({ note: ev.target.value })} />
          </label>
          <BotSelect label={t('对手 Bot', 'Opponent')} value={draft.botId} onChange={(botId) => patch({ botId })} />
          <MapFields
            preset={draft.preset}
            seed={draft.seed}
            setPreset={(preset) => patch({ preset })}
            setSeed={(seed) => patch({ seed })}
            onRandom={(seed) => patch({ preset: 'random', seed })}
          />
          <label>{t('地形', 'Terrain')}
            <select value={draft.hazardMode} onChange={(ev) => patch({ hazardMode: ev.target.value as HazardMode })}>
              <option value="none">{t('经典', 'Classic')}</option>
              <option value="asteroid">{t('陨石带', 'Asteroid')}</option>
              <option value="blackhole">{t('黑洞', 'Black Hole')}</option>
              <option value="fog">{t('战争迷雾', 'Fog of War')}</option>
            </select>
          </label>
          <label>{t('敌方母星兵力', 'Enemy home ships')}
            <input type="number" min={CHALLENGE_LIMITS.shipsMin} max={CHALLENGE_LIMITS.shipsMax} value={draft.enemyStartingShips} onChange={(ev) => patch({ enemyStartingShips: Number.isFinite(ev.target.valueAsNumber) ? ev.target.valueAsNumber : 0 })} />
          </label>
          <label>{t('敌方额外殖民', 'Enemy colonies')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.coloniesMax} value={draft.enemyExtraColonies} onChange={(ev) => patch({ enemyExtraColonies: Number.isFinite(ev.target.valueAsNumber) ? ev.target.valueAsNumber : 0 })} />
          </label>
          <label>{t('回合上限', 'Turn limit')}
            <input type="number" min={CHALLENGE_LIMITS.turnsMin} max={CHALLENGE_LIMITS.turnsMax} value={draft.maxTurns} onChange={(ev) => patch({ maxTurns: Number.isFinite(ev.target.valueAsNumber) ? ev.target.valueAsNumber : 0 })} />
          </label>
        </div>
        <div className="challenge-brief" style={{ display: 'flex' }}>
          <label>{t('赏金星', 'Bounty')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.bountyMax} value={draft.bountyPlanets} onChange={(ev) => patch({ bountyPlanets: ev.target.valueAsNumber || 0 })} />
          </label>
          <label>{t('指令上限', 'Order cap')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.ordersMax} value={draft.maxOrdersPerTurn} onChange={(ev) => patch({ maxOrdersPerTurn: ev.target.valueAsNumber || 0 })} />
          </label>
          <label>{t('兵力上限', 'Ship cap')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.capMax} value={draft.planetShipCap} onChange={(ev) => patch({ planetShipCap: ev.target.valueAsNumber || 0 })} />
          </label>
          <label>{t('耀斑周期', 'Flare period')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.flareMax} value={draft.solarFlarePeriod} onChange={(ev) => patch({ solarFlarePeriod: ev.target.valueAsNumber || 0 })} />
          </label>
          <label>{t('中立苏醒', 'Neutral awaken')}
            <input type="number" min={0} max={CHALLENGE_LIMITS.awakenMax} value={draft.neutralAwakenPeriod} onChange={(ev) => patch({ neutralAwakenPeriod: ev.target.valueAsNumber || 0 })} />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
            <input type="checkbox" checked={draft.fleetIntercept} onChange={(ev) => patch({ fleetIntercept: ev.target.checked })} />
            <span>{t('✈️ 空战截击 (同航线对撞)', '✈️ Fleet Intercept (Head-on)')}</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
            <input type="checkbox" checked={draft.space3d} onChange={(ev) => patch({ space3d: ev.target.checked })} />
            <span>{t('🌐 真 3D 坐标 (XYZ)', '🌐 True 3D (XYZ)')}</span>
          </label>
        </div>
        <p className="hint">{t('法则填 0 表示关闭。指令上限至少 3，耀斑周期至少 8。', 'Enter 0 to disable a law. Order cap starts at 3; flare period starts at 8.')}</p>
        <div className="controls">
          <button className="primary" type="button" onClick={() => launch(draft)}>{t('开战', 'Launch Battle')}</button>
          <button type="button" onClick={() => { patch({ seed: newSeed() }); }}>{t('新种子', 'New Seed')}</button>
          <button type="button" onClick={() => void share()}>{copied ? t('已复制链接', 'Link Copied') : t('复制 #challenge= 链接', 'Copy #challenge= Link')}</button>
        </div>
      </section>
    );
  }

  const winner = snapshot.winner;
  const bot = getBotById(config.botId);
  return (
    <div className="play-root">
      <section className="panel setup" style={{ display: 'grid', gap: 8 }}>
        <div className="controls" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div>
            <p className="eyebrow">CHALLENGE</p>
            <strong>{config.title}</strong>
            {config.note && <p className="hint">{config.note}</p>}
          </div>
          <div className="controls">
            <button type="button" onClick={() => { setBattle(null); setSnapshot(null); }}>{t('返回编辑', 'Back to Editor')}</button>
            <button type="button" onClick={() => void share()}>{copied ? t('已复制', 'Copied') : t('复制链接', 'Copy Link')}</button>
            <button type="button" onClick={() => launch(draftFrom(config))}>{t('重开', 'Restart')}</button>
          </div>
        </div>
        <div className="challenge-brief" style={{ display: 'flex' }}>
          <span className="wonder-pill">{bot.info.name}</span>
          <span className="wonder-pill">{config.preset} · #{config.seed}</span>
          <span className="wonder-pill">{config.hazardMode}</span>
          {lawChips.map((chip) => <span key={chip} className="wonder-pill">{chip}</span>)}
        </div>
      </section>
      <div className="game-layout client-battle">
        <section className="panel battle-panel">
          <div className="battle-stage">
            <SpaceCanvas
              {...cosmetics}
              snapshot={snapshot}
              preset={config.preset}
              seed={config.seed}
              topology={battle.topology}
              turnMs={auto ? 1000 / speed : 300}
              selected={selected}
              orders={orders}
              sendRatio={ratio}
              onSelect={winner === null ? (ids, additive) => setSelected((current) => {
                const next = new Set(additive ? current : []);
                for (const id of ids) {
                  if (additive && ids.length === 1 && next.has(id)) next.delete(id);
                  else next.add(id);
                }
                return next;
              }) : undefined}
              onSend={winner === null ? send : undefined}
            />
            <div className="battle-float-top">
              <div className="battle-title">
                <span className="blue">{t('挑战者', 'Challenger')}</span>
                <b className="mono">T{snapshot.turn} / {battle.game.maxTurns}</b>
                <span className="red">{bot.info.name}</span>
              </div>
            </div>
            {winner !== null && (
              <div className="result-overlay">
                <div className="panel">
                  <p className="eyebrow">CHALLENGE REPORT</p>
                  <h2>{winner === 1 ? t('挑战成功', 'Challenge Won') : winner === 2 ? t('挑战失败', 'Challenge Lost') : t('平局', 'Draw')}</h2>
                  <div className="controls">
                    <button className="primary" type="button" onClick={() => launch(draftFrom(config))}>{t('再战', 'Retry')}</button>
                    <button type="button" onClick={() => { setBattle(null); setSnapshot(null); }}>{t('编辑挑战', 'Edit Challenge')}</button>
                  </div>
                </div>
              </div>
            )}
            <div className="battle-float-dock">
              <div className="transport controls battle-controls">
                <span className="ratio-label">{t('出兵', 'Send')}</span>
                <div className="segmented">
                  {ratios.map((value, index) => (
                    <button key={value} type="button" aria-pressed={ratio === value} onClick={() => setRatio(value)}>
                      {value * 100}% <kbd>{index + 1}</kbd>
                    </button>
                  ))}
                </div>
                <button className="primary" type="button" disabled={winner !== null} onClick={step}>{t('下一回合', 'Next Turn')}</button>
                <button type="button" aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto((value) => !value)}>
                  {auto ? t('暂停', 'Pause') : t('实时', 'Auto')}
                </button>
                <label>{t('速度', 'Speed')}
                  <select value={speed} onChange={(ev) => setSpeed(Number(ev.target.value))}>
                    {[0.8, 1.2, 2].map((value) => <option key={value} value={value}>{value.toFixed(1)}</option>)}
                  </select>
                </label>
              </div>
            </div>
          </div>
          <WinRateBar
            p1Label={t('挑战者', 'Challenger')}
            p2Label={bot.info.name}
            p1Ships={snapshot.stats.p1Ships}
            p2Ships={snapshot.stats.p2Ships}
            p1Growth={snapshot.stats.p1Growth}
            p2Growth={snapshot.stats.p2Growth}
            turn={snapshot.turn}
            maxTurns={battle.game.maxTurns}
            winner={winner}
          />
          <ol className="ticker">{log.length ? log.map((line, index) => <li key={`${index}-${line}`}>{line}</li>) : <li>{t('等待指令。', 'Awaiting orders.')}</li>}</ol>
        </section>
      </div>
    </div>
  );
}
