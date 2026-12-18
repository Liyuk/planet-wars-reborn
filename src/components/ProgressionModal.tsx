import { useEffect, useState } from 'react';
import { ACHIEVEMENTS, equipFleetSkin, equipTheme, FLEET_SKINS, getRankForXp, RANKS, THEMES, type ProgressionState } from '../core/progression';
import { fetchLeaderboard, isWorkerConfigured, type LeaderboardEntry } from '../utils/workerApi';
import { ALL_BOTS } from './gameSetup';
import { loadHall, type HallEntry } from './PlayView';
import { Modal } from './Modal';

export function ProgressionModal({ state, onEquip, onClose }: { state: ProgressionState; onEquip: (state: ProgressionState) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'progress' | 'local' | 'global'>('progress');
  const [global, setGlobal] = useState<LeaderboardEntry[] | null>(null);
  const [local] = useState(loadHall);
  const rank = getRankForXp(state.xp), next = RANKS.find(r => r.level === rank.level + 1);
  useEffect(() => {
    if (tab !== 'global') return;
    let ignore = false;
    void fetchLeaderboard().then(entries => { if (!ignore) setGlobal(entries); });
    return () => { ignore = true; };
  }, [tab]);
  function scores(entries: readonly HallEntry[]) {
    return entries.length ? <div className="table-scroll"><table><thead><tr><th>指挥官</th><th>对手</th><th>回合</th><th>得分</th></tr></thead><tbody>
      {entries.map((e, i) => <tr key={i}><td>{e.nickname}</td><td>{ALL_BOTS.find(b => b.info.id === e.botId)?.info.name ?? e.botId}</td><td>{e.turns}</td><td className="mono blue">{e.score}</td></tr>)}
    </tbody></table></div> : <p className="hint">暂无胜场记录。完成一场人机胜利来登榜。</p>;
  }
  return <Modal title="成就与舰队外观" onClose={onClose}>
    <div className="rank-line"><b style={{ color: rank.color }}>Lv.{rank.level} · {rank.title}</b><span className="mono">{state.xp} {next ? `/ ${next.minXp}` : ''} XP</span></div>
    <progress aria-label="军衔经验进度" value={next ? state.xp - rank.minXp : 1} max={next ? next.minXp - rank.minXp : 1} />
    <p className="hint">人机：{state.wins} 胜 / {state.losses} 负 / {state.draws} 平</p>
    <div className="segmented controls"><button aria-pressed={tab === 'progress'} onClick={() => setTab('progress')}>成就与外观</button>
      <button aria-pressed={tab === 'local'} onClick={() => setTab('local')}>本地名人堂</button>
      {isWorkerConfigured() && <button aria-pressed={tab === 'global'} onClick={() => setTab('global')}>全球排行榜</button>}</div>
    {tab === 'progress' && <><h3>成就 · {state.unlockedAchievements.length} / {ACHIEVEMENTS.length}</h3>
      <div className="achievement-grid">{ACHIEVEMENTS.map(a => {
        const earned = state.unlockedAchievements.includes(a.id);
        return <article className={earned ? 'earned' : ''} key={a.id}><b>{a.icon} {a.name}</b><p>{a.description}</p><small>{earned ? '已达成' : '未解锁'} · +{a.xpReward} XP</small></article>;
      })}</div>
      <h3>主题</h3><div className="cosmetics-grid">{Object.values(THEMES).map(t => <article key={t.id}>
        <b style={{ color: t.accent }}>{t.name}</b><p>{t.unlockHint}</p><button disabled={!state.unlockedThemes.includes(t.id) || state.equippedTheme === t.id} onClick={() => onEquip(equipTheme(t.id))}>{state.equippedTheme === t.id ? '使用中' : state.unlockedThemes.includes(t.id) ? '装备主题' : '未解锁'}</button>
      </article>)}</div><h3>舰队皮肤</h3><div className="cosmetics-grid">{Object.values(FLEET_SKINS).map(s => <article key={s.id}>
        <b>{s.name}</b><p>{s.unlockHint}</p><button disabled={!state.unlockedSkins.includes(s.id) || state.equippedSkin === s.id} onClick={() => onEquip(equipFleetSkin(s.id))}>{state.equippedSkin === s.id ? '使用中' : state.unlockedSkins.includes(s.id) ? '装备皮肤' : '未解锁'}</button>
      </article>)}</div></>}
    {tab === 'local' && <><h3>本地名人堂</h3>{scores(local)}</>}
    {tab === 'global' && <><h3>全球排行榜</h3><p className="hint">服务不可达时可能显示本地缓存成绩。</p>{global ? scores(global) : <p>正在加载…</p>}</>}
  </Modal>;
}