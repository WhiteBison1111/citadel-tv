import React, { useMemo } from 'react';
import { useAppStore } from '../store/useAppStore';
import { isTvPlatform } from '../lib/platform';

interface Floater {
  emoji: string;
  left: number;
  top: number;
  size: number;
  delay: number;
  duration: number;
  opacity: number;
  drift: number;
}

const THEME_FLOATERS: Record<string, string[]> = {
  christmas: ['❄', '❄', '✦', '🎄', '🎁', '❄', '⭐', '❄'],
  new_years: ['✦', '✧', '🎆', '✨', '✧', '🎇', '✦', '✨'],
  fall: ['🍂', '🍁', '🍃', '🍂', '🍁', '🍂', '🍃', '🍁'],
  halloween: ['🎃', '👻', '🦇', '🕸', '🎃', '💀', '🦇', '👻'],
  valentines: ['💖', '💕', '💘', '💗', '💖', '💞', '💕', '💗'],
  summer: ['☀', '🌴', '🌊', '☀', '🍦', '🌺', '☀', '🌊'],
  spring: ['🌸', '🌷', '🌼', '🦋', '🌸', '🌿', '🌷', '🌼'],
  winter: ['❄', '❄', '✧', '❄', '⛄', '✧', '❄', '❄'],
};

function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export const SeasonalBackdrop: React.FC = () => {
  const { appearance } = useAppStore();
  const theme = appearance.seasonalTheme ?? 'none';
  const effectsEnabled = appearance.seasonalEffects !== false;

  const isTv = isTvPlatform();
  const floaters = useMemo<Floater[]>(() => {
    const emojis = THEME_FLOATERS[theme];
    if (!emojis || !effectsEnabled || isTv) return [];
    return Array.from({ length: 22 }, (_, i) => {
      const r1 = seeded(i + 1);
      const r2 = seeded(i + 41);
      const r3 = seeded(i + 97);
      return {
        emoji: emojis[i % emojis.length],
        left: Math.round(r1 * 100),
        top: Math.round(r2 * 100),
        size: theme === 'christmas' || theme === 'winter' ? 10 + Math.round(r3 * 16) : 14 + Math.round(r3 * 20),
        delay: Math.round(r1 * 12),
        duration: 14 + Math.round(r2 * 18),
        opacity: 0.22 + r3 * 0.38,
        drift: Math.round((r2 - 0.5) * 80),
      };
    });
  }, [theme, effectsEnabled, isTv]);

  if (theme === 'none') return null;

  return (
    <div
      aria-hidden="true"
      data-season-backdrop={theme}
      className="season-backdrop pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* Layered ambient tint unique to each season */}
      <div className="season-ambient absolute inset-0" />
      {effectsEnabled && !isTv && (
        <div className="absolute inset-0">
          {floaters.map((f, i) => (
            <span
              key={`${theme}-${i}`}
              className="season-floater absolute select-none"
              style={{
                left: `${f.left}%`,
                top: `${f.top}%`,
                fontSize: `${f.size}px`,
                opacity: f.opacity,
                animationDelay: `${f.delay}s`,
                animationDuration: `${f.duration}s`,
                ['--season-drift' as string]: `${f.drift}px`,
              }}
            >
              {f.emoji}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
