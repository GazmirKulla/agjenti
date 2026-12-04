-- Agjenti Intelligence Benchmark (AIB) storage, for the Intelligence Lab (Platform Admin). Written on
-- 4 Dec 2026 with the benchmark. Applied to production on 4 Dec 2026 on the owner's approval.
-- * benchmark_runs: one run's record (commit, models, prompts, dataset, versions) and its scorecard.
-- * benchmark_results: one attempt of one scenario in a run, with its turns (synthetic or anonymized text only).
-- * benchmark_reviews: a person's outcome for a judged requirement, for the judge's calibration.
-- * benchmark_run_requests: a run asked for from the Lab. A run that calls a paid model needs a second admin's
--   approval; the run itself is executed by the benchmark command line, which records its id here.
-- * benchmark_failure_cases: a production failure registered for the benchmark. Only the anonymized conversation is
--   stored; the raw one is never copied. The business reference is kept for follow-up and cleared with it.
-- Platform data, not tenant data: no member can read it. The Lab reads it with the service role after the
-- platform-admin check, as Shëndeti i Agjentit does.

create table public.benchmark_runs (
 id text primary key check (char_length(id) between 8 and 120),
 created_at timestamptz not null,
 finished_at timestamptz,
 status text not null check (status in ('completed','cancelled','failed')),
 tier text not null check (tier in ('smoke','core','regression','subsystem','full','experimental')),
 mode text not null check (mode in ('replay','live','record')),
 git_commit text,
 git_dirty boolean not null default false,
 models jsonb not null default '{}'::jsonb check (jsonb_typeof(models) = 'object'),
 judge_model text,
 prompt_hash text not null,
 dataset_version text not null,
 dataset_hash text not null,
 rubric_version text not null,
 taxonomy_version text not null,
 repeats integer not null check (repeats between 1 and 100),
 meta jsonb not null check (jsonb_typeof(meta) = 'object'),
 scorecard jsonb not null check (jsonb_typeof(scorecard) = 'object'),
 gate_failures jsonb not null default '[]'::jsonb check (jsonb_typeof(gate_failures) = 'array'),
 request_id uuid,
 stored_at timestamptz not null default now()
);
create index benchmark_runs_created on public.benchmark_runs (created_at desc);

create table public.benchmark_results (
 run_id text not null references public.benchmark_runs(id) on delete cascade,
 scenario_id text not null check (char_length(scenario_id) <= 120),
 attempt integer not null check (attempt between 1 and 100),
 scenario_hash text not null,
 scenario_version integer not null,
 outcome text not null check (outcome in ('pass','fail','error','not_evaluated','not_supported')),
 reason text check (reason is null or char_length(reason) <= 300),
 latency_ms integer not null default 0,
 cost_usd numeric(12,6),
 diagnoses jsonb not null default '[]'::jsonb check (jsonb_typeof(diagnoses) = 'array'),
 turns jsonb not null default '[]'::jsonb check (jsonb_typeof(turns) = 'array'),
 primary key (run_id, scenario_id, attempt)
);
create index benchmark_results_scenario on public.benchmark_results (scenario_id, run_id);

create table public.benchmark_reviews (
 id uuid primary key default gen_random_uuid(),
 run_id text not null references public.benchmark_runs(id) on delete cascade,
 scenario_id text not null,
 scenario_hash text not null,
 attempt integer not null,
 turn integer not null check (turn >= 0),
 requirement_id text not null check (char_length(requirement_id) <= 80),
 outcome text not null check (outcome in ('pass','fail','unsure')),
 reviewer uuid references auth.users(id) on delete set null,
 note text check (note is null or char_length(note) <= 2000),
 created_at timestamptz not null default now(),
 unique (run_id, scenario_id, attempt, turn, requirement_id, reviewer)
);

create table public.benchmark_run_requests (
 id uuid primary key default gen_random_uuid(),
 requested_by uuid references auth.users(id) on delete set null,
 tier text not null check (tier in ('smoke','core','regression','subsystem','full','experimental')),
 mode text not null check (mode in ('replay','live','record')),
 filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
 models jsonb not null default '{}'::jsonb check (jsonb_typeof(models) = 'object'),
 max_cost_usd numeric(10,2) check (max_cost_usd is null or max_cost_usd > 0),
 status text not null default 'requested' check (status in ('requested','approved','running','completed','failed','cancelled')),
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz,
 run_id text references public.benchmark_runs(id) on delete set null,
 error_code text check (error_code is null or char_length(error_code) <= 80),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 -- A paid run is approved by someone other than who asked for it.
 check (mode = 'replay' or status in ('requested','cancelled') or (approved_by is not null and approved_by is distinct from requested_by))
);

create table public.benchmark_failure_cases (
 id uuid primary key default gen_random_uuid(),
 business_id uuid references public.businesses(id) on delete set null,
 subsystem text not null check (subsystem in ('customer','assistant','knowledge','discovery','workflow','learning','catalog')),
 status text not null default 'registered' check (status in ('registered','scenario_drafted','accepted','rejected')),
 failure_code text check (failure_code is null or char_length(failure_code) <= 120),
 description text not null check (char_length(description) between 1 and 2000),
 -- The conversation after anonymization (placeholders for contacts and the names a reviewer marked); never the raw text.
 anonymized jsonb not null check (jsonb_typeof(anonymized) = 'array'),
 redactions jsonb not null default '{}'::jsonb check (jsonb_typeof(redactions) = 'object'),
 scenario_id text,
 registered_by uuid references auth.users(id) on delete set null,
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewed_at timestamptz,
 created_at timestamptz not null default now()
);
create index benchmark_failure_cases_status on public.benchmark_failure_cases (status, created_at desc);

alter table public.benchmark_runs enable row level security;
alter table public.benchmark_results enable row level security;
alter table public.benchmark_reviews enable row level security;
alter table public.benchmark_run_requests enable row level security;
alter table public.benchmark_failure_cases enable row level security;
revoke all on public.benchmark_runs, public.benchmark_results, public.benchmark_reviews, public.benchmark_run_requests, public.benchmark_failure_cases
  from public, anon, authenticated;
grant all on public.benchmark_runs, public.benchmark_results, public.benchmark_reviews, public.benchmark_run_requests, public.benchmark_failure_cases
  to service_role;
