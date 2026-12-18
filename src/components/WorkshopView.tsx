import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '../core/auth';
import { loadUserProfile } from '../core/auth';
import { createStrategyBot, normalizeStrategyConfig, rollRandomStrategy, STARTER_SCRIPT_TEMPLATES, STRATEGY_PRESETS, validateCustomScript, type StrategyConfig } from '../core/customBot';
import { createBotView, createInitialState, createSnapshot, stepTurn, type MatchResult } from '../core/engine';
import { recordScriptUpload, type ProgressionUpdateResult } from '../core/progression';
import type { Bot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { fetchScripts, isWorkerConfigured, reportScriptMatch, rollRandomOpponentScript, uploadScript, type UploadedScript } from '../utils/workerApi';
import { ALL_BOTS, makeMap, newSeed } from './gameSetup';
import { createIsolatedBot } from './isolatedBot';
import { PlayView } from './PlayView';
import { Replay, type Cosmetics } from './Replay';

type Mode = 'preset' | 'roll' | 'js';
const shortUid = (userId: string) => `#${userId.replace(/^usr_/, '').slice(0, 6)}`;
const strategyNames: Record<keyof StrategyConfig, string> = { aggression: '侵略', expansion: '扩张', defense: '防御', sniping: '狙击', frontline: '前线调度', sendRatio: '出兵比例' };
const initial = STRATEGY_PRESETS[0];
const toOutcome = (winner: MatchResult['winner'], player: 1 | 2) => winner === 'draw' ? 'draw' : winner === player ? 'win' : 'loss';
async function opponentBot(script: UploadedScript): Promise<Bot> {
  return script.mode === 'js' ? createIsolatedBot(script.id, script.name, script.code ?? '') :
    createStrategyBot(script.id, script.name, normalizeStrategyConfig(script.strategyConfig ?? {}));
}

export function WorkshopView({ user, onLogin, onProgress, cosmetics }: { user: UserProfile | null; onLogin: () => void; onProgress: (r: ProgressionUpdateResult) => void; cosmetics: Cosmetics }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>('preset');
  const [preset, setPreset] = useState(initial.id);
  const [config, setConfig] = useState(initial.config);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [code, setCode] = useState(STARTER_SCRIPT_TEMPLATES[0].code);
  const [scripts, setScripts] = useState<UploadedScript[]>([]);
  const [published, setPublished] = useState<{ id: string; fingerprint: string; userId: string }>();
  const [manual, setManual] = useState(false);
  const [opponent, setOpponent] = useState<UploadedScript>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState(0);
  const [live, setLive] = useState<{ bot: Bot; script: UploadedScript }>();
  const [replay, setReplay] = useState<{ result: MatchResult; blue: string; red: string }>();
  const [rulesOpen, setRulesOpen] = useState(false);
  const mounted = useRef(false);
  const fingerprint = JSON.stringify([name, description, mode === 'js' ? code : config]);
  const validation = mode === 'js' ? validateCustomScript(code) : null;
  useEffect(() => {
    mounted.current = true;
    let ignore = false;
    void fetchScripts().then(items => { if (!ignore) setScripts(items); });
    return () => { ignore = true; mounted.current = false; };
  }, []);
  async function task(action: () => Promise<void>) {
    setBusy(true); setNotice('');
    try { await action(); }
    catch (err) { if (mounted.current) setNotice(err instanceof Error ? err.message : t('操作失败，请重试。', 'Action failed, please retry.')); }
    finally { if (mounted.current) setBusy(false); }
  }
  const myBot = () => mode === 'js' ? createIsolatedBot('draft-js', name || t('我的脚本', 'My Script'), code) : Promise.resolve(createStrategyBot('draft-config', name || t('我的脚本', 'My Script'), config));
  async function refresh() { const entries = await fetchScripts(); if (mounted.current) setScripts(entries); }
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
  async function simulate(blue: Bot, red: Bot): Promise<MatchResult | undefined> {
    let state = createInitialState(makeMap('random', newSeed()));
    const history = [createSnapshot(state)];
    while (state.winner === null) {
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      if (!mounted.current) return;
      state = stepTurn(state, blue.decideOrders(createBotView(state, 1)), red.decideOrders(createBotView(state, 2)));
      history.push(createSnapshot(state));
    }
    return { winner: state.winner, turns: state.turn, history, finalStats: history[history.length - 1].stats };
  }
  async function start(script?: UploadedScript) {
    const red = script ? await opponentBot(script) : ALL_BOTS[0];
    if (!mounted.current) return;
    if (script && manual) { setReplay(undefined); setLive({ bot: red, script }); setSession(n => n + 1); return; }
    const blue = await myBot();
    if (!mounted.current) return;
    const result = await simulate(blue, red);
    if (!result || !mounted.current) return;
    setLive(undefined); setReplay({ result, blue: blue.info.name, red: red.info.name }); setSession(n => n + 1);
    if (script) await report(script, result.winner, published?.fingerprint === fingerprint && published.userId === loadUserProfile()?.userId ? published.id : undefined);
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
  return <><div className="workshop-grid">
    <section className="panel readout"><p className="eyebrow">TACTICS LAB / {t('策略设计台', 'STRATEGY LAB')}</p>
      <div className="workshop-heading">
        <h2>{t('脚本工坊', 'Bot Workshop')}</h2>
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
        <div className="slider-grid">{(Object.keys(strategyNames) as (keyof StrategyConfig)[]).map(key => <label key={key}><span>{strategyLabels[key]} <b className="mono blue">{Math.round(config[key] * 100)}%</b></span>
          <input type="range" min={key === 'sendRatio' ? 0.25 : 0} max={key === 'sendRatio' ? 0.95 : 1} step={0.01} value={config[key]} onChange={e => setConfig(c => ({ ...c, [key]: Number(e.target.value) }))} /></label>)}</div>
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

      <div className="controls"><button disabled={busy || validation?.ok === false} onClick={() => void task(() => start())}>{t('本地试跑', 'Local Test')}</button>
        <button className="primary" disabled={busy || validation?.ok === false} onClick={() => void task(publish)}>{t('发布上传脚本', 'Publish Script')}</button></div>
      <div className="cloud-notice">
        <p className="hint">{t('本地 uid、昵称与鉴权 token 存储在浏览器的 localStorage。', 'Local uid, nickname, and auth token are stored in browser localStorage.')}</p>
        <p className="hint">{t('上传脚本、提交 PvE 高分或进行异步 PvP 时，你的昵称、UID、脚本及胜/负/平/Elo 战绩将上传至 Cloudflare Worker 云端排行榜（离线试跑与本地对战仅保存在本机）。', 'Uploading scripts, submitting PvE scores, or playing async PvP syncs your nickname, UID, script, and W/L/D/Elo stats to Cloudflare Worker (local tests stay local).')}</p>
      </div>
    </section>
    <section className="panel readout"><p className="eyebrow">ASYNC PVP / {t('异步对战', 'ASYNC PVP')}</p><h2>{t('🎲 随机 Roll 对手脚本对战', '🎲 Random Opponent Match')}</h2>
      <label>{t('对战方式', 'Match Mode')}<select value={manual ? 'manual' : 'script'} onChange={e => setManual(e.target.value === 'manual')}>
        <option value="script">{t('我的脚本 vs 随机玩家脚本', 'My Script vs Random Player Script')}</option><option value="manual">{t('我亲自手操 vs 随机玩家脚本', 'Manual Play vs Random Player Script')}</option></select></label>
      <div className="controls"><button disabled={busy} onClick={() => void task(async () => {
        const rival = await rollRandomOpponentScript(loadUserProfile()?.userId);
        if (!rival) throw new Error(t('对手池为空。', 'Opponent pool is empty.'));
        if (mounted.current) setOpponent(rival);
      })}>{t('🎲 抽取对手', '🎲 Roll Opponent')}</button><button className="primary" disabled={busy || !opponent || (!manual && validation?.ok === false)} onClick={() => void task(() => start(opponent))}>{t('开始对战', 'Start Match')}</button></div>
      {opponent && <div className="opponent-card"><b>{opponent.name}</b><p className="hint">{opponent.authorName} {opponent.userId && <span className="uid-badge mono">{shortUid(opponent.userId)}</span>} · Elo {opponent.elo}</p><p>{opponent.description}</p></div>}
      <p className="hint">{isWorkerConfigured() ? t('已配置社区服务；服务不可达时使用本机数据。', 'Cloud service configured; falls back to local data if unreachable.') : t('离线模式 · 使用本机脚本与演示对手。', 'Offline mode · Using local scripts & demo opponents.')}</p>
      <p className="hint">{t('战果自动登记到对手脚本；若用已发布且未修改的脚本出战，也会登记己方战果。', 'Results are recorded for the opponent script, and for your published script if unmodified.')}</p>
      <p role="status">{busy ? t('处理中…', 'Processing…') : notice}</p>
    </section>
  </div>
  {replay && <Replay key={session} match={replay.result} blue={replay.blue} red={replay.red} preset="random" cosmetics={cosmetics} />}
  {live && <PlayView key={session} opponent={live.bot} cosmetics={cosmetics} onFinish={winner => void report(live.script, winner).catch(() => setNotice(t('战果登记失败。', 'Failed to record match result.')))} />}
  <section className="panel readout"><p className="eyebrow">SCRIPT LEADERBOARD</p><h3>{t('已发布脚本排行榜', 'Published Scripts Leaderboard')}</h3><div className="table-scroll"><table><thead><tr><th>{t('策略', 'Script')}</th><th>{t('作者', 'Author')}</th><th>{t('胜 / 负 / 平', 'W / L / D')}</th><th>Elo</th><th>{t('行动', 'Action')}</th></tr></thead><tbody>
    {[...scripts].sort((a, b) => b.elo - a.elo).map(s => <tr key={s.id}><td>{s.name}</td><td>{s.authorName} {s.userId && <span className="uid-badge mono">{shortUid(s.userId)}</span>}</td><td className="mono">{s.wins} / {s.losses} / {s.draws}</td><td className="mono">{s.elo}</td><td><button disabled={busy || (!manual && validation?.ok === false)} onClick={() => { setOpponent(s); void task(() => start(s)); }}>{t('挑战/观战', 'Challenge')}</button></td></tr>)}
  </tbody></table></div></section></>;
}