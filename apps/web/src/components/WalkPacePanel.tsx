import { describePace, type WalkLearningSettings } from '@transit/app-core';
import type { CalibrationSummary } from '@transit/engine';

interface Props {
  settings: WalkLearningSettings;
  summary: CalibrationSummary;
  /** The last thing that happened to a watched walk, in plain words, or empty. */
  message: string;
  onToggle: (learn: boolean) => void;
  onReset: () => void;
}

/** Whether walks are learned from, what has been learned, and a way to forget it. Everything stays in this browser. */
export function WalkPacePanel({ settings, summary, message, onToggle, onReset }: Props) {
  return (
    <details className="walkpace">
      <summary>Your walking pace</summary>
      <label className="check">
        <input type="checkbox" checked={settings.learn} onChange={(e) => onToggle(e.target.checked)} />
        <span>Learn from my walks while I follow a journey</span>
      </label>
      <p className="status">{describePace(summary)}</p>
      {message && <p className="status" aria-live="polite">{message}</p>}
      <p className="status">
        Only how much faster or slower each walk was than planned is kept, on this device. No places and no times. Walks that
        are interrupted, or where your position was lost, are ignored. Walking times in new plans use what has been learned.
      </p>
      <button type="button" disabled={summary.n === 0} onClick={() => { if (window.confirm('Forget everything learned about your walking pace?')) onReset(); }}>Forget my pace</button>
    </details>
  );
}
