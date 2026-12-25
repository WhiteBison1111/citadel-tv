-- Normandy TV Supabase Schema & Row-Level Security Policies
-- Run inside the Supabase SQL Editor or via Supabase MCP apply_migration.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User Profiles (Normal & PIN-locked Kids profiles)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  avatar_id TEXT NOT NULL DEFAULT 'popcorn',
  custom_avatar_url TEXT,
  profile_type TEXT NOT NULL DEFAULT 'normal' CHECK (profile_type IN ('normal', 'kids')),
  pin_hash TEXT,
  has_pin BOOLEAN NOT NULL DEFAULT FALSE,
  language TEXT NOT NULL DEFAULT 'system',
  max_rating TEXT NOT NULL DEFAULT 'R',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON public.profiles(user_id);

-- 2. Watch History (Synced across Web & Android TV)
CREATE TABLE IF NOT EXISTS public.watch_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'series', 'sports', 'channel')),
  title TEXT NOT NULL,
  poster TEXT,
  backdrop TEXT,
  season INTEGER,
  episode INTEGER,
  episode_title TEXT,
  position_sec INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE NULLS NOT DISTINCT (profile_id, media_id, season, episode)
);

CREATE INDEX IF NOT EXISTS idx_watch_history_profile ON public.watch_history(profile_id, updated_at DESC);

-- 3. Profile Settings (Title Optimizer, Control Center, Addons, M3U Playlists, Followed Teams)
CREATE TABLE IF NOT EXISTS public.profile_settings (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  title_optimizer_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  control_center_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  addons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  playlists_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  followed_teams_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  debrid_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- Legacy compatibility only; always written as {} (Debrid tokens stay device-local).
  appearance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  playback_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  subtitle_style_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  catalogs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  include_fta_fallback BOOLEAN NOT NULL DEFAULT TRUE,
  auto_proxy_web_streams BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row-Level Security
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watch_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_settings ENABLE ROW LEVEL SECURITY;

-- Explicit authenticated grants for PostgREST Data API
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles, public.watch_history, public.profile_settings TO authenticated;

-- Policies for public.profiles
DROP POLICY IF EXISTS "Users manage own profiles" ON public.profiles;
CREATE POLICY "Users manage own profiles"
  ON public.profiles
  FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- Policies for public.watch_history
DROP POLICY IF EXISTS "Users manage own watch history" ON public.watch_history;
CREATE POLICY "Users manage own watch history"
  ON public.watch_history
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = watch_history.profile_id AND p.user_id = (select auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = watch_history.profile_id AND p.user_id = (select auth.uid())
    )
  );

-- Policies for public.profile_settings
DROP POLICY IF EXISTS "Users manage own profile settings" ON public.profile_settings;
CREATE POLICY "Users manage own profile settings"
  ON public.profile_settings
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = profile_settings.profile_id AND p.user_id = (select auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = profile_settings.profile_id AND p.user_id = (select auth.uid())
    )
  );

-- Enable Realtime broadcasts for cross-device Continue Watching auto-sync
ALTER TABLE public.watch_history REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'watch_history'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.watch_history;
  END IF;
END $$;
