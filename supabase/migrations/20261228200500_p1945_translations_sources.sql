-- P1945 B: a saved translation goes when its source changes, and a person's counts go with their account.
-- Second half of the previous file (why there are two is said there).
--
-- client-safe: one reference on a new table and four AFTER triggers on stories and points that only touch content_translations.
-- Rollback: DROP the triggers, _forget_translations() and the constraint.

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.translation_usage DROP CONSTRAINT IF EXISTS translation_usage_profile_id_fkey;
ALTER TABLE public.translation_usage ADD CONSTRAINT translation_usage_profile_id_fkey
  FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS translation_usage_profile ON public.translation_usage (profile_id) WHERE profile_id IS NOT NULL;

-- new function
-- Visibility cannot change today (immutable since P586); if that is ever lifted, this already holds.
CREATE OR REPLACE FUNCTION public._forget_translations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.content_translations WHERE kind = TG_ARGV[0] AND content_id = OLD.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._forget_translations() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_p1945_story_changed ON public.stories;
CREATE TRIGGER zz_p1945_story_changed AFTER UPDATE ON public.stories FOR EACH ROW
  WHEN (OLD.content IS DISTINCT FROM NEW.content OR OLD.visibility IS DISTINCT FROM NEW.visibility)
  EXECUTE FUNCTION public._forget_translations('story');
DROP TRIGGER IF EXISTS zz_p1945_story_gone ON public.stories;
CREATE TRIGGER zz_p1945_story_gone AFTER DELETE ON public.stories FOR EACH ROW
  EXECUTE FUNCTION public._forget_translations('story');
DROP TRIGGER IF EXISTS zz_p1945_point_changed ON public.points;
CREATE TRIGGER zz_p1945_point_changed AFTER UPDATE ON public.points FOR EACH ROW
  WHEN (OLD.statement IS DISTINCT FROM NEW.statement OR OLD.visibility IS DISTINCT FROM NEW.visibility)
  EXECUTE FUNCTION public._forget_translations('point');
DROP TRIGGER IF EXISTS zz_p1945_point_gone ON public.points;
CREATE TRIGGER zz_p1945_point_gone AFTER DELETE ON public.points FOR EACH ROW
  EXECUTE FUNCTION public._forget_translations('point');
