-- One-time cleanup for legacy cloud-synced Debrid credentials.
-- Older builds wrote the Debrid token into profile_settings.debrid_json.
-- Debrid/BYOK credentials are device-local and must never be stored in Supabase.
-- Safe to run repeatedly in the Supabase SQL Editor.

UPDATE public.profile_settings
SET debrid_json = '{}'::jsonb,
    updated_at = NOW()
WHERE debrid_json IS DISTINCT FROM '{}'::jsonb;
