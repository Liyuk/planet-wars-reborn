import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '../core/auth';
import { loadUserProfile } from '../core/auth';
import { createStrategyBot, normalizeStrategyConfig, rollRandomStrategy, STARTER_SCRIPT_TEMPLATES, STRATEGY_PRESETS, validateCustomScript, type StrategyConfig } from '../core/customBot';
import { createBotView, createInitialState, createSnapshot, stepTurn, type MatchResult } from '../core/engine';
import { recordScriptUpload, type ProgressionUpdateResult } from '../core/progression';
import type { Bot } from '../core/types';
import { fetchScripts, isWorkerConfigured, reportScriptMatch, rollRandomOpponentScript, uploadScript, type UploadedScript } from '../utils/workerApi';
import { ALL_BOTS, makeMap, newSeed } from './gameSetup';
import { createIsolatedBot } from './isolatedBot';
import { PlayView } from './PlayView';
import { Replay, type Cosmetics } from './Replay';

type Mode = 'preset' | 'roll' | 'js';
const strategyNames: Record<keyof StrategyConfig, string> = { aggression: '侵略', expansion: '扩张', defense: '防御', sniping: '狙击', frontline: '前线调度', sendRatio: '出兵比例' };
const initial = STRATEGY_PRESETS[0];
const toOutcome = (winner: MatchResult['winner'], player: 1 | 2) => winner === 'draw' ? 'draw' : winner === player ? 'win' : 'loss';
async function opponentBot(script: UploadedScript): Promise<Bot> {
  return script.mode === 'js' ? createIsolatedBot(script.id, script.name, script.code ?? '') :
    createStrategyBot(script.id, script.name, normalizeStrategyConfig(script.strategyConfig ?? {}));
}

export function WorkshopView({ user, onLogin, onProgress, cosmetics }: { user: UserProfile | null; onLogin: () => void; onProgress: (r: ProgressionUpdateResult) => void; cosmetics: Cosmetics }) {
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
    catch (err) { if (mounted.current) setNotice(err instanceof Error ? err.message : '操作失败，请重试。'); }
    finally { if (mounted.current) setBusy(false); }
  }
  const myBot = () => mode === 'js' ? createIsolatedBot('draft-js', name || '我的脚本', code) : Promise.resolve(createStrategyBot('draft-config', name || '我的脚本', config));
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
    if (mounted.current) setNotice(`对战已记录 · 对手${({ win: '胜', loss: '负', draw: '平' })[toOutcome(winner, 2)]}`);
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
    setPublished({ id: script.id, fingerprint, userId: script.userId }); setNotice(`已发布：${script.name}`); await refresh();
  }
  return <><div className="workshop-grid">
    <section className="panel readout"><p className="eyebrow">TACTICS LAB / 策略设计台</p><h2>脚本工坊</h2>
      <div className="segmented controls" aria-label="创建模式">{([['preset', '预设战术流派'], ['roll', '🎲 Roll 策略'], ['js', '自定义 JS 规则']] as const).map(([id, text]) => <button key={id} aria-pressed={id === mode} onClick={() => { setMode(id); if (id === 'preset') pick(preset); }}>{text}</button>)}</div>
      <div className="controls form-fields"><label>策略名称<input maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label><label>策略简介<input maxLength={160} value={description} onChange={e => setDescription(e.target.value)} /></label></div>
      {mode !== 'js' ? <>
        {mode === 'preset' ? <label>战术流派<select value={preset} onChange={e => pick(e.target.value)}>{STRATEGY_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label> : <button onClick={gacha}>🎲 生成随机策略</button>}
        <div className="slider-grid">{(Object.keys(strategyNames) as (keyof StrategyConfig)[]).map(key => <label key={key}><span>{strategyNames[key]} <b className="mono blue">{Math.round(config[key] * 100)}%</b></span>
          <input type="range" min={key === 'sendRatio' ? 0.25 : 0} max={key === 'sendRatio' ? 0.95 : 1} step={0.01} value={config[key]} onChange={e => setConfig(c => ({ ...c, [key]: Number(e.target.value) }))} /></label>)}</div>
      </> : <><label>加载模板<select value="" onChange={e => { const template = STARTER_SCRIPT_TEMPLATES.find(t => t.id === e.target.value); if (template) { setCode(template.code); setName(template.name); setDescription(template.description); } }}>
        <option value="" disabled>选择 JS 模板</option>{STARTER_SCRIPT_TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>JS 编辑器<textarea className="mono" spellCheck={false} rows={13} value={code} onChange={e => setCode(e.target.value)} /></label>
        <p className={validation?.ok ? 'blue' : 'red'} role="status">{validation?.ok ? '✓ 通过关键词校验 · 执行时使用隔离 VM' : validation?.error}</p></>}
      <div className="controls"><button disabled={busy || validation?.ok === false} onClick={() => void task(() => start())}>本地试跑</button>
        <button className="primary" disabled={busy || validation?.ok === false} onClick={() => void task(publish)}>发布上传脚本</button></div>
    </section>
    <section className="panel readout"><p className="eyebrow">ASYNC PVP / 异步对战</p><h2>🎲 随机 Roll 对手脚本对战</h2>
      <label>对战方式<select value={manual ? 'manual' : 'script'} onChange={e => setManual(e.target.value === 'manual')}>
        <option value="script">我的脚本 vs 随机玩家脚本</option><option value="manual">我亲自手操 vs 随机玩家脚本</option></select></label>
      <div className="controls"><button disabled={busy} onClick={() => void task(async () => {
        const rival = await rollRandomOpponentScript(loadUserProfile()?.userId);
        if (!rival) throw new Error('对手池为空。');
        if (mounted.current) setOpponent(rival);
      })}>🎲 抽取对手</button><button className="primary" disabled={busy || !opponent || (!manual && validation?.ok === false)} onClick={() => void task(() => start(opponent))}>开始对战</button></div>
      {opponent && <div className="opponent-card"><b>{opponent.name}</b><p className="hint">{opponent.authorName} · Elo {opponent.elo}</p><p>{opponent.description}</p></div>}
      <p className="hint">{isWorkerConfigured() ? '已配置社区服务；服务不可达时使用本机数据。' : '离线模式 · 使用本机脚本与演示对手。'}</p>
      <p className="hint">战果自动登记到对手脚本；若用已发布且未修改的脚本出战，也会登记己方战果。</p>
      <p role="status">{busy ? '处理中…' : notice}</p>
    </section>
  </div>
  {replay && <Replay key={session} match={replay.result} blue={replay.blue} red={replay.red} preset="random" cosmetics={cosmetics} />}
  {live && <PlayView key={session} opponent={live.bot} cosmetics={cosmetics} onFinish={winner => void report(live.script, winner).catch(() => setNotice('战果登记失败。'))} />}
  <section className="panel readout"><p className="eyebrow">SCRIPT LEADERBOARD</p><h3>已发布脚本排行榜</h3><div className="table-scroll"><table><thead><tr><th>策略</th><th>作者</th><th>胜 / 负 / 平</th><th>Elo</th><th>行动</th></tr></thead><tbody>
    {[...scripts].sort((a, b) => b.elo - a.elo).map(s => <tr key={s.id}><td>{s.name}</td><td>{s.authorName}</td><td className="mono">{s.wins} / {s.losses} / {s.draws}</td><td className="mono">{s.elo}</td><td><button disabled={busy || (!manual && validation?.ok === false)} onClick={() => { setOpponent(s); void task(() => start(s)); }}>挑战/观战</button></td></tr>)}
  </tbody></table></div></section></>;
}