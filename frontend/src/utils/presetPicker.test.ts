import { describe, it, expect } from 'vitest';
import { pickPreset } from './presetPicker';
import type { ThinkingPreset } from '../types';

// Mock presets for testing
const mockPresets: ThinkingPreset[] = [
  { id: '1', palette: [], jitterAmount: 0, jitterSpeed: 0, ripplePattern: 'random', pulseEasing: 'linear', pulseDuration: 100 },
  { id: '2', palette: [], jitterAmount: 0, jitterSpeed: 0, ripplePattern: 'random', pulseEasing: 'linear', pulseDuration: 100 },
  { id: '3', palette: [], jitterAmount: 0, jitterSpeed: 0, ripplePattern: 'random', pulseEasing: 'linear', pulseDuration: 100 },
  { id: '4', palette: [], jitterAmount: 0, jitterSpeed: 0, ripplePattern: 'random', pulseEasing: 'linear', pulseDuration: 100 },
];

describe('pickPreset', () => {
  it('never picks the same preset twice in a row', () => {
    let lastIndex: number | null = null;
    
    for (let i = 0; i < 100; i++) {
      const nextIndex = pickPreset(lastIndex, mockPresets);
      if (lastIndex !== null) {
        expect(nextIndex).not.toBe(lastIndex);
      }
      lastIndex = nextIndex;
    }
  });

  it('returns 0 if there is only 1 preset', () => {
    const singlePresetList = [mockPresets[0]];
    expect(pickPreset(0, singlePresetList)).toBe(0);
    expect(pickPreset(null, singlePresetList)).toBe(0);
  });
});
