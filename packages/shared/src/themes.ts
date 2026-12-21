import type { SeasonalTheme } from './types.js';

export interface AccentThemePreset {
  id: string;
  label: string;
  color: string;
  color2?: string;
  group: 'classic' | 'vibrant' | 'pastel' | 'seasonal';
  seasonal?: SeasonalTheme;
}

export const ACCENT_THEME_PRESETS: AccentThemePreset[] = [
  { id: 'white', label: 'Pure White', color: '#ffffff', group: 'classic' },
  { id: 'gold', label: 'Cinema Gold', color: '#fcd34d', group: 'classic' },
  { id: 'amber', label: 'Sunset Amber', color: '#fb923c', group: 'classic' },
  { id: 'crimson', label: 'Velvet Rose', color: '#fb7185', group: 'classic' },
  { id: 'ruby', label: 'Cinema Red', color: '#ef4444', group: 'classic' },
  { id: 'violet', label: 'Royal Violet', color: '#a78bfa', group: 'classic' },
  { id: 'magenta', label: 'Neon Magenta', color: '#e879f9', group: 'classic' },
  { id: 'indigo', label: 'Midnight Indigo', color: '#818cf8', group: 'classic' },
  { id: 'blue', label: 'Arctic Blue', color: '#7dd3fc', group: 'classic' },
  { id: 'cyan', label: 'Electric Cyan', color: '#22d3ee', group: 'classic' },
  { id: 'teal', label: 'Ocean Teal', color: '#2dd4bf', group: 'classic' },
  { id: 'emerald', label: 'Live Emerald', color: '#6ee7b7', group: 'classic' },
  { id: 'coral', label: 'Coral Reef', color: '#ff8a80', group: 'vibrant' },
  { id: 'peach', label: 'Warm Peach', color: '#fdba74', group: 'pastel' },
  { id: 'lime', label: 'Lime Zest', color: '#bef264', group: 'vibrant' },
  { id: 'mint', label: 'Fresh Mint', color: '#86efac', group: 'pastel' },
  { id: 'mint-cream', label: 'Mint Cream', color: '#a7f3d0', group: 'pastel' },
  { id: 'olive', label: 'Olive Grove', color: '#a3b18a', group: 'pastel' },
  { id: 'sand', label: 'Desert Sand', color: '#e7c9a9', group: 'pastel' },
  { id: 'sky', label: 'Clear Sky', color: '#93c5fd', group: 'pastel' },
  { id: 'periwinkle', label: 'Periwinkle', color: '#c4b5fd', group: 'pastel' },
  { id: 'lilac', label: 'Lilac Haze', color: '#d8b4fe', group: 'pastel' },
  { id: 'blush', label: 'Rose Blush', color: '#fbcfe8', group: 'pastel' },
  { id: 'sakura', label: 'Sakura Pink', color: '#f9a8d4', group: 'pastel' },
  { id: 'champagne', label: 'Champagne', color: '#f5e1b8', group: 'classic' },
  { id: 'copper', label: 'Burnished Copper', color: '#d97706', group: 'vibrant' },
  { id: 'silver', label: 'Sterling Silver', color: '#cbd5e1', group: 'classic' },
  { id: 'slate', label: 'Blue Slate', color: '#94a3b8', group: 'classic' },
  { id: 'tangerine', label: 'Tangerine Pop', color: '#fb7185', color2: '#fb923c', group: 'vibrant' },
  { id: 'aurora', label: 'Aurora Borealis', color: '#34d399', color2: '#818cf8', group: 'vibrant' },
  { id: 'sunset', label: 'Miami Sunset', color: '#f472b6', color2: '#fbbf24', group: 'vibrant' },
  { id: 'winter-frost', label: 'Winter Frost', color: '#bae6fd', color2: '#c7d2fe', group: 'seasonal', seasonal: 'winter' },
  { id: 'holiday', label: 'Holiday Red & Holly', color: '#f87171', color2: '#4ade80', group: 'seasonal', seasonal: 'christmas' },
  { id: 'candy-cane', label: 'Candy Cane', color: '#fda4af', color2: '#f9fafb', group: 'seasonal', seasonal: 'christmas' },
  { id: 'pumpkin', label: 'Pumpkin Spice', color: '#fb923c', color2: '#b45309', group: 'seasonal', seasonal: 'fall' },
  { id: 'autumn-leaf', label: 'Autumn Leaf', color: '#f59e0b', color2: '#dc2626', group: 'seasonal', seasonal: 'fall' },
  { id: 'spooky-orange', label: 'Spooky Orange', color: '#f97316', color2: '#a855f7', group: 'seasonal', seasonal: 'halloween' },
  { id: 'valentine', label: 'Valentine Rose', color: '#fb7185', color2: '#f472b6', group: 'seasonal', seasonal: 'valentines' },
  { id: 'new-year-gold', label: 'New Year Gold', color: '#fde047', color2: '#facc15', group: 'seasonal', seasonal: 'new_years' },
  { id: 'firework', label: 'Firework Fizz', color: '#60a5fa', color2: '#f472b6', group: 'seasonal', seasonal: 'new_years' },
];

export interface SeasonalThemeDef {
  id: SeasonalTheme;
  label: string;
  emoji: string;
  description: string;
  accent: string;
  accent2: string;
  glow: string;
  suggestedAccent: string;
}

export const SEASONAL_THEME_DEFS: SeasonalThemeDef[] = [
  { id: 'none', label: 'No Seasonal Theme', emoji: '✨', description: 'Classic Citadel TV look', accent: '#ffffff', accent2: '#ffffff', glow: 'rgba(255,255,255,0.06)', suggestedAccent: 'white' },
  { id: 'christmas', label: 'Christmas', emoji: '🎄', description: 'Holiday red, pine green, snow & twinkle accents', accent: '#f87171', accent2: '#4ade80', glow: 'rgba(248,113,113,0.16)', suggestedAccent: 'holiday' },
  { id: 'new_years', label: 'New Year’s Eve', emoji: '🎆', description: 'Midnight navy with champagne gold and burst sparkle', accent: '#fde047', accent2: '#60a5fa', glow: 'rgba(253,224,71,0.18)', suggestedAccent: 'new-year-gold' },
  { id: 'fall', label: 'Cozy Fall', emoji: '🍂', description: 'Warm amber, pumpkin orange, and autumn leaf tones', accent: '#fb923c', accent2: '#b45309', glow: 'rgba(251,146,60,0.16)', suggestedAccent: 'pumpkin' },
  { id: 'halloween', label: 'Halloween', emoji: '🎃', description: 'Spooky orange, midnight purple, and glowing lights', accent: '#f97316', accent2: '#a855f7', glow: 'rgba(168,85,247,0.18)', suggestedAccent: 'spooky-orange' },
  { id: 'valentines', label: 'Valentine’s Day', emoji: '💖', description: 'Romantic rose, pink hearts, and soft love glow', accent: '#fb7185', accent2: '#f472b6', glow: 'rgba(251,113,133,0.18)', suggestedAccent: 'valentine' },
  { id: 'summer', label: 'Summer Vibes', emoji: '☀️', description: 'Sunny coral, ocean sky, and beach energy', accent: '#fb923c', accent2: '#38bdf8', glow: 'rgba(251,146,60,0.16)', suggestedAccent: 'coral' },
  { id: 'spring', label: 'Spring Bloom', emoji: '🌸', description: 'Fresh mint, blossom pink, and garden pastels', accent: '#86efac', accent2: '#f9a8d4', glow: 'rgba(134,239,172,0.16)', suggestedAccent: 'mint' },
  { id: 'winter', label: 'Winter Frost', emoji: '❄️', description: 'Icy blue, crisp white, and frosted glass glow', accent: '#bae6fd', accent2: '#c7d2fe', glow: 'rgba(186,230,253,0.17)', suggestedAccent: 'winter-frost' },
];

export function getSeasonalThemeDef(id?: string | null): SeasonalThemeDef {
  return (
    SEASONAL_THEME_DEFS.find((t) => t.id === id) ??
    SEASONAL_THEME_DEFS[0]
  );
}

/** Determine the seasonal theme matching a calendar date (used for optional auto-suggestions). */
export function getSeasonalThemeForDate(date: Date): SeasonalTheme {
  const month = date.getMonth(); // 0-11
  const day = date.getDate();
  if (month === 11) return 'christmas';
  if (month === 10) return 'fall';
  if (month === 9) return day >= 15 ? 'halloween' : 'fall';
  if (month === 0 && day <= 2) return 'new_years';
  if (month === 1) return 'valentines';
  if (month === 2 || month === 3 || month === 4) return 'spring';
  if (month === 5 || month === 6) return 'summer';
  return 'winter';
}
