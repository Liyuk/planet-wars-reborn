import { useEffect } from 'react';
import type { AchievementDef } from '../core/progression';
import { soundEngine } from '../utils/sound';

export function AchievementToast({ achievement, onDismiss }: { achievement?: AchievementDef; onDismiss: () => void }) {
  useEffect(() => {
    if (!achievement) return;
    soundEngine.playAchievement();
    const timer = window.setTimeout(onDismiss, 4200);
    return () => window.clearTimeout(timer);
  }, [achievement, onDismiss]);
  return <div className="toast-region" aria-live="polite">{achievement && <div className="achievement-toast panel" key={achievement.id}>
    <span className="toast-icon">{achievement.icon}</span><div><p className="eyebrow">成就解锁 · +{achievement.xpReward} XP</p><b>{achievement.name}</b><p>{achievement.description}</p></div>
    <button aria-label="关闭成就提示" onClick={onDismiss}>×</button>
  </div>}</div>;
}