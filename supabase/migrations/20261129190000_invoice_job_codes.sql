/*
  # Job-level invoice labels  (INV-001037-EHG-05)

  The INV-00xxxx number is unchanged. Two new pieces are stored next to it:

  - job_codes: a short code per job location ("East Hampton George" -> EHG).
    Generated automatically from the location's initials the first time a job
    is invoiced; admins can change it on the Create Invoice page.
  - invoices.job_seq: "this is the Nth finalized invoice for this job".
    Assigned when an invoice is finalized. When a finalized invoice is deleted,
    the invoices after it move up so the sequence never has gaps.

  Rules
  - Paid invoices can't be deleted (by anyone using the app).
  - Only admins can delete finalized invoices. Drafts keep their current rules.
*/

-- ---------------------------------------------------------------------------
-- Job codes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.default_job_code(p_location text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
  -- One character per word (a whole leading number for words like "14" or
  -- "30th"), uppercased, max 8 characters.
  SELECT COALESCE(
    NULLIF(left(upper(string_agg(
      CASE WHEN w ~ '^[0-9]' THEN substring(w from '^[0-9]+') ELSE left(w, 1) END,
      '' ORDER BY ord
    )), 8), ''),
    'JOB'
  )
  FROM (
    SELECT regexp_replace(t, '[^A-Za-z0-9]', '', 'g') AS w, ord
    FROM regexp_split_to_table(btrim(COALESCE(p_location, '')), '\s+') WITH ORDINALITY AS s(t, ord)
  ) words
  WHERE w <> '';
$$;

CREATE TABLE IF NOT EXISTS public.job_codes (
  location text PRIMARY KEY,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9]{1,8}$'),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.job_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS job_codes_select ON public.job_codes;
CREATE POLICY job_codes_select ON public.job_codes
  FOR SELECT TO authenticated
  USING (NOT public.is_partner());

DROP POLICY IF EXISTS job_codes_insert ON public.job_codes;
CREATE POLICY job_codes_insert ON public.job_codes
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS job_codes_update ON public.job_codes;
CREATE POLICY job_codes_update ON public.job_codes
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- Per-job sequence
-- ---------------------------------------------------------------------------
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS job_seq integer;

-- Renumber a job's finalized invoices 1..n, keeping their existing order.
CREATE OR REPLACE FUNCTION public.resequence_job_invoices(p_location text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.invoices i
  SET job_seq = r.rn
  FROM (
    SELECT id, row_number() OVER (ORDER BY job_seq NULLS LAST, created_at, id) AS rn
    FROM public.invoices
    WHERE status = 'finalized' AND location IS NOT DISTINCT FROM p_location
  ) r
  WHERE i.id = r.id AND i.job_seq IS DISTINCT FROM r.rn;
$$;

REVOKE ALL ON FUNCTION public.resequence_job_invoices(text) FROM anon, public, authenticated;

-- On finalize: next number for the job, and make sure the job has a code.
CREATE OR REPLACE FUNCTION public.assign_job_seq()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'finalized' AND NEW.job_seq IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('invoice_job_seq:' || COALESCE(NEW.location, '')));
    SELECT COALESCE(MAX(job_seq), 0) + 1 INTO NEW.job_seq
    FROM public.invoices
    WHERE status = 'finalized' AND location IS NOT DISTINCT FROM NEW.location;
  END IF;

  IF NEW.location IS NOT NULL AND btrim(NEW.location) <> '' THEN
    INSERT INTO public.job_codes (location, code)
    VALUES (NEW.location, public.default_job_code(NEW.location))
    ON CONFLICT (location) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_job_seq_on_insert ON public.invoices;
CREATE TRIGGER set_job_seq_on_insert
  BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.assign_job_seq();

-- If a finalized invoice moves to another job, renumber both jobs
-- (it goes to the end of the new job).
CREATE OR REPLACE FUNCTION public.job_seq_on_location_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'finalized' AND NEW.location IS DISTINCT FROM OLD.location THEN
    UPDATE public.invoices SET job_seq = NULL WHERE id = NEW.id;
    PERFORM public.resequence_job_invoices(OLD.location);
    PERFORM public.resequence_job_invoices(NEW.location);
    IF NEW.location IS NOT NULL AND btrim(NEW.location) <> '' THEN
      INSERT INTO public.job_codes (location, code)
      VALUES (NEW.location, public.default_job_code(NEW.location))
      ON CONFLICT (location) DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS job_seq_location_change ON public.invoices;
CREATE TRIGGER job_seq_location_change
  AFTER UPDATE OF location ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.job_seq_on_location_change();

-- Block deleting paid invoices; renumber the job after a delete.
CREATE OR REPLACE FUNCTION public.block_paid_invoice_delete()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- auth.uid() is null for service-role / SQL editor changes; allow those
  IF auth.uid() IS NOT NULL AND OLD.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Paid invoices cannot be deleted' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS block_paid_invoice_delete ON public.invoices;
CREATE TRIGGER block_paid_invoice_delete
  BEFORE DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.block_paid_invoice_delete();

CREATE OR REPLACE FUNCTION public.job_seq_after_delete()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'finalized' THEN
    PERFORM public.resequence_job_invoices(OLD.location);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS job_seq_after_delete ON public.invoices;
CREATE TRIGGER job_seq_after_delete
  AFTER DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.job_seq_after_delete();

-- Only admins can delete finalized invoices.
DROP POLICY IF EXISTS admin_only_finalized_delete ON public.invoices;
CREATE POLICY admin_only_finalized_delete ON public.invoices
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (status <> 'finalized' OR public.is_admin());

-- ---------------------------------------------------------------------------
-- Backfill
-- ---------------------------------------------------------------------------
INSERT INTO public.job_codes (location, code)
SELECT DISTINCT location, public.default_job_code(location)
FROM public.invoices
WHERE location IS NOT NULL AND btrim(location) <> ''
ON CONFLICT (location) DO NOTHING;

UPDATE public.invoices i
SET job_seq = r.rn
FROM (
  SELECT id, row_number() OVER (PARTITION BY location ORDER BY created_at, id) AS rn
  FROM public.invoices
  WHERE status = 'finalized'
) r
WHERE i.id = r.id;
