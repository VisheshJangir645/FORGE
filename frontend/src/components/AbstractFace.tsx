import React, { useEffect, useState, useRef } from 'react';
import styles from './AbstractFace.module.css';
import type { AssistantState, ThinkingPreset } from '../types';
import { pickPreset } from '../utils/presetPicker';
import { MESH_FACETS } from '../faceMesh.data';

export const THINKING_PRESETS: ThinkingPreset[] = [
  { id: '1', palette: [], jitterAmount: 4, jitterSpeed: 600, ripplePattern: 'center-out', pulseEasing: 'ease-in-out', pulseDuration: 800 },
  { id: '2', palette: [], jitterAmount: 8, jitterSpeed: 400, ripplePattern: 'random', pulseEasing: 'linear', pulseDuration: 500 },
  { id: '3', palette: [], jitterAmount: 2, jitterSpeed: 800, ripplePattern: 'top-down', pulseEasing: 'ease', pulseDuration: 1200 },
  { id: '4', palette: [], jitterAmount: 6, jitterSpeed: 500, ripplePattern: 'spiral', pulseEasing: 'ease-out', pulseDuration: 700 }
];

const SPHERES = [
  { cx: 100, cy: 150, r: 25, fill: "url(#grad-orange)", delay: '0s' },
  { cx: 500, cy: 120, r: 20, fill: "url(#grad-pink)", delay: '-1s' },
  { cx: 200, cy: 80, r: 18, fill: "url(#grad-cool)", delay: '-2s' },
  { cx: 400, cy: 50, r: 15, fill: "url(#grad-orange)", delay: '-0.5s' },
  { cx: 120, cy: 220, r: 12, fill: "url(#grad-pink)", delay: '-1.5s' },
  { cx: 480, cy: 250, r: 14, fill: "url(#grad-orange)", delay: '-2.5s' },
  { cx: 520, cy: 180, r: 10, fill: "url(#grad-cool)", delay: '-0.8s' },
  { cx: 80, cy: 100, r: 8, fill: "url(#grad-pink)", delay: '-1.2s' },
  { cx: 280, cy: 30, r: 12, fill: "url(#grad-orange)", delay: '-0.3s' },
];

const SHARDS = [
  { points: "200,300 280,340 275,345 195,305", color: "#e74c3c", delay: "0s" },   // Red, shorter
  { points: "220,280 290,320 287,323 218,283", color: "#f1c40f", delay: "-0.5s" }, // Yellow, shorter
  { points: "320,320 380,280 383,285 323,325", color: "#e74c3c", delay: "-1s" },   // Red, shorter
  { points: "340,340 400,300 402,302 342,342", color: "#ff007f", delay: "-1.5s" }  // Magenta, shorter
];

const FRAGMENTS = [
  { points: "90,280 110,290 80,310", color: "#e8f2eb", driftDelay: "-1s" },
  { points: "60,350 75,360 50,380", color: "#347c7c", driftDelay: "0s" },
  { points: "40,420 55,410 45,430", color: "#a8407c", driftDelay: "-2s" },
  { points: "100,480 115,490 90,510", color: "#4a9c8c", driftDelay: "-0.5s" },
  { points: "120,530 135,520 110,550", color: "#b89c3c", driftDelay: "-1.5s" },
  { points: "150,570 160,560 140,580", color: "#4062a8", driftDelay: "-0.8s" }
];

interface Props {
  state: AssistantState;
}

export const AbstractFace: React.FC<Props> = ({ state }) => {
  const [presetIndex, setPresetIndex] = useState<number>(0);
  const lastPresetRef = useRef<number | null>(null);

  useEffect(() => {
    if (state === 'thinking') {
      const newIndex = pickPreset(lastPresetRef.current, THINKING_PRESETS);
      setPresetIndex(newIndex);
      lastPresetRef.current = newIndex;
    }
  }, [state]);

  const preset = THINKING_PRESETS[presetIndex];
  let jitterAmount = 0;
  let transitionSpeed = "0.8s";
  
  if (state === 'error') {
    transitionSpeed = "1s";
  } else if (state === 'responding') {
    transitionSpeed = "0.4s";
  } else if (state === 'thinking') {
    jitterAmount = preset.jitterAmount;
    transitionSpeed = `${preset.pulseDuration}ms`;
  }

  const svgRef = useRef<SVGSVGElement>(null);
  
  useEffect(() => {
    if (state !== 'thinking') {
      const elements = svgRef.current?.querySelectorAll('.jitterable');
      elements?.forEach((el) => {
        (el as SVGElement).style.setProperty('--jitter-x', '0px');
        (el as SVGElement).style.setProperty('--jitter-y', '0px');
      });
      return;
    }

    let animationFrame: number;
    let lastUpdate = 0;
    
    const updateJitter = (timestamp: number) => {
      if (timestamp - lastUpdate > preset.jitterSpeed) {
        lastUpdate = timestamp;
        const elements = svgRef.current?.querySelectorAll('.jitterable');
        elements?.forEach((el) => {
          const rx = (Math.random() * 2 - 1) * jitterAmount;
          const ry = (Math.random() * 2 - 1) * jitterAmount;
          (el as SVGElement).style.setProperty('--jitter-x', `${rx}px`);
          (el as SVGElement).style.setProperty('--jitter-y', `${ry}px`);
        });
      }
      animationFrame = requestAnimationFrame(updateJitter);
    };
    
    animationFrame = requestAnimationFrame(updateJitter);
    return () => cancelAnimationFrame(animationFrame);
  }, [state, preset.jitterSpeed, jitterAmount]);

  return (
    <div className={`${styles.container} ${styles[`state-${state}`]}`}>
      <svg ref={svgRef} className={styles.faceSvg} viewBox="0 0 600 800" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="grad-orange" cx="30%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffd8b1" />
            <stop offset="50%" stopColor="#f39c12" />
            <stop offset="100%" stopColor="#d35400" />
          </radialGradient>
          <radialGradient id="grad-pink" cx="30%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffb1cc" />
            <stop offset="50%" stopColor="#e84393" />
            <stop offset="100%" stopColor="#b71540" />
          </radialGradient>
          <radialGradient id="grad-cool" cx="30%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#b1d8ff" />
            <stop offset="50%" stopColor="#3498db" />
            <stop offset="100%" stopColor="#2980b9" />
          </radialGradient>
          
          <pattern id="speckle" width="40" height="40" patternUnits="userSpaceOnUse">
            <circle cx="10" cy="10" r="1.5" fill="rgba(0,0,0,0.15)" />
            <circle cx="30" cy="25" r="2" fill="rgba(0,0,0,0.1)" />
            <circle cx="20" cy="5" r="1" fill="rgba(0,0,0,0.2)" />
            <circle cx="5" cy="35" r="1.5" fill="rgba(0,0,0,0.15)" />
            <circle cx="25" cy="35" r="2.5" fill="rgba(0,0,0,0.08)" />
          </pattern>
        </defs>

        {/* Base Mesh */}
        <g id="mesh">
          {MESH_FACETS.map((poly, idx) => (
            <g key={idx} className={`${styles.polygon} jitterable`} style={{ '--transition-speed': transitionSpeed } as React.CSSProperties}>
              <polygon points={poly.points} fill={poly.color} />
              {poly.region === 'cranium' && (
                <polygon points={poly.points} fill="url(#speckle)" />
              )}
            </g>
          ))}
        </g>

        {/* Detached Fragments */}
        <g id="fragments">
          {FRAGMENTS.map((frag, idx) => (
            <polygon
              key={idx}
              points={frag.points}
              className={`${styles.polygon} ${styles.fragment} jitterable`}
              style={{
                '--facet-color': frag.color,
                '--drift-delay': frag.driftDelay,
                '--transition-speed': transitionSpeed
              } as React.CSSProperties}
            />
          ))}
        </g>

        {/* Glasses */}
        <g id="glasses" className={`${styles.glasses} jitterable`} style={{ '--transition-speed': transitionSpeed } as React.CSSProperties}>
          <rect x="150" y="300" width="120" height="90" rx="20" fill="none" stroke="#fdfbf7" strokeWidth="18" />
          <rect x="330" y="300" width="120" height="90" rx="20" fill="none" stroke="#fdfbf7" strokeWidth="18" />
          <line x1="270" y1="340" x2="330" y2="340" stroke="#fdfbf7" strokeWidth="18" />
          <line x1="150" y1="320" x2="80" y2="300" stroke="#fdfbf7" strokeWidth="14" />
          <line x1="450" y1="320" x2="520" y2="300" stroke="#fdfbf7" strokeWidth="14" />
        </g>

        {/* Shard Splinters */}
        <g id="shards">
          {SHARDS.map((shard, idx) => (
            <polygon
              key={idx}
              points={shard.points}
              className={`${styles.shard} jitterable`}
              style={{
                fill: shard.color,
                '--anim-delay': shard.delay,
                '--transition-speed': transitionSpeed
              } as React.CSSProperties}
            />
          ))}
        </g>

        {/* Hovering Spheres */}
        <g id="spheres">
          {SPHERES.map((sphere, idx) => (
            <circle
              key={idx}
              cx={sphere.cx}
              cy={sphere.cy}
              r={sphere.r}
              fill={sphere.fill}
              className={`${styles.sphere} jitterable`}
              style={{
                '--anim-delay': sphere.delay,
                '--transition-speed': transitionSpeed
              } as React.CSSProperties}
            />
          ))}
        </g>
      </svg>
    </div>
  );
};
