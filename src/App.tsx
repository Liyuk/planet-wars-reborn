import { lazy, Suspense, useCallback, useState } from 'react';
import { loadUserProfile, loginOrRegister, logoutUser } from './core/auth';
import { getRankForXp, loadProgression, recordSpectateMatch, type AchievementDef, type ProgressionUpdateResult } from './core/progression';
import { soundEngine } from './utils/sound';
import { AchievementToast } from './components/AchievementToast';
import { ArenaView } from './components/ArenaView';
import { Modal } from './components/Modal';
import { PlayView } from './components/PlayView';
import { ProgressionModal } from './components/ProgressionModal';
import { RoguelikeView } from './components/RoguelikeView';
import { SpectateView } from './components/SpectateView';
import type { SpectateConfig } from './components/gameSetup';

const WorkshopView = lazy(() => import('./components/WorkshopView').then(module => ({ default: module.WorkshopView })));

const tabs = [
  { id: 'play', icon: '◈', title: '人机对战', label: 'PLAYER VS AI', detail: '集结舰队、占领星球，在有限回合内扩张你的星际势力。' },
  { id: 'roguelike', icon: '⚔️', title: '星海肉鸽', label: 'ROGUELIKE SPIRE', detail: '六层星海爬塔与每日种子挑战，构筑遗物与指挥官技能。' },
  { id: 'spectate', icon: '◎', title: '赛博斗蛐蛐', label: 'AI VS AI', detail: '让两位 AI 指挥官同场较量，逐回合回放战术细节。' },
  { id: 'workshop', icon: '⌘', title: '脚本工坊 & 异步对战', label: 'BOT WORKSHOP', detail: '调校战术、编写规则，然后向玩家的策略发起挑战。' },
  { id: 'arena', icon: '▦', title: '本地跑分赛', label: 'LOCAL ARENA', detail: '在浏览器中运行循环赛，比较各位 AI 指挥官的 Elo 和对阵胜率。' },
] as const;
type Tab = typeof tabs[number]['id'];

export default function App() {
  const [tab, setTab] = useState<Tab>('play');
  const [modal, setModal] = useState<'login' | 'progress' | 'rules' | null>(null);
  const [user, setUser] = useState(loadUserProfile);
  const [nickname, setNickname] = useState('');
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [progress, setProgress] = useState(loadProgression);
  const [toasts, setToasts] = useState<AchievementDef[]>([]);
  const [spectate, setSpectate] = useState<SpectateConfig>();
  const dismiss = useCallback(() => setToasts(queue => queue.slice(1)), []);
  const onProgress = useCallback((result: ProgressionUpdateResult) => {
    setProgress(result.state);
    setUser(loadUserProfile());
    if (result.newlyUnlocked.length) setToasts(queue => [...queue, ...result.newlyUnlocked]);
  }, []);
  const page = tabs.find(item => item.id === tab) ?? tabs[0];
  const rank = getRankForXp(progress.xp);
  const cosmetics = { themeId: progress.equippedTheme, fleetSkinId: progress.equippedSkin };
  function login() { const profile = loadUserProfile() ?? user; setNickname(profile?.nickname ?? ''); setModal('login'); }
  function activate(next: Tab) {
    if (next === tab) return;
    setSpectate(undefined); setTab(next); soundEngine.playClick();
  }
  return <><header className="site-header"><div className="header-inner">
    <div className="brand"><span className="brand-logo" aria-hidden="true">◈</span><div><h1>Planet Wars Reborn</h1><p>· 2010 Google AI Challenge 重构版</p></div></div>
    <div className="header-actions controls"><button className="login-pill" onClick={login}><span className="status-dot" />{user?.nickname ?? '指挥官登录'}</button>
      <button aria-pressed={muted} onClick={() => { soundEngine.setMuted(!muted); setMuted(!muted); if (muted) soundEngine.playClick(); }}>{muted ? '音效：关' : '音效：开'}</button>
      <button onClick={() => setModal('progress')}>成就 / 皮肤</button><button onClick={() => setModal('rules')}>规则</button></div>
  </div></header>
  <main className="shell"><nav className="nav-tabs" aria-label="游戏模式">{tabs.map(t => <button key={t.id} aria-current={t.id === tab ? 'page' : undefined} onClick={() => activate(t.id)}><span aria-hidden="true">{t.icon}</span> {t.title}</button>)}</nav>
    <section className="page-heading"><div><p className="eyebrow">COMMAND CONSOLE / {page.label}</p><h2>{page.title}</h2><p>{page.detail}</p></div>
      <button className="rank-chip" onClick={() => setModal('progress')}><span style={{ color: rank.color }}>Lv.{rank.level} · {rank.title}</span><b className="mono">{progress.xp} XP</b></button></section>
    {tab === 'play' && <PlayView cosmetics={cosmetics} onProgress={onProgress} />}
    {tab === 'roguelike' && <RoguelikeView themeId={cosmetics.themeId} fleetSkinId={cosmetics.fleetSkinId} onAchievements={unlocked => { if (unlocked.length) setToasts(queue => [...queue, ...unlocked]); }} />}
    {tab === 'spectate' && <SpectateView initialConfig={spectate} cosmetics={cosmetics} onProgress={onProgress} />}
    {tab === 'workshop' && <Suspense fallback={<p className="panel standby" role="status">正在加载脚本工坊…</p>}><WorkshopView user={user} onLogin={login} onProgress={onProgress} cosmetics={cosmetics} /></Suspense>}
    {tab === 'arena' && <ArenaView onProgress={onProgress} onSpectate={config => { onProgress(recordSpectateMatch()); setSpectate(config); setTab('spectate'); }} />}
    <footer><span>PLANET WARS REBORN</span><span>2010 GOOGLE AI CHALLENGE</span></footer>
  </main>
  {modal === 'login' && <Modal title={user ? '指挥官档案' : '指挥官登录'} onClose={() => setModal(null)}><p className="hint">昵称用于显示你的战绩和发布的脚本。身份记录保存在此浏览器。</p>
    <form onSubmit={ev => { ev.preventDefault(); setUser(loginOrRegister(nickname)); setModal(null); }}>
      <label>指挥官昵称<input autoFocus required maxLength={24} value={nickname} onChange={ev => setNickname(ev.target.value)} /></label>
      <div className="controls form-fields"><button className="primary" type="submit">{user ? '保存昵称' : '进入控制台'}</button>
        {user && <button type="button" onClick={() => { logoutUser(); setUser(null); setModal(null); }}>退出登录</button>}</div>
    </form></Modal>}
  {modal === 'progress' && <ProgressionModal state={progress} onEquip={setProgress} onClose={() => setModal(null)} />}
  {modal === 'rules' && <Modal title="星际交战规则" onClose={() => setModal(null)}><ul className="rules">
    <li>蓝方与红方同时下达舰队指令。舰队飞行时间是星球距离向上取整的回合数。</li>
    <li>己方星球每回合补充等于产能的舰船，中立星球不产舰。舰队抵达时，各阵营合计兵力，最高者扣除第二名的兵力后占领星球；最高兵力平手则原主保留星球，守军归零。</li>
    <li>消灭对方所有舰船即可获胜。到达回合上限时，舰船总数较多的一方胜利。</li>
    <li>点击己方星球选择，Shift 追加或取消单选；拖动空白处框选。点击非己方星球、右击目标或从己方星球拖到目标可排队下令。</li>
    <li><kbd>1</kbd>–<kbd>4</kbd> 调整出兵比例，<kbd>Space</kbd> 推进一回合，<kbd>Esc</kbd> 清除选择与待发指令。滚轮缩放，中键拖动或在空白处右键拖动可平移。</li>
  </ul></Modal>}
  <AchievementToast achievement={toasts[0]} onDismiss={dismiss} />
  </>;
}