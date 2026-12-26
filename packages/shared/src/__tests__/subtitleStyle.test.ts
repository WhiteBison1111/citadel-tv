import { describe, expect, it } from 'vitest';
import {
  SUBTITLE_BG_COLOR_PRESETS,
  defaultOpacityPctForStyle,
  resolveSubtitleBgCss,
  resolveSubtitleBgOpacityPct,
} from '../subtitleStyle.js';

describe('subtitleStyle', () => {
  it('provides 9 background color presets including Black, Navy, Forest, and White', () => {
    expect(SUBTITLE_BG_COLOR_PRESETS.length).toBe(9);
    const hexes = SUBTITLE_BG_COLOR_PRESETS.map((p) => p.hex);
    expect(hexes).toContain('#000000');
    expect(hexes).toContain('#0f172a');
    expect(hexes).toContain('#052e16');
    expect(hexes).toContain('#ffffff');
  });

  it('maps legacy backgroundOpacity presets when backgroundOpacityPct is unset', () => {
    expect(defaultOpacityPctForStyle('none')).toBe(0);
    expect(defaultOpacityPctForStyle('semi')).toBe(62);
    expect(defaultOpacityPctForStyle('pill')).toBe(78);
    expect(defaultOpacityPctForStyle('solid')).toBe(94);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'semi' })).toBe(62);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'pill' })).toBe(78);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'solid' })).toBe(94);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'none' })).toBe(0);
  });

  it('prefers explicit backgroundOpacityPct and clamps to 0..100', () => {
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'semi', backgroundOpacityPct: 50 })).toBe(50);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'none', backgroundOpacityPct: 40 })).toBe(40);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'solid', backgroundOpacityPct: 0 })).toBe(0);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'semi', backgroundOpacityPct: 140 })).toBe(100);
    expect(resolveSubtitleBgOpacityPct({ backgroundOpacity: 'semi', backgroundOpacityPct: -12 })).toBe(0);
  });

  it('formats rgba CSS for arbitrary hex colors and transparent for 0%', () => {
    expect(resolveSubtitleBgCss({ backgroundOpacity: 'none', backgroundColor: '#0f172a' })).toBe('transparent');
    expect(
      resolveSubtitleBgCss({ backgroundOpacity: 'semi', backgroundOpacityPct: 50, backgroundColor: '#052e16' }),
    ).toBe('rgba(5,46,22,0.50)');
    expect(
      resolveSubtitleBgCss({ backgroundOpacity: 'solid', backgroundOpacityPct: 100, backgroundColor: '#ffffff' }),
    ).toBe('rgba(255,255,255,1.00)');
    expect(
      resolveSubtitleBgCss({ backgroundOpacity: 'semi', backgroundOpacityPct: 60, backgroundColor: 'not-a-hex' }),
    ).toBe('rgba(0,0,0,0.60)');
  });
});
