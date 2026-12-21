import React from 'react';

export type AvatarCategory = 'kids' | 'cinema' | 'gaming' | 'sports';

export interface AvatarDefinition {
  id: string;
  label: string;
  category: AvatarCategory;
  gradient: string;
  accent: string;
  secondary: string;
  motif:
    | 'puppy'
    | 'rescue'
    | 'panda'
    | 'fox'
    | 'koala'
    | 'dino'
    | 'cat'
    | 'unicorn'
    | 'owl'
    | 'cub'
    | 'popcorn'
    | 'detective'
    | 'pilot'
    | 'slate'
    | 'star'
    | 'reel'
    | 'pixel'
    | 'knight'
    | 'visor'
    | 'arcade'
    | 'soccer'
    | 'hoops'
    | 'racer'
    | 'trophy';
}

export const AVATAR_CATALOG: AvatarDefinition[] = [
  // Kids (10 original illustrated characters)
  { id: 'blue-pup', label: 'Blue Puppy', category: 'kids', gradient: 'from-sky-400 to-blue-700', accent: '#7dd3fc', secondary: '#1e3a8a', motif: 'puppy' },
  { id: 'rescue-pup', label: 'Rescue Pup', category: 'kids', gradient: 'from-rose-400 to-red-700', accent: '#fca5a5', secondary: '#fef08a', motif: 'rescue' },
  { id: 'red-panda', label: 'Red Panda', category: 'kids', gradient: 'from-orange-400 to-amber-700', accent: '#fdba74', secondary: '#fff7ed', motif: 'panda' },
  { id: 'space-fox', label: 'Space Fox', category: 'kids', gradient: 'from-amber-400 to-orange-700', accent: '#fcd34d', secondary: '#e0f2fe', motif: 'fox' },
  { id: 'cozy-koala', label: 'Cozy Koala', category: 'kids', gradient: 'from-slate-400 to-slate-700', accent: '#cbd5e1', secondary: '#f8fafc', motif: 'koala' },
  { id: 'dino-buddy', label: 'Dino Buddy', category: 'kids', gradient: 'from-emerald-400 to-teal-700', accent: '#6ee7b7', secondary: '#a7f3d0', motif: 'dino' },
  { id: 'astro-cat', label: 'Astro Cat', category: 'kids', gradient: 'from-indigo-400 to-violet-700', accent: '#c4b5fd', secondary: '#fde68a', motif: 'cat' },
  { id: 'star-unicorn', label: 'Star Unicorn', category: 'kids', gradient: 'from-pink-400 to-purple-700', accent: '#f9a8d4', secondary: '#fef08a', motif: 'unicorn' },
  { id: 'happy-owl', label: 'Happy Owl', category: 'kids', gradient: 'from-teal-400 to-cyan-800', accent: '#99f6e4', secondary: '#fde047', motif: 'owl' },
  { id: 'polar-cub', label: 'Polar Cub', category: 'kids', gradient: 'from-cyan-300 to-sky-700', accent: '#e0f2fe', secondary: '#bae6fd', motif: 'cub' },

  // Cinema (6)
  { id: 'popcorn', label: 'Cinema Popcorn', category: 'cinema', gradient: 'from-amber-400 to-rose-700', accent: '#fef08a', secondary: '#fb7185', motif: 'popcorn' },
  { id: 'noir-detective', label: 'Noir Detective', category: 'cinema', gradient: 'from-zinc-500 to-zinc-900', accent: '#d4d4d8', secondary: '#fbbf24', motif: 'detective' },
  { id: 'sci-fi-pilot', label: 'Sci-Fi Pilot', category: 'cinema', gradient: 'from-cyan-500 to-indigo-900', accent: '#67e8f9', secondary: '#f472b6', motif: 'pilot' },
  { id: 'director-slate', label: 'Director', category: 'cinema', gradient: 'from-neutral-600 to-neutral-950', accent: '#ffffff', secondary: '#a1a1aa', motif: 'slate' },
  { id: 'velvet-star', label: 'Marquee Star', category: 'cinema', gradient: 'from-yellow-400 to-amber-700', accent: '#fef08a', secondary: '#ffffff', motif: 'star' },
  { id: 'film-reel', label: 'Reel Classic', category: 'cinema', gradient: 'from-purple-500 to-indigo-900', accent: '#e9d5ff', secondary: '#c084fc', motif: 'reel' },

  // Gaming (4)
  { id: 'pixel-hero', label: 'Pixel Hero', category: 'gaming', gradient: 'from-lime-400 to-emerald-800', accent: '#bef264', secondary: '#064e3b', motif: 'pixel' },
  { id: 'neon-knight', label: 'Neon Knight', category: 'gaming', gradient: 'from-fuchsia-500 to-purple-900', accent: '#f0abfc', secondary: '#38bdf8', motif: 'knight' },
  { id: 'cyber-visor', label: 'Cyber Visor', category: 'gaming', gradient: 'from-blue-500 to-violet-900', accent: '#38bdf8', secondary: '#f43f5e', motif: 'visor' },
  { id: 'retro-arcade', label: 'Arcade Bot', category: 'gaming', gradient: 'from-emerald-400 to-cyan-900', accent: '#6ee7b7', secondary: '#fde047', motif: 'arcade' },

  // Sports (4)
  { id: 'soccer-striker', label: 'Striker', category: 'sports', gradient: 'from-green-400 to-emerald-900', accent: '#ffffff', secondary: '#18181b', motif: 'soccer' },
  { id: 'hoops-pro', label: 'Hoops Pro', category: 'sports', gradient: 'from-orange-400 to-red-800', accent: '#fdba74', secondary: '#1c1917', motif: 'hoops' },
  { id: 'race-helmet', label: 'Apex Racer', category: 'sports', gradient: 'from-red-500 to-zinc-900', accent: '#f87171', secondary: '#facc15', motif: 'racer' },
  { id: 'trophy-champ', label: 'Champion', category: 'sports', gradient: 'from-amber-300 to-yellow-700', accent: '#fef08a', secondary: '#ffffff', motif: 'trophy' },
];

const LEGACY_MAP: Record<string, string> = {
  astra: 'sci-fi-pilot',
  noah: 'cyber-visor',
  maya: 'velvet-star',
  leo: 'soccer-striker',
  panda: 'red-panda',
  fox: 'space-fox',
  owl: 'happy-owl',
};

export function resolveAvatarDef(avatarId: string): AvatarDefinition {
  const mapped = LEGACY_MAP[avatarId] ?? avatarId;
  return AVATAR_CATALOG.find((a) => a.id === mapped) ?? AVATAR_CATALOG[0];
}

function renderMotif(def: AvatarDefinition): React.ReactNode {
  switch (def.motif) {
    case 'puppy':
    case 'rescue':
    case 'cub':
    case 'koala':
      return (
        <g>
          {/* Ears */}
          <ellipse cx="18" cy="24" rx="7" ry="11" fill={def.secondary} opacity="0.9" />
          <ellipse cx="46" cy="24" rx="7" ry="11" fill={def.secondary} opacity="0.9" />
          {/* Head */}
          <circle cx="32" cy="34" r="16" fill={def.accent} />
          {/* Rescue cap or spot */}
          {def.motif === 'rescue' && (
            <path d="M18 24 C22 14, 42 14, 46 24 Z" fill="#dc2626" />
          )}
          {/* Eyes & Snout */}
          <circle cx="26" cy="32" r="2.3" fill="#09090b" />
          <circle cx="38" cy="32" r="2.3" fill="#09090b" />
          <ellipse cx="32" cy="39" rx="7" ry="5" fill="#ffffff" opacity="0.88" />
          <ellipse cx="32" cy="37" rx="3" ry="2" fill="#18181b" />
        </g>
      );

    case 'panda':
    case 'fox':
    case 'cat':
      return (
        <g>
          <polygon points="15,27 21,12 29,22" fill={def.accent} />
          <polygon points="49,27 43,12 35,22" fill={def.accent} />
          <circle cx="32" cy="35" r="15.5" fill={def.accent} />
          <ellipse cx="26" cy="34" rx="3.4" ry="4" fill="#18181b" opacity="0.8" />
          <ellipse cx="38" cy="34" rx="3.4" ry="4" fill="#18181b" opacity="0.8" />
          <circle cx="26" cy="33.5" r="1.3" fill="#ffffff" />
          <circle cx="38" cy="33.5" r="1.3" fill="#ffffff" />
          <ellipse cx="32" cy="40" rx="5.5" ry="3.8" fill={def.secondary} />
          <circle cx="32" cy="38.8" r="1.8" fill="#18181b" />
        </g>
      );

    case 'dino':
      return (
        <g>
          <polygon points="24,14 29,21 20,21" fill={def.secondary} />
          <polygon points="33,12 38,20 29,20" fill={def.secondary} />
          <circle cx="32" cy="35" r="16" fill={def.accent} />
          <circle cx="26" cy="32" r="2.4" fill="#064e3b" />
          <circle cx="38" cy="32" r="2.4" fill="#064e3b" />
          <path d="M24 40 Q32 46 40 40" stroke="#064e3b" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        </g>
      );

    case 'unicorn':
      return (
        <g>
          <polygon points="32,8 27,22 37,22" fill={def.secondary} />
          <circle cx="32" cy="35" r="15" fill={def.accent} />
          <circle cx="26.5" cy="33" r="2.2" fill="#3b0764" />
          <circle cx="37.5" cy="33" r="2.2" fill="#3b0764" />
          <path d="M26 40 Q32 44 38 40" stroke="#3b0764" strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      );

    case 'owl':
      return (
        <g>
          <circle cx="32" cy="34" r="16" fill={def.accent} />
          <circle cx="25" cy="31" r="5.5" fill="#ffffff" />
          <circle cx="39" cy="31" r="5.5" fill="#ffffff" />
          <circle cx="25" cy="31" r="2.4" fill="#09090b" />
          <circle cx="39" cy="31" r="2.4" fill="#09090b" />
          <polygon points="32,34 29,39 35,39" fill={def.secondary} />
        </g>
      );

    case 'popcorn':
      return (
        <g>
          <circle cx="24" cy="22" r="5" fill="#fef9c3" />
          <circle cx="32" cy="19" r="5.5" fill="#ffffff" />
          <circle cx="40" cy="22" r="5" fill="#fef08a" />
          <polygon points="20,25 44,25 40,49 24,49" fill={def.secondary} />
          <line x1="27" y1="25" x2="28" y2="49" stroke="#ffffff" strokeWidth="2.5" />
          <line x1="37" y1="25" x2="36" y2="49" stroke="#ffffff" strokeWidth="2.5" />
        </g>
      );

    case 'detective':
      return (
        <g>
          <ellipse cx="32" cy="24" rx="18" ry="4" fill="#18181b" />
          <path d="M21 23 L25 14 L39 14 L43 23 Z" fill="#27272a" />
          <circle cx="32" cy="36" r="12" fill={def.accent} />
          <rect x="22" y="32" width="20" height="4.5" rx="2" fill="#09090b" />
        </g>
      );

    case 'pilot':
    case 'visor':
    case 'knight':
      return (
        <g>
          <circle cx="32" cy="33" r="16" fill="#18181b" stroke={def.accent} strokeWidth="2" />
          <rect x="19" y="27" width="26" height="8" rx="4" fill={def.accent} />
          <line x1="23" y1="31" x2="41" y2="31" stroke="#09090b" strokeWidth="1.5" opacity="0.5" />
          <path d="M26 42 H38" stroke={def.secondary} strokeWidth="2.5" strokeLinecap="round" />
        </g>
      );

    case 'slate':
      return (
        <g>
          <rect x="17" y="24" width="30" height="22" rx="3" fill="#18181b" stroke="#ffffff" strokeWidth="2" />
          <rect x="17" y="18" width="30" height="7" rx="2" fill="#ffffff" />
          <line x1="23" y1="18" x2="27" y2="25" stroke="#09090b" strokeWidth="3" />
          <line x1="33" y1="18" x2="37" y2="25" stroke="#09090b" strokeWidth="3" />
        </g>
      );

    case 'star':
      return (
        <polygon
          points="32,12 37.8,24 51,25.8 41.2,35 43.6,48 32,41.8 20.4,48 22.8,35 13,25.8 26.2,24"
          fill={def.accent}
        />
      );

    case 'reel':
      return (
        <g>
          <circle cx="32" cy="32" r="16" fill="none" stroke={def.accent} strokeWidth="3" />
          <circle cx="32" cy="22" r="3" fill={def.accent} />
          <circle cx="32" cy="42" r="3" fill={def.accent} />
          <circle cx="22" cy="32" r="3" fill={def.accent} />
          <circle cx="42" cy="32" r="3" fill={def.accent} />
          <circle cx="32" cy="32" r="4" fill="#ffffff" />
        </g>
      );

    case 'pixel':
    case 'arcade':
      return (
        <g>
          <rect x="18" y="18" width="28" height="28" rx="6" fill={def.accent} />
          <rect x="23" y="26" width="5" height="5" fill="#09090b" />
          <rect x="36" y="26" width="5" height="5" fill="#09090b" />
          <rect x="25" y="37" width="14" height="3.5" rx="1.5" fill="#09090b" />
        </g>
      );

    case 'soccer':
      return (
        <g>
          <circle cx="32" cy="32" r="16" fill="#ffffff" />
          <polygon points="32,24 38,29 36,36 28,36 26,29" fill="#18181b" />
        </g>
      );

    case 'hoops':
      return (
        <g>
          <circle cx="32" cy="32" r="16" fill="#f97316" stroke="#18181b" strokeWidth="2" />
          <line x1="16" y1="32" x2="48" y2="32" stroke="#18181b" strokeWidth="2" />
          <line x1="32" y1="16" x2="32" y2="48" stroke="#18181b" strokeWidth="2" />
        </g>
      );

    case 'racer':
      return (
        <g>
          <path d="M16 36 C16 21, 24 16, 34 16 C44 16, 49 23, 49 34 L49 42 L16 42 Z" fill={def.accent} />
          <rect x="27" y="25" width="21" height="8" rx="3" fill="#09090b" />
        </g>
      );

    case 'trophy':
      return (
        <g>
          <path d="M21 18 H43 V29 C43 36 38 40 32 40 C26 40 21 36 21 29 Z" fill={def.accent} />
          <rect x="29" y="40" width="6" height="6" fill={def.accent} />
          <rect x="24" y="46" width="16" height="4" rx="2" fill="#ffffff" />
        </g>
      );
  }
}

interface ProfileAvatarProps {
  avatarId: string;
  customAvatarUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const ProfileAvatar: React.FC<ProfileAvatarProps> = ({
  avatarId,
  customAvatarUrl,
  size = 'md',
  className = '',
}) => {
  const sizeClass =
    size === 'sm' ? 'h-6 w-6' : size === 'lg' ? 'h-14 w-14' : 'h-10 w-10';

  if (customAvatarUrl) {
    return (
      <img
        src={customAvatarUrl}
        alt="Profile avatar"
        className={`${sizeClass} rounded-full object-cover ring-1 ring-white/20 ${className}`}
      />
    );
  }

  const def = resolveAvatarDef(avatarId);
  return (
    <div
      className={`${sizeClass} shrink-0 overflow-hidden rounded-full bg-gradient-to-br ${def.gradient} ring-1 ring-white/15 ${className}`}
      title={def.label}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full" aria-label={def.label}>
        {renderMotif(def)}
      </svg>
    </div>
  );
};
