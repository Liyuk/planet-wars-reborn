import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '../core/auth';
import { loadUserProfile } from '../core/auth';
import {
  createStrategyBot,
  enforceStrategyBudget,
  normalizeStrategyConfig,
  rollRandomStrategy,
  STARTER_SCRIPT_TEMPLATES,
  STRATEGY_BUDGET,
  STRATEGY_PRESETS,
  STRATEGY_WEIGHT_KEYS,
  validateCustomScript,
  type StrategyConfig,
} from '../core/customBot';
import { createInitialState, createSnapshot, type MatchResult } from '../core/engine';
import { recordScriptUpload, type ProgressionUpdateResult } from '../core/progression';
import type { CompactReplay } from '../core/replay';
import {
  createTopologyBotView,
  createTopologyForMode,
  getArenaSeasonInfo,
  stepTurnWithTopology,
  type HazardMode,
  type SpireTopology,
} from '../core/roguelike';
import type { Bot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { fetchScripts, isWorkerConfigured, reportScriptMatch, rollRandomOpponentScript, uploadScript, type UploadedScript } from '../utils/workerApi';
import { ALL_BOTS, makeMap, newSeed } from './gameSetup';
import { createIsolatedBot } from './isolatedBot';
import { PlayView } from './PlayView';
import { Replay, type Cosmetics } from './Replay';

type Mode = 'preset' | 'roll' | 'js';
type ScriptWithMeta = UploadedScript & { isBot?: boolean; isAgent?: boolean; agentModel?: string };
const WORKSHOP_DRAFT_KEY = 'planet_wars_workshop_draft_v1';
interface WorkshopDraft {
  mode: Mode;
  name: string;
  code: string;
  config: StrategyConfig;
}
function loadWorkshopDraft(): WorkshopDraft | null {
  try {
    const raw = localStorage.getItem(WORKSHOP_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkshopDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    const mode: Mode = parsed.mode === 'preset' || parsed.mode === 'roll' || parsed.mode === 'js' ? parsed.mode : 'preset';
    const name = typeof parsed.name === 'string' ? parsed.name : initial.name;
    const code = typeof parsed.code === 'string' ? parsed.code : STARTER_SCRIPT_TEMPLATES[0].code;
    const config = parsed.config && typeof parsed.config === 'object' ? normalizeStrategyConfig(parsed.config) : initial.config;
    return { mode, name, code, config };
  } catch {
    return null;
  }
}
const shortUid = (userId: string) => `#${userId.replace(/^usr_/, '').slice(0, 6)}`;
const strategyNames: Record<keyof StrategyConfig, string> = { aggression: '侵略', expansion: '扩张', defense: '防御', sniping: '狙击', frontline: '前线调度', sendRatio: '出兵比例' };
const initial = STRATEGY_PRESETS[0];
const FALLBACK_CALLSIGNS = ['Archon_Prime', 'Vortex_AI', 'Nova_Tactician', 'CyberHawk', 'IronBastion', 'StarWeaver'];
const LLMS_TXT_URL = 'https://liyuk.github.io/planet-wars-reborn/llms.txt';
const SCRIPTS_API_URL = 'https://planet-wars-reborn-api.try7loving.workers.dev/api/scripts';
const toOutcome = (winner: MatchResult['winner'], player: 1 | 2) => winner === 'draw' ? 'draw' : winner === player ? 'win' : 'loss';
async function opponentBot(script: UploadedScript): Promise<Bot> {
  return script.mode === 'js' ? createIsolatedBot(script.id, script.name, script.code ?? '') :
    createStrategyBot(script.id, script.name, normalizeStrategyConfig(script.strategyConfig ?? {}));
}

export function WorkshopView({
  user,
  onLogin,
  onProgress,
  cosmetics,
  section = 'workshop',
  onNavigate,
}: {
  user: UserProfile | null;
  onLogin: () => void;
  onProgress: (r: ProgressionUpdateResult) => void;
  cosmetics: Cosmetics;
  section?: 'workshop' | 'arena';
  onNavigate?: (tab: 'workshop' | 'star-arena') => void;
}) {
  const { t } = useI18n();
  const [initialDraft] = useState<WorkshopDraft | null>(() => loadWorkshopDraft());
  const [mode, setMode] = useState<Mode>(() => initialDraft?.mode ?? 'preset');
  const [preset, setPreset] = useState(initial.id);
  const [config, setConfig] = useState(() => normalizeStrategyConfig(initialDraft?.config ?? initial.config));
  const [name, setName] = useState(() => initialDraft?.name ?? initial.name);
  const [description, setDescription] = useState(initial.description);
  const [code, setCode] = useState(() => initialDraft?.code ?? STARTER_SCRIPT_TEMPLATES[0].code);
  const [scripts, setScripts] = useState<ScriptWithMeta[]>([]);
  const [published, setPublished] = useState<{ id: string; fingerprint: string; userId: string }>();
  const [manual, setManual] = useState(false);
  const [opponent, setOpponent] = useState<ScriptWithMeta>();
  const [matching, setMatching] = useState(false);
  const [scanCallsign, setScanCallsign] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState(0);
  const [live, setLive] = useState<{
    bot: Bot;
    script?: ScriptWithMeta;
    pilotBot?: Bot;
    hazardMode: HazardMode;
    seed: number;
    myScriptId?: string;
  }>();
  const [replay, setReplay] = useState<{
    result: MatchResult;
    blue: string;
    red: string;
    topology?: SpireTopology;
    seed: number;
    hazardMode: HazardMode;
    turnOrders: CompactReplay['orders'];
    heatmaps: Readonly<Record<number, number>>[];
  }>();
  const [season] = useState(() => getArenaSeasonInfo());
  const [arenaHazard, setArenaHazard] = useState<HazardMode | 'random'>('random');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const mounted = useRef(false);
  const scanTimer = useRef<number | undefined>(undefined);
  const fingerprint = JSON.stringify([name, description, mode === 'js' ? code : config]);
  const validation = mode === 'js' ? validateCustomScript(code) : null;
  useEffect(() => {
    try {
      localStorage.setItem(WORKSHOP_DRAFT_KEY, JSON.stringify({ mode, name, code, config }));
    } catch {
      // Ignore storage quota or private mode errors
    }
  }, [mode, name, code, config]);
  useEffect(() => {
    mounted.current = true;
    let ignore = false;
    void fetchScripts().then(items => { if (!ignore) setScripts(items as ScriptWithMeta[]); });
    return () => {
      ignore = true;
      mounted.current = false;
      if (scanTimer.current !== undefined) window.clearInterval(scanTimer.current);
    };
  }, []);
  async function task(action: () => Promise<void>) {
    setBusy(true); setNotice('');
    try { await action(); }
    catch (err) { if (mounted.current) setNotice(err instanceof Error ? err.message : t('操作失败，请重试。', 'Action failed, please retry.')); }
    finally { if (mounted.current) setBusy(false); }
  }
  const myBot = () => mode === 'js' ? createIsolatedBot('draft-js', name || t('我的脚本', 'My Script'), code) : Promise.resolve(createStrategyBot('draft-config', name || t('我的脚本', 'My Script'), config));
  async function refresh() { const entries = await fetchScripts(); if (mounted.current) setScripts(entries as ScriptWithMeta[]); }
  async function findMatch() {
    setMatching(true);
    setNotice('');
    const pool = scripts.length > 0 ? scripts.map(s => `${s.name} (${s.authorName})`) : FALLBACK_CALLSIGNS;
    let idx = 0;
    setScanCallsign(pool[0]);
    if (scanTimer.current !== undefined) window.clearInterval(scanTimer.current);
    scanTimer.current = window.setInterval(() => {
      idx = (idx + 1) % pool.length;
      if (mounted.current) setScanCallsign(pool[idx]);
    }, 90);
    try {
      const [rival] = await Promise.all([
        rollRandomOpponentScript(loadUserProfile()?.userId),
        new Promise<void>(resolve => window.setTimeout(resolve, 750)),
      ]);
      if (!mounted.current) return;
      if (!rival) throw new Error(t('对手池为空。', 'Opponent pool is empty.'));
      setOpponent(rival as ScriptWithMeta);
      await start(rival);
    } catch (err) {
      if (mounted.current) setNotice(err instanceof Error ? err.message : t('匹配失败，请重试。', 'Matchmaking failed, please retry.'));
    } finally {
      if (scanTimer.current !== undefined) {
        window.clearInterval(scanTimer.current);
        scanTimer.current = undefined;
      }
      if (mounted.current) setMatching(false);
    }
  }
  async function copyAgentPrompt() {
    const promptText = t(
      `请阅读 ${LLMS_TXT_URL} 了解 Planet Wars Reborn 的游戏规则、沙箱 API 与提交格式，编写一个高胜率 JS 策略脚本（包含 decideOrders(state) 入口），并通过 POST ${SCRIPTS_API_URL} 提交参赛（建议附带 isAgent: true 与你的 agentModel 字段）。`,
      `Please read ${LLMS_TXT_URL} to understand Planet Wars Reborn's rules, sandbox API, and submission schema, write a competitive JS strategy script (implementing decideOrders(state)), and submit it via POST ${SCRIPTS_API_URL} (include isAgent: true and your agentModel).`
    );
    try {
      await navigator.clipboard.writeText(promptText);
      if (mounted.current) {
        setCopiedPrompt(true);
        window.setTimeout(() => { if (mounted.current) setCopiedPrompt(false); }, 2000);
      }
    } catch {
      if (mounted.current) setNotice(t('剪贴板写入失败，请手动复制上方链接。', 'Clipboard copy failed; please copy the URLs above manually.'));
    }
  }
  function renderEntityBadge(s: ScriptWithMeta) {
    if (s.isAgent) return <span className="badge-agent">🤖 AGENT{s.agentModel ? ` · ${s.agentModel}` : ''}</span>;
    if (s.isBot) return <span className="badge-bot">⚙️ BOT</span>;
    return <span className="uid-badge">{t('玩家', 'PLAYER')}</span>;
  }
  function pick(id: string) {
    const next = STRATEGY_PRESETS.find(p => p.id === id) ?? initial;
    setPreset(id); setConfig(next.config); setName(next.name); setDescription(next.description);
  }
  function gacha() {
    const roll = rollRandomStrategy(); setConfig(roll.config); setName(roll.name); setDescription(roll.description);
  }
  async function report(script: UploadedScript, winner: MatchResult['winner'], myId?: string) {
    await reportScriptMatch(script.id, toOutcome(winner, 2));
    if (myId && myId !== script.id) await reportScriptMatch(myId, toOutcome(winner, 1));
    if (mounted.current) setNotice(t(`对战已记录 · 对手${({ win: '胜', loss: '负', draw: '平' })[toOutcome(winner, 2)]}`, `Match recorded · Opponent ${toOutcome(winner, 2)}`));
    await refresh();
  }
  async function simulate(blue: Bot, red: Bot, hazardMode: HazardMode): Promise<{
    result: MatchResult;
    topology?: SpireTopology;
    seed: number;
    hazardMode: HazardMode;
    turnOrders: CompactReplay['orders'];
    heatmaps: Readonly<Record<number, number>>[];
  } | undefined> {
    const seed = newSeed();
    const planets = makeMap('random', seed);
    const topology = createTopologyForMode(planets, hazardMode, seed);
    let state = createInitialState(planets);
    const history = [createSnapshot(state)];
    const turnOrders: CompactReplay['orders'] = [];
    const heatmaps: Readonly<Record<number, number>>[] = [];
    while (state.winner === null) {
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      if (!mounted.current) return;
      const o1 = blue.decideOrders(createTopologyBotView(state, 1, topology));
      const o2 = red.decideOrders(createTopologyBotView(state, 2, topology));
      const scores: Record<number, number> = {};
      let maxShips = 0;
      for (const o of o1) {
        if (o.ships > 0) {
          scores[o.destinationId] = (scores[o.destinationId] ?? 0) + o.ships;
          if (scores[o.destinationId] > maxShips) maxShips = scores[o.destinationId];
          if (scores[o.sourceId] === undefined) scores[o.sourceId] = 0.25;
        }
      }
      if (maxShips > 0) {
        for (const id of Object.keys(scores)) {
          const numId = Number(id);
          if (scores[numId] !== 0.25) scores[numId] = Math.min(1, scores[numId] / maxShips);
        }
      }
      heatmaps.push(scores);
      turnOrders.push({
        t: state.turn,
        p1: o1.map(o => [o.sourceId, o.destinationId, o.ships]),
        p2: o2.map(o => [o.sourceId, o.destinationId, o.ships]),
      });
      state = stepTurnWithTopology(state, o1, o2, topology);
      history.push(createSnapshot(state));
    }
    heatmaps.push({});
    return {
      result: { winner: state.winner, turns: state.turn, history, finalStats: history[history.length - 1].stats },
      topology,
      seed,
      hazardMode,
      turnOrders,
      heatmaps,
    };
  }
  function resolveHazardMode(choice: HazardMode | 'random'): HazardMode {
    if (choice !== 'random') return choice;
    const pool: readonly HazardMode[] = ['none', 'asteroid', 'blackhole', 'fog'];
    return pool[Math.floor(Math.random() * pool.length)];
  }
  async function start(script?: UploadedScript, instantReplay = false) {
    const red = script ? await opponentBot(script) : ALL_BOTS[0];
    if (!mounted.current) return;
    const resolvedHazard = resolveHazardMode(arenaHazard);
    if (script) {
      const seed = Math.floor(Math.random() * 900000) + 100000;
      const blue = manual ? undefined : await myBot();
      if (!mounted.current) return;
      const myScriptId =
        !manual && published?.fingerprint === fingerprint && published.userId === loadUserProfile()?.userId
          ? published.id
          : undefined;
      setReplay(undefined);
      setLive({ bot: red, script, pilotBot: blue, hazardMode: resolvedHazard, seed, myScriptId });
      setSession(n => n + 1);
      return;
    }
    const blue = await myBot();
    if (!mounted.current) return;
    if (!instantReplay) {
      const seed = Math.floor(Math.random() * 900000) + 100000;
      setReplay(undefined);
      setLive({ bot: red, pilotBot: blue, hazardMode: resolvedHazard, seed });
      setSession(n => n + 1);
      return;
    }
    const sim = await simulate(blue, red, resolvedHazard);
    if (!sim || !mounted.current) return;
    setLive(undefined);
    setReplay({ ...sim, blue: blue.info.name, red: red.info.name });
    setSession(n => n + 1);
  }
  async function publish() {
    if (!user) { onLogin(); return; }
    if (mode === 'js') await myBot(); // Compile in the isolated runtime before uploading.
    const profile = loadUserProfile() ?? user;
    const script = await uploadScript({
      id: published?.userId === profile.userId ? published.id : undefined,
      userId: profile.userId, token: profile.token, authorName: profile.nickname, name, description,
      mode: mode === 'js' ? 'js' : 'config', code, strategyConfig: config,
    });
    onProgress(recordScriptUpload());
    if (!mounted.current) return;
    setPublished({ id: script.id, fingerprint, userId: script.userId }); setNotice(t(`已发布：${script.name}`, `Published: ${script.name}`)); await refresh();
  }
  const strategyLabels: Record<keyof StrategyConfig, string> = {
    aggression: t('侵略', 'Aggression'),
    expansion: t('扩张', 'Expansion'),
    defense: t('防御', 'Defense'),
    sniping: t('狙击', 'Sniping'),
    frontline: t('前线调度', 'Frontline'),
    sendRatio: t('出兵比例', 'Send Ratio'),
  };
  const modeLabel = mode === 'js'
    ? t('自定义 JS（无上限）', 'Custom JS (Uncapped)')
    : mode === 'roll'
      ? t('随机 Roll 策略（T5 上限）', 'Random Roll (T5 Cap)')
      : t('预设策略（T5 上限）', 'Preset Strategy (T5 Cap)');

  if (section === 'arena') {
    return (
      <div className="workshop-single">
        <section className="panel readout">
          <p className="eyebrow">STAR ARENA / {t('匹配对战', 'MATCHMAKING')}</p>
          <div className="workshop-heading">
            <h2>{t('🏟️ 星海竞技场 · 匹配对战', '🏟️ Star Arena · Matchmaking')}</h2>
            {user ? <span className="identity-chip">{user.nickname} <span className="uid-badge mono">{shortUid(user.userId)}</span></span> : <button type="button" onClick={onLogin}>{t('登录后参战', 'Login to Compete')}</button>}
          </div>

          <div className="active-script-summary">
            <div className="active-script-meta">
              <div className="active-script-title">
                <span className="eyebrow">{t('当前出战脚本', 'ACTIVE SCRIPT')}</span>
                <b>{name || t('未命名脚本', 'Untitled Script')}</b>
                <span className="uid-badge">{modeLabel}</span>
              </div>
              {mode === 'js' ? (
                <p className={validation?.ok ? 'hint blue' : 'hint red'}>
                  {validation?.ok ? t('✓ JS 语法与沙箱校验通过', '✓ JS validation passed') : validation?.error}
                </p>
              ) : (
                <p className="hint mono">
                  {strategyLabels.aggression} {Math.round(config.aggression * 100)}% · {strategyLabels.expansion} {Math.round(config.expansion * 100)}% · {strategyLabels.defense} {Math.round(config.defense * 100)}% · {strategyLabels.sendRatio} {Math.round(config.sendRatio * 100)}%
                </p>
              )}
            </div>
            <button type="button" onClick={() => onNavigate?.('workshop')}>
              {t('去脚本工坊编辑策略 →', 'Edit in Script Workshop →')}
            </button>
          </div>

          <div className="opponent-card" style={{ marginBottom: 12 }}>
            <div className="opponent-card-head">
              <b>🪐 {t(`本周赛季地形 (${season.seasonId})：${season.labelZh}`, `Weekly Season (${season.seasonId}): ${season.labelEn}`)}</b>
              <span className="badge-agent">{arenaHazard.toUpperCase()}</span>
            </div>
            <p className="hint">{t(season.summaryZh, season.summaryEn)}</p>
          </div>
          <div className="controls">
            <label>{t('对战方式', 'Match Mode')}<select value={manual ? 'manual' : 'script'} onChange={e => setManual(e.target.value === 'manual')}>
              <option value="script">{t('🤖 我的脚本 + 随时人工干预 vs 对手', '🤖 My Script + Live Human Override vs Opponent')}</option><option value="manual">{t('我亲自手操 vs 匹配对手', 'Manual Play vs Matched Opponent')}</option></select></label>
            <label>{t('赛季地形', 'Season Terrain')}
              <select value={arenaHazard} onChange={e => setArenaHazard(e.target.value as HazardMode | 'random')}>
                <option value="random">{t('🎲 随机地形', '🎲 Random Terrain')}</option>
                <option value={season.hazardMode}>{t(`本周赛季 (${season.labelZh})`, `Season (${season.labelEn})`)}</option>
                <option value="none">{t('经典 2010', 'Classic 2010')}</option>
                <option value="asteroid">{t('☄️ 陨石带 + ⚡ 航道', '☄️ Asteroid + ⚡ Lanes')}</option>
                <option value="blackhole">{t('🕳️ 黑洞禁飞 + ⚡ 航道', '🕳️ Black Hole + ⚡ Lanes')}</option>
                <option value="fog">{t('🌫️ 战争迷雾 + ⚡ 航道', '🌫️ Fog of War + ⚡ Lanes')}</option>
              </select>
            </label>
          </div>
          <div className="controls">
            <button
              className="primary"
              disabled={busy || matching || (!manual && validation?.ok === false)}
              onClick={() => void findMatch()}
            >
              {matching ? t('📡 正在扫描星海…', '📡 Scanning…') : t('⚔️ 匹配对手并开战', '⚔️ Find Match & Battle')}
            </button>
            {opponent && (
              <button
                disabled={busy || matching || (!manual && validation?.ok === false)}
                onClick={() => void task(() => start(opponent))}
              >
                {t('↻ 再战当前对手', '↻ Rematch')}
              </button>
            )}
          </div>
          {matching && (
            <div className="matchmaking-radar" role="status" aria-live="polite">
              <div className="radar-spinner" aria-hidden="true" />
              <div className="radar-meta">
                <b>{t('正在检索星海竞技场对手…', 'Scanning Star Arena opponents…')}</b>
                <span className="mono blue">{scanCallsign}</span>
              </div>
            </div>
          )}
          {!matching && opponent && (
            <div className="opponent-card">
              <div className="opponent-card-head">
                <b>{opponent.name}</b>
                {renderEntityBadge(opponent)}
              </div>
              <p className="hint">{opponent.authorName} {opponent.userId && <span className="uid-badge mono">{shortUid(opponent.userId)}</span>} · <span className="mono">Elo {opponent.elo}</span></p>
              <p>{opponent.description}</p>
            </div>
          )}
          <p className="hint">{isWorkerConfigured() ? t('已配置云端竞技场；仅与已发布对手的对战会同步战绩至云端。', 'Cloud Arena connected; only matches against published opponents sync stats to the cloud.') : t('离线模式 · 使用本机脚本与演示对手。', 'Offline mode · Using local scripts & demo opponents.')}</p>
          <p className="hint">{t('战果自动登记到对手脚本；若用已发布且未修改的脚本出战，也会登记己方战果。', 'Results are recorded for the opponent script, and for your published script if unmodified.')}</p>
          <p role="status">{busy ? t('处理中…', 'Processing…') : notice}</p>
        </section>

    {replay && (
          <Replay
            key={session}
            match={replay.result}
            blue={replay.blue}
            red={replay.red}
            preset="random"
            cosmetics={cosmetics}
            topology={replay.topology}
            heatmaps={replay.heatmaps}
            replaySeed={replay.seed}
            hazardMode={replay.hazardMode}
            turnOrders={replay.turnOrders}
          />
        )}
        {live && (
          <PlayView
            key={session}
            opponent={live.bot}
            initialPilotBot={live.pilotBot}
            initialAuto={Boolean(live.pilotBot)}
            initialHazardMode={live.hazardMode}
            initialSeed={live.seed}
            blueLabel={live.pilotBot?.info.name}
            cosmetics={cosmetics}
            onFinish={
              live.script
                ? winner => void report(live.script!, winner, live.myScriptId).catch(() => setNotice(t('战果登记失败。', 'Failed to record match result.')))
                : undefined
            }
          />
        )}

        <section className="panel readout">
          <p className="eyebrow">SCRIPT LEADERBOARD</p>
          <h3>{t('已发布脚本排行榜', 'Published Scripts Leaderboard')}</h3>
          <div className="table-scroll">
            <table>
              <thead><tr><th>{t('策略', 'Script')}</th><th>{t('作者', 'Author')}</th><th>{t('胜 / 负 / 平', 'W / L / D')}</th><th>Elo</th><th>{t('行动', 'Action')}</th></tr></thead>
              <tbody>
                {[...scripts].sort((a, b) => b.elo - a.elo).map(s => (
                  <tr key={s.id}>
                    <td>{s.name} {renderEntityBadge(s)}</td>
                    <td>{s.authorName} {s.userId && <span className="uid-badge mono">{shortUid(s.userId)}</span>}</td>
                    <td className="mono">{s.wins} / {s.losses} / {s.draws}</td>
                    <td className="mono">{s.elo}</td>
                    <td><button disabled={busy || matching || (!manual && validation?.ok === false)} onClick={() => { setOpponent(s); void task(() => start(s)); }}>{t('挑战/观战', 'Challenge')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  return <div className="workshop-single">
    <section className="panel readout"><p className="eyebrow">TACTICS LAB / {t('策略设计台', 'STRATEGY LAB')}</p>
      <div className="workshop-heading">
        <h2>{t('🛠️ 脚本工坊', '🛠️ Script Workshop')}</h2>
        {user ? <span className="identity-chip">{user.nickname} <span className="uid-badge mono">{shortUid(user.userId)}</span></span> : <button type="button" onClick={onLogin}>{t('登录后上传', 'Login to Upload')}</button>}
      </div>
      <div className="segmented controls" aria-label={t('创建模式', 'Creation Mode')}>{([
        ['preset', t('预设战术流派', 'Presets')],
        ['roll', t('🎲 Roll 策略', '🎲 Roll Strategy')],
        ['js', t('自定义 JS 规则', 'Custom JS Script')],
      ] as const).map(([id, text]) => <button key={id} aria-pressed={id === mode} onClick={() => { setMode(id); if (id === 'preset') pick(preset); }}>{text}</button>)}</div>
      <div className="controls form-fields"><label>{t('策略名称', 'Script Name')}<input maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label><label>{t('策略简介', 'Description')}<input maxLength={160} value={description} onChange={e => setDescription(e.target.value)} /></label></div>
      {mode !== 'js' ? <>
        {mode === 'preset' ? <label>{t('战术流派', 'Archetype')}<select value={preset} onChange={e => pick(e.target.value)}>{STRATEGY_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label> : <button onClick={gacha}>{t('🎲 生成随机策略', '🎲 Roll Random Strategy')}</button>}
        {(() => {
          const budgetTotal = Math.round(STRATEGY_BUDGET * 100);
          const usedPts = STRATEGY_WEIGHT_KEYS.reduce((acc, k) => acc + Math.round(config[k] * 100), 0);
          const remainPts = Math.max(0, budgetTotal - usedPts);
          return (
            <p className="hint mono" role="status">
              {t(
                `🎯 战术属性点预算：已分配 ${usedPts} / ${budgetTotal}（剩余 ${remainPts} 点 · 出兵比例不占预算）`,
                `🎯 Tactical Budget: ${usedPts} / ${budgetTotal} used (${remainPts} left · Send Ratio excluded)`
              )}
            </p>
          );
        })()}
        <div className="slider-grid">{(Object.keys(strategyNames) as (keyof StrategyConfig)[]).map(key => <label key={key}><span>{strategyLabels[key]} <b className="mono blue">{Math.round(config[key] * 100)}%</b></span>
          <input type="range" min={key === 'sendRatio' ? 0.25 : 0} max={key === 'sendRatio' ? 0.95 : 1} step={0.01} value={config[key]} onChange={e => {
            const val = Number(e.target.value);
            setConfig(c =>
              (STRATEGY_WEIGHT_KEYS as readonly string[]).includes(key)
                ? enforceStrategyBudget({ ...c, [key]: val }, key as (typeof STRATEGY_WEIGHT_KEYS)[number])
                : { ...c, [key]: val }
            );
          }} /></label>)}</div>
        <p className="hint">{t('可视化/预设策略强度上限为 T5；想要冲刺 T6–T9 及全服榜首，请使用「自定义 JS 脚本」（强度无上限）', 'Visual/preset strategies are capped at T5; switch to Custom JS for uncapped strength.')}</p>
      </> : <><label>{t('加载模板', 'Load Template')}<select value="" onChange={e => { const template = STARTER_SCRIPT_TEMPLATES.find(t => t.id === e.target.value); if (template) { setCode(template.code); setName(template.name); setDescription(template.description); } }}>
        <option value="" disabled>{t('选择 JS 模板', 'Choose a JS template')}</option>{STARTER_SCRIPT_TEMPLATES.map(tmpl => <option key={tmpl.id} value={tmpl.id}>{tmpl.name}</option>)}</select></label>
        <label>{t('JS 编辑器', 'JS Editor')}<textarea className="mono" spellCheck={false} rows={13} value={code} onChange={e => setCode(e.target.value)} /></label>
        <p className={validation?.ok ? 'blue' : 'red'} role="status">{validation?.ok ? t('✓ 通过关键词校验 · 执行时使用隔离 VM', '✓ Validation passed · Runs in isolated VM') : validation?.error}</p></>}

      <div className="api-guide">
        <button type="button" className="api-guide-toggle" aria-expanded={rulesOpen} onClick={() => setRulesOpen(o => !o)}>
          <span>{t('📜 脚本编写规范与 API 说明', '📜 Script API & Sandbox Rules')}</span>
          <span className="mono">{rulesOpen ? '▲' : '▼'}</span>
        </button>
        {rulesOpen && (
          <div className="api-guide-body">
            <p className="hint">
              {t('必须定义入口函数：', 'Required entry point: ')}
              <code>function decideOrders(state)</code>
            </p>
            <ul>
              <li>
                <b>{t('state 属性：', 'state properties: ')}</b>
                <code>turn</code>, <code>maxTurns</code>, <code>myPlanets</code>, <code>neutralPlanets</code>, <code>enemyPlanets</code>, <code>myFleets</code>, <code>enemyFleets</code>, <code>distance(srcId, dstId)</code>
              </li>
              <li>
                <b>{t('state.rules（Act VII 动态法则，可选）：', 'state.rules (Act VII dynamic laws, optional): ')}</b>
                <code>bountyPlanetIds</code>, <code>maxOrdersPerTurn</code>, <code>planetShipCap</code>, <code>solarFlareInTurns</code>, <code>neutralAwakenInTurns</code>
              </li>
              <li>
                <b>{t('返回格式：', 'Return format: ')}</b>
                <code>[{'{ sourceId, destinationId, ships }'}]</code>
              </li>
              <li>
                <b>{t('安全沙箱限制：', 'Sandbox limits: ')}</b>
                {t(
                  '代码体积上限 12 KB；每回合最多 50 条指令；禁止访问 DOM、网络 (fetch/XHR)、本地存储 (localStorage) 或 eval/Function。',
                  '12 KB max script size; max 50 orders/turn; no DOM, network (fetch/XHR), storage, or eval/Function access.'
                )}
              </li>
            </ul>
          </div>
        )}
      </div>

      <div className="controls">
        <button disabled={busy || validation?.ok === false} onClick={() => void task(() => start())}>{t('▶ 本地实时试跑', '▶ Live Local Test')}</button>
        <button disabled={busy || validation?.ok === false} onClick={() => void task(() => start(undefined, true))}>{t('🔥 极速模拟 + 热力图复盘', '🔥 Instant Sim + Heatmap')}</button>
        <button className="primary" disabled={busy || validation?.ok === false} onClick={() => void task(publish)}>{t('发布上传脚本', 'Publish Script')}</button>
        <button type="button" onClick={() => onNavigate?.('star-arena')}>{t('去星海竞技场匹配对战 →', 'Go to Star Arena →')}</button>
      </div>
      <p role="status">{busy ? t('处理中…', 'Processing…') : notice}</p>
      <div className="cloud-notice">
        <p className="hint">{t('「本地试跑」100% 在浏览器本地运行，永不上传云端；本地 uid、昵称与鉴权 token 仅存储在 localStorage。', '"Local Test" runs 100% locally in your browser and never uploads to the cloud; your local uid, nickname, and auth token stay in localStorage.')}</p>
        <p className="hint">{t('仅「发布上传脚本」及「星海竞技场」中与已发布对手的对战战绩（昵称、UID、脚本及胜/负/平/Elo）会同步至 Cloudflare Worker 云端排行榜。', 'Only published scripts and Star Arena matches against published opponents sync your nickname, UID, script, and W/L/D/Elo stats to the Cloudflare Worker leaderboard.')}</p>
      </div>

      <div className="agent-connect-card">
        <button type="button" className="agent-connect-toggle" aria-expanded={agentOpen} onClick={() => setAgentOpen(o => !o)}>
          <span>{t('🤖 派你的 Agent 来参赛', '🤖 Connect Your AI Agent')}</span>
          <span className="mono">{agentOpen ? '▲' : '▼'}</span>
        </button>
        {agentOpen && (
          <div className="agent-connect-body">
            <p className="hint">
              {t(
                '支持 Claude、GPT、Gemini、Cursor 等任意 AI Agent 直接读取规则并向星海竞技场提交参赛脚本：',
                'Any AI Agent (Claude, GPT, Gemini, Cursor, etc.) can read the spec and submit a strategy directly to Star Arena:'
              )}
            </p>
            <ul className="agent-links">
              <li><span>{t('规则与沙箱文档：', 'Spec & Sandbox: ')}</span><code className="mono">{LLMS_TXT_URL}</code></li>
              <li><span>{t('脚本提交端点：', 'Submit Endpoint: ')}</span><code className="mono">{SCRIPTS_API_URL}</code></li>
            </ul>
            <button type="button" className="primary" onClick={() => void copyAgentPrompt()}>
              {copiedPrompt ? t('✓ 已复制接入指令', '✓ Prompt Copied') : t('📋 复制 Agent 接入指令', '📋 Copy Agent Prompt')}
            </button>
          </div>
        )}
      </div>
    </section>
    {live && (
      <PlayView
        key={session}
        opponent={live.bot}
        initialPilotBot={live.pilotBot}
        initialAuto={Boolean(live.pilotBot)}
        initialHazardMode={live.hazardMode}
        initialSeed={live.seed}
        blueLabel={live.pilotBot?.info.name}
        cosmetics={cosmetics}
      />
    )}
    {replay && (
      <Replay
        key={session}
        match={replay.result}
        blue={replay.blue}
        red={replay.red}
        preset="random"
        cosmetics={cosmetics}
        topology={replay.topology}
        heatmaps={replay.heatmaps}
        replaySeed={replay.seed}
        hazardMode={replay.hazardMode}
        turnOrders={replay.turnOrders}
      />
    )}
  </div>;
}