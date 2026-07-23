export type AssistantState = 'idle' | 'thinking' | 'responding' | 'error';

export interface ThinkingPreset {
  id: string;
  palette: string[];     // Array of colors (e.g. hex codes) for the facets
  jitterAmount: number;  // Pixel offset max for positional jitter
  jitterSpeed: number;   // Duration of one jitter cycle (ms)
  ripplePattern: 'center-out' | 'top-down' | 'spiral' | 'random';
  pulseEasing: string;   // CSS easing function
  pulseDuration: number; // Duration of one pulse cycle (ms)
}
