import type { SubtitleStyleSettings } from './types.js';

export interface SubtitleBgColorPreset {
  hex: string;
  label: string;
}

export const SUBTITLE_BG_COLOR_PRESETS: readonly SubtitleBgColorPreset[] = [
  { hex: '#000000', label: 'Black' },
  { hex: '#18181b', label: 'Charcoal' },
  { hex: '#334155', label: 'Slate' },
  { hex: '#0f172a', label: 'Navy' },
  { hex: '#1e1b4b', label: 'Indigo' },
  { hex: '#052e16', label: 'Forest' },
  { hex: '#450a0a', label: 'Burgundy' },
  { hex: '#292524', label: 'Espresso' },
  { hex: '#ffffff', label: 'White' },
] as const;

export function defaultOpacityPctForStyle(
  style: SubtitleStyleSettings['backgroundOpacity'],
): number {
  switch (style) {
    case 'none':
      return 0;
    case 'solid':
      return 94;
    case 'pill':
      return 78;
    default:
      return 62;
  }
}

export function resolveSubtitleBgOpacityPct(
  style: Pick<SubtitleStyleSettings, 'backgroundOpacity' | 'backgroundOpacityPct'>,
): number {
  if (typeof style.backgroundOpacityPct === 'number' && Number.isFinite(style.backgroundOpacityPct)) {
    return Math.max(0, Math.min(100, Math.round(style.backgroundOpacityPct)));
  }
  return defaultOpacityPctForStyle(style.backgroundOpacity);
}

export function resolveSubtitleBgCss(
  style: Pick<SubtitleStyleSettings, 'backgroundOpacity' | 'backgroundOpacityPct' | 'backgroundColor'>,
): string {
  const pct = resolveSubtitleBgOpacityPct(style);
  if (pct <= 0) return 'transparent';
  const rawHex = (style.backgroundColor ?? '#000000').trim();
  const validHex = /^#[0-9a-fA-F]{6}$/.test(rawHex) ? rawHex : '#000000';
  const r = parseInt(validHex.slice(1, 3), 16);
  const g = parseInt(validHex.slice(3, 5), 16);
  const b = parseInt(validHex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${(pct / 100).toFixed(2)})`;
}
