import type { ThinkingPreset } from '../types';

export function pickPreset(lastIndex: number | null, presets: ThinkingPreset[]): number {
  if (presets.length <= 1) return 0;
  
  let nextIndex: number;
  do {
    nextIndex = Math.floor(Math.random() * presets.length);
  } while (nextIndex === lastIndex);
  
  return nextIndex;
}
