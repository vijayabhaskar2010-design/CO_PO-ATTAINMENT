-- ============================================================================
-- SRIT NBA 2024 UG Tier-I SAR Attainment System
-- PostgreSQL / Supabase Schema + Row-Level Security (RLS)
-- Covers Criterion 3 (Tables 3.8.1, 3.8.2, 3.8.3) & Criterion 8 (8.1.1 - 8.4.1)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Core Reference Tables: Programs & Batches
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,                 -- e.g. 'BTECH-CSE', 'BTECH-EEE'
  name TEXT NOT NULL,                        -- e.g. 'B.Tech in Computer Science & Engineering'
  department TEXT NOT NULL UNIQUE,           -- e.g. 'Computer Science & Engineering'
  degree TEXT NOT NULL DEFAULT 'B.Tech',
  psos JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id:'PSO1', title:'...', linkedWKs:[...]}]
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  label TEXT NOT NULL,                       -- e.g. '2022-26', '2023-27'
  cay TEXT NOT NULL DEFAULT '2025-26',
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_by UUID NULL,
  locked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (program_id, label)
);

CREATE TABLE IF NOT EXISTS public.batch_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL UNIQUE REFERENCES public.batches(id) ON DELETE CASCADE,
  cie_weight NUMERIC(5,4) NOT NULL DEFAULT 0.3000 CHECK (cie_weight >= 0 AND cie_weight <= 1),
  see_weight NUMERIC(5,4) NOT NULL DEFAULT 0.7000 CHECK (see_weight >= 0 AND see_weight <= 1),
  direct_weight NUMERIC(5,4) NOT NULL DEFAULT 0.8000 CHECK (direct_weight >= 0 AND direct_weight <= 1),
  indirect_weight NUMERIC(5,4) NOT NULL DEFAULT 0.2000 CHECK (indirect_weight >= 0 AND indirect_weight <= 1),
  co_level3_min_pct NUMERIC(5,2) NOT NULL DEFAULT 70.00,
  co_level2_min_pct NUMERIC(5,2) NOT NULL DEFAULT 60.00,
  co_level1_min_pct NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  co_target NUMERIC(4,2) NOT NULL DEFAULT 2.00 CHECK (co_target >= 0 AND co_target <= 3),
  po_target NUMERIC(4,2) NOT NULL DEFAULT 2.00 CHECK (po_target >= 0 AND po_target <= 3),
  averaging_mode TEXT NOT NULL DEFAULT 'simple' CHECK (averaging_mode IN ('simple', 'credit_weighted')),
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_cie_see_sum CHECK (ABS((cie_weight + see_weight) - 1.0) < 0.001),
  CONSTRAINT chk_dir_ind_sum CHECK (ABS((direct_weight + indirect_weight) - 1.0) < 0.001)
);

-- ----------------------------------------------------------------------------
-- 2. Users & Auth Tokens (@srit.ac.in strictly enforced at DB level)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_uid UUID UNIQUE NULL,                 -- Links to auth.users(id) in Supabase Auth
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NULL,                   -- bcrypt/argon2id hash when using custom auth
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Faculty' CHECK (role IN ('Admin', 'HOD/Coordinator', 'Faculty')),
  department TEXT NULL,
  program_id UUID NULL REFERENCES public.programs(id) ON DELETE SET NULL,
  approved BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_srit_email_domain CHECK (email ~* '^[^@\s]+@srit\.ac\.in$')
);

CREATE TABLE IF NOT EXISTS public.auth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,                  -- SHA-256 hash of verification/reset token or OTP
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_lookup ON public.auth_tokens (user_id, purpose, expires_at);

-- ----------------------------------------------------------------------------
-- 3. Courses & Versioned Submissions (No Student PII Stored)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  semester TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  credits NUMERIC(4,1) NOT NULL DEFAULT 3.0 CHECK (credits >= 0),
  faculty_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, code)
);

CREATE TABLE IF NOT EXISTS public.course_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  semester TEXT NOT NULL,
  course_code TEXT NOT NULL,
  course_title TEXT NOT NULL,
  credits NUMERIC(4,1) NOT NULL DEFAULT 3.0,
  version INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  consent_given BOOLEAN NOT NULL CHECK (consent_given = TRUE),
  consent_text TEXT NOT NULL,
  consent_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consent_user_id UUID NOT NULL REFERENCES public.users(id),
  settings_snapshot JSONB NOT NULL,          -- CIE:SEE, Direct:Indirect, thresholds, targets, CO-PO/PSO mapping matrix
  formula_version TEXT NOT NULL DEFAULT 'NBA-2024-UG-T1-v1',
  created_by UUID NOT NULL REFERENCES public.users(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, course_id, version)
);
-- Enforce only ONE active submission per (batch_id, course_id)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_course_submission
  ON public.course_submissions (batch_id, course_id)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.co_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.course_submissions(id) ON DELETE CASCADE,
  co_code TEXT NOT NULL,                     -- e.g. 'CO1'..'CO6'
  statement TEXT NULL,
  bloom TEXT NULL,
  cie_level NUMERIC(4,2) NULL,
  see_level NUMERIC(4,2) NULL,
  direct_level NUMERIC(4,2) NULL,
  indirect_level NUMERIC(4,2) NULL,
  overall_level NUMERIC(4,2) NULL,
  target NUMERIC(4,2) NOT NULL DEFAULT 2.00,
  gap NUMERIC(5,2) NULL,
  attained BOOLEAN NULL,
  UNIQUE (submission_id, co_code)
);

CREATE TABLE IF NOT EXISTS public.po_pso_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.course_submissions(id) ON DELETE CASCADE,
  outcome_code TEXT NOT NULL,                -- 'PO1'..'PO11', 'PSO1'..'PSOn'
  outcome_type TEXT NOT NULL CHECK (outcome_type IN ('PO', 'PSO')),
  mapping_avg NUMERIC(4,2) NULL,
  direct_val NUMERIC(4,2) NULL,
  indirect_val NUMERIC(4,2) NULL,
  overall_val NUMERIC(4,2) NULL,
  UNIQUE (submission_id, outcome_code)
);

-- ----------------------------------------------------------------------------
-- 4. Indirect Surveys (Table 3.8.2) & Overrides
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                        -- e.g. 'Graduate Exit Survey', 'Alumni Survey', 'Employer Survey'
  survey_type TEXT NOT NULL,                 -- 'graduate_exit' | 'alumni' | 'employer' | 'other'
  respondents INT NOT NULL DEFAULT 0 CHECK (respondents >= 0),
  scale_max INT NOT NULL DEFAULT 3 CHECK (scale_max IN (3, 5)),
  created_by UUID NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.survey_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id UUID NOT NULL REFERENCES public.surveys(id) ON DELETE CASCADE,
  outcome_code TEXT NOT NULL,                -- 'PO1'..'PO11', 'PSO1'..'PSOn'
  score NUMERIC(4,2) NULL CHECK (score IS NULL OR (score >= 0 AND score <= 3)),
  UNIQUE (survey_id, outcome_code)
);

CREATE TABLE IF NOT EXISTS public.overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL CHECK (table_name IN ('3.8.1', '3.8.2', '3.8.3')),
  cell_key TEXT NOT NULL,                    -- e.g. 'courseId:PO1' or 'surveyId:PO2' or 'overall:PO3'
  old_val TEXT NULL,
  new_val TEXT NULL,
  note TEXT NULL,
  reason TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. Criterion 8 (Continuous Improvement) & Immutable Audit Log
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.criterion8_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('8.1.1', '8.1.2', '8.2', '8.3.1', '8.4.1')),
  row_order INT NOT NULL DEFAULT 0,
  row_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  narrative TEXT NULL,
  updated_by UUID NULL REFERENCES public.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  actor_email TEXT NULL,
  actor_role TEXT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_time ON public.audit_log (created_at DESC);

-- ============================================================================
-- 6. Helper Functions & Row-Level Security (RLS) Policies
-- ============================================================================
CREATE OR REPLACE FUNCTION public.current_app_user()
RETURNS public.users
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT * FROM public.users
  WHERE auth_uid = auth.uid()
    AND active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_uid = auth.uid() AND active = TRUE AND approved = TRUE AND role = 'Admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_hod_of_program(target_program_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_uid = auth.uid()
      AND active = TRUE
      AND approved = TRUE
      AND role = 'HOD/Coordinator'
      AND program_id = target_program_id
  );
$$;

CREATE OR REPLACE FUNCTION public.belongs_to_program(target_program_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_uid = auth.uid()
      AND active = TRUE
      AND approved = TRUE
      AND (role = 'Admin' OR program_id = target_program_id)
  );
$$;

-- Enable RLS across all tables
ALTER TABLE public.programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.co_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.po_pso_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.criterion8_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

-- Programs & Batches: Approved users read own program (Admin reads all); Admin/HOD manage own program
CREATE POLICY programs_select ON public.programs FOR SELECT
  USING (public.is_admin() OR public.belongs_to_program(id));
CREATE POLICY programs_admin_write ON public.programs FOR ALL
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY batches_select ON public.batches FOR SELECT
  USING (public.is_admin() OR public.belongs_to_program(program_id));
CREATE POLICY batches_manage ON public.batches FOR ALL
  USING (public.is_admin() OR public.is_hod_of_program(program_id))
  WITH CHECK (public.is_admin() OR public.is_hod_of_program(program_id));

CREATE POLICY batch_settings_select ON public.batch_settings FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.batches b WHERE b.id = batch_id AND (public.is_admin() OR public.belongs_to_program(b.program_id))));
CREATE POLICY batch_settings_write ON public.batch_settings FOR ALL
  USING (EXISTS (SELECT 1 FROM public.batches b WHERE b.id = batch_id AND (public.is_admin() OR public.is_hod_of_program(b.program_id))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.batches b WHERE b.id = batch_id AND (public.is_admin() OR public.is_hod_of_program(b.program_id))));

-- Users: Self can read own profile; HOD can read faculty of own program; ONLY Admin can update/approve/change roles
CREATE POLICY users_select ON public.users FOR SELECT
  USING (
    auth_uid = auth.uid()
    OR public.is_admin()
    OR (public.is_hod_of_program(program_id))
  );
CREATE POLICY users_admin_write ON public.users FOR UPDATE
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY users_admin_delete ON public.users FOR DELETE
  USING (public.is_admin());

-- Auth tokens: server-side service role only (deny direct client access)
CREATE POLICY auth_tokens_deny_all ON public.auth_tokens FOR ALL USING (FALSE);

-- Courses: Faculty sees own courses; HOD sees own program courses; Admin sees all
CREATE POLICY courses_select ON public.courses FOR SELECT
  USING (
    public.is_admin()
    OR public.is_hod_of_program(program_id)
    OR faculty_id = (SELECT id FROM public.current_app_user())
  );
CREATE POLICY courses_manage ON public.courses FOR ALL
  USING (public.is_admin() OR public.is_hod_of_program(program_id))
  WITH CHECK (public.is_admin() OR public.is_hod_of_program(program_id));

-- Course submissions: Faculty reads/inserts own (unless batch locked); HOD reads own program; Admin reads/deletes all
CREATE POLICY submissions_select ON public.course_submissions FOR SELECT
  USING (
    public.is_admin()
    OR public.is_hod_of_program(program_id)
    OR created_by = (SELECT id FROM public.current_app_user())
  );
CREATE POLICY submissions_insert ON public.course_submissions FOR INSERT
  WITH CHECK (
    consent_given = TRUE
    AND (
      public.is_admin()
      OR (
        created_by = (SELECT id FROM public.current_app_user())
        AND EXISTS (SELECT 1 FROM public.batches b WHERE b.id = batch_id AND b.locked = FALSE)
      )
    )
  );
CREATE POLICY submissions_admin_delete ON public.course_submissions FOR DELETE
  USING (public.is_admin());

-- CO & PO/PSO results follow submission visibility
CREATE POLICY co_results_select ON public.co_results FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.course_submissions s WHERE s.id = submission_id AND (public.is_admin() OR public.is_hod_of_program(s.program_id) OR s.created_by = (SELECT id FROM public.current_app_user()))));
CREATE POLICY po_results_select ON public.po_pso_results FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.course_submissions s WHERE s.id = submission_id AND (public.is_admin() OR public.is_hod_of_program(s.program_id) OR s.created_by = (SELECT id FROM public.current_app_user()))));

-- Surveys, Overrides, Criterion 8: Program-scoped for HOD, all for Admin
CREATE POLICY surveys_access ON public.surveys FOR ALL
  USING (public.is_admin() OR public.is_hod_of_program(program_id))
  WITH CHECK (public.is_admin() OR public.is_hod_of_program(program_id));
CREATE POLICY survey_scores_access ON public.survey_scores FOR ALL
  USING (EXISTS (SELECT 1 FROM public.surveys sv WHERE sv.id = survey_id AND (public.is_admin() OR public.is_hod_of_program(sv.program_id))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.surveys sv WHERE sv.id = survey_id AND (public.is_admin() OR public.is_hod_of_program(sv.program_id))));

CREATE POLICY overrides_access ON public.overrides FOR ALL
  USING (public.is_admin() OR public.is_hod_of_program(program_id))
  WITH CHECK (public.is_admin() OR public.is_hod_of_program(program_id));

CREATE POLICY criterion8_access ON public.criterion8_items FOR ALL
  USING (public.is_admin() OR public.is_hod_of_program(program_id))
  WITH CHECK (public.is_admin() OR public.is_hod_of_program(program_id));

-- Audit log: Admin-only read; server inserts
CREATE POLICY audit_log_admin_read ON public.audit_log FOR SELECT
  USING (public.is_admin());
