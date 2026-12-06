-- Step: Beneficiary and case register (personal data). Run once after v32.
-- Gives every person reached one unique ID, checks for duplicates, tracks consent, cases and referrals,
-- and counts UNIQUE people reached (not just totals). Built around the Kenya Data Protection Act, 2019:
--   * consent is recorded per purpose, with a guardian for anyone under 18, and can be withdrawn
--   * the national ID number is never stored, only a salted hash used to spot duplicates (plus the last 4 digits)
--   * access is role based and limited to the projects a person belongs to; every opening of a record is logged
--   * the audit trail for these tables records WHICH fields changed, never the personal values
--   * a person's identifying details can be erased on request while the anonymous counts stay

create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

-- 1. Who may do what (keep in step with src/roles.js) ----
create or replace function can_use_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_officer','project_manager','me_manager','me_officer','executive_director'), false);
$$;
create or replace function sees_all_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('me_manager','me_officer','executive_director'), false);
$$;
create or replace function can_merge_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','me_officer','executive_director'), false);
$$;
create or replace function can_erase_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('me_manager','executive_director'), false);
$$;

-- 2. Tables ----
create sequence if not exists beneficiary_seq;
create sequence if not exists case_seq;

-- Secret salt for the ID-number hash. No policies on this table, so only the functions below can read it.
create table if not exists register_settings (key text primary key, value text not null);
alter table register_settings enable row level security;
insert into register_settings (key, value) values ('id_salt', encode(gen_random_bytes(16), 'hex')) on conflict do nothing;

create table if not exists beneficiaries (
  id uuid primary key default gen_random_uuid(),
  uid text unique not null default ('B-' || lpad(nextval('beneficiary_seq')::text, 6, '0')),
  first_name text,
  last_name text,
  other_names text,
  name_key text,                      -- normalised name used only for matching
  sex text check (sex in ('Female','Male','Other')),
  date_of_birth date,
  age_estimated boolean not null default false,
  disability boolean not null default false,
  disability_note text,
  vulnerabilities text[] not null default '{}',
  phone text,
  phone_norm text,                    -- 2547XXXXXXXX, used only for matching
  id_type text check (id_type in ('national_id','birth_cert','passport','alien_id','none')),
  id_hash text,                       -- salted hash of the ID number (the number itself is never kept)
  id_last4 text,
  county text, sub_county text, ward text, village text,
  status text not null default 'active' check (status in ('active','merged','erased')),
  merged_into uuid references beneficiaries(id),
  merge_note text,
  erased_at timestamptz,
  created_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists beneficiaries_id_hash_uq on beneficiaries (id_hash) where id_hash is not null and status = 'active';
create index if not exists beneficiaries_phone_idx on beneficiaries (phone_norm);
create index if not exists beneficiaries_name_trgm on beneficiaries using gin (name_key gin_trgm_ops);

-- Which projects reached the person (this is what makes "unique people reached" possible across projects)
create table if not exists beneficiary_projects (
  beneficiary_id uuid not null references beneficiaries(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  enrolled_on date not null default current_date,
  enrolled_by uuid default auth.uid() references profiles(id) on delete set null,
  primary key (beneficiary_id, project_id)
);

create table if not exists beneficiary_consents (
  id uuid primary key default gen_random_uuid(),
  beneficiary_id uuid not null references beneficiaries(id) on delete cascade,
  purpose text not null check (purpose in ('service_records','referral_sharing','follow_up_contact','donor_sharing','story_media')),
  granted boolean not null default true,
  given_by text not null default 'self' check (given_by in ('self','guardian')),
  guardian_name text,
  guardian_relationship text,
  method text not null default 'written' check (method in ('written','verbal_recorded','thumbprint','electronic')),
  notice_version text not null default 'v1',
  language text,
  given_on date not null default current_date,
  withdrawn_on date,
  withdrawn_reason text,
  recorded_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (given_by = 'self' or guardian_name is not null),
  check (withdrawn_on is null or withdrawn_on >= given_on)
);
create unique index if not exists beneficiary_consents_active_uq on beneficiary_consents (beneficiary_id, purpose) where granted and withdrawn_on is null;
create index if not exists beneficiary_consents_b_idx on beneficiary_consents (beneficiary_id);

create table if not exists cases (
  id uuid primary key default gen_random_uuid(),
  case_no text unique not null default ('LC-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('case_seq')::text, 4, '0')),
  beneficiary_id uuid not null references beneficiaries(id),
  project_id uuid references projects(id) on delete set null,
  opened_on date not null default current_date,
  venue text,
  issue_type text not null check (issue_type in ('Land and property','Gender-based violence','Child protection','Family and inheritance','Other')),
  summary text,
  lead_lawyer text,
  assigned_to uuid references profiles(id) on delete set null,
  status text not null default 'open' check (status in ('open','in_progress','referred','resolved','closed')),
  outcome text,
  closed_on date,
  created_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cases_b_idx on cases (beneficiary_id);
create index if not exists cases_project_idx on cases (project_id, opened_on);

create table if not exists referrals (
  id uuid primary key default gen_random_uuid(),
  beneficiary_id uuid not null references beneficiaries(id),
  case_id uuid references cases(id) on delete set null,
  direction text not null default 'out' check (direction in ('out','in')),
  partner text not null,
  service text not null check (service in ('Legal representation','Medical','Psychosocial','Shelter','Police','Court','Social protection','Livelihood','Other')),
  referred_on date not null default current_date,
  status text not null default 'made' check (status in ('made','accepted','completed','declined','no_response','lost')),
  follow_up_due date,
  outcome text,
  completed_on date,
  created_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists referrals_b_idx on referrals (beneficiary_id);

-- 3. Helpers ----
create or replace function norm_phone(p text) returns text language sql immutable as $$
  select case
    when p is null or regexp_replace(p, '\D', '', 'g') = '' then null
    when regexp_replace(p, '\D', '', 'g') ~ '^0\d{9}$' then '254' || substr(regexp_replace(p, '\D', '', 'g'), 2)
    when regexp_replace(p, '\D', '', 'g') ~ '^[17]\d{8}$' then '254' || regexp_replace(p, '\D', '', 'g')
    else regexp_replace(p, '\D', '', 'g')
  end;
$$;

-- Name tokens in alphabetical order, so "Wanjiku Mary" and "Mary Wanjiku" look the same.
create or replace function name_key_of(p_first text, p_last text) returns text language sql immutable as $$
  select nullif((select string_agg(t, ' ' order by t)
                 from unnest(string_to_array(lower(regexp_replace(trim(coalesce(p_first, '') || ' ' || coalesce(p_last, '')), '[^[:alpha:] ]', '', 'g')), ' ')) t
                 where t <> ''), '');
$$;

create or replace function id_hash_of(p_id text) returns text language plpgsql stable security definer set search_path = public, extensions as $$
declare clean text := upper(regexp_replace(coalesce(p_id, ''), '[^A-Za-z0-9]', '', 'g')); salt text;
begin
  if clean = '' then return null; end if;
  select value into salt from register_settings where key = 'id_salt';
  return encode(digest(salt || clean, 'sha256'), 'hex');
end $$;

create or replace function age_group_of(p_dob date, p_on date default current_date) returns text language sql immutable as $$
  select case when p_dob is null then 'Unknown'
    when date_part('year', age(p_on, p_dob)) < 18 then '0-17'
    when date_part('year', age(p_on, p_dob)) < 25 then '18-24'
    when date_part('year', age(p_on, p_dob)) < 35 then '25-34'
    when date_part('year', age(p_on, p_dob)) < 50 then '35-49'
    else '50+' end;
$$;

create or replace function can_see_beneficiary(b uuid) returns boolean language sql stable security definer set search_path = public as $$
  select can_use_register() and (
    sees_all_register()
    or exists (select 1 from beneficiaries x where x.id = b and x.created_by = auth.uid())
    or exists (select 1 from beneficiary_projects bp where bp.beneficiary_id = b and can_see_project(bp.project_id))
  );
$$;

create or replace function has_consent(b uuid, p_purpose text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from beneficiary_consents where beneficiary_id = b and purpose = p_purpose and granted and withdrawn_on is null);
$$;
revoke execute on function id_hash_of(text) from public, anon, authenticated; -- only the register functions use it
grant execute on function can_use_register(), sees_all_register(), can_merge_register(), can_erase_register(), can_see_beneficiary(uuid), has_consent(uuid, text), age_group_of(date, date), norm_phone(text) to authenticated;

-- 4. Triggers that keep data tidy and enforce the consent rules ----
create or replace function beneficiaries_tidy() returns trigger language plpgsql as $$
begin
  new.first_name := nullif(trim(new.first_name), '');
  new.last_name := nullif(trim(new.last_name), '');
  if new.status = 'active' and (new.first_name is null or new.last_name is null) then raise exception 'First and last name are required'; end if;
  if new.status = 'active' and new.date_of_birth is not null and new.date_of_birth > current_date then raise exception 'Date of birth cannot be in the future'; end if;
  new.phone_norm := norm_phone(new.phone);
  new.name_key := name_key_of(new.first_name, new.last_name);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists beneficiaries_tidy_trg on beneficiaries;
create trigger beneficiaries_tidy_trg before insert or update on beneficiaries for each row execute function beneficiaries_tidy();

create or replace function cases_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and not has_consent(new.beneficiary_id, 'service_records') then
    raise exception 'This person has no active consent to keep their records. Record consent first.';
  end if;
  if new.status in ('resolved','closed') then new.closed_on := coalesce(new.closed_on, current_date); else new.closed_on := null; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cases_rules_trg on cases;
create trigger cases_rules_trg before insert or update on cases for each row execute function cases_rules();

create or replace function referrals_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.case_id is not null and not exists (select 1 from cases where id = new.case_id and beneficiary_id = new.beneficiary_id) then
    raise exception 'That case belongs to a different person';
  end if;
  if tg_op = 'INSERT' and new.direction = 'out' and not has_consent(new.beneficiary_id, 'referral_sharing') then
    raise exception 'This person has not agreed to their details being shared with referral partners. Record that consent first.';
  end if;
  new.follow_up_due := coalesce(new.follow_up_due, new.referred_on + 14);
  if new.status = 'completed' then new.completed_on := coalesce(new.completed_on, current_date); else new.completed_on := null; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists referrals_rules_trg on referrals;
create trigger referrals_rules_trg before insert or update on referrals for each row execute function referrals_rules();

-- 5. Row rules ----
alter table beneficiaries enable row level security;
alter table beneficiary_projects enable row level security;
alter table beneficiary_consents enable row level security;
alter table cases enable row level security;
alter table referrals enable row level security;

drop policy if exists "register people read" on beneficiaries;
create policy "register people read" on beneficiaries for select using (can_see_beneficiary(id));
drop policy if exists "register people edit" on beneficiaries;
create policy "register people edit" on beneficiaries for update using (can_see_beneficiary(id) and status = 'active') with check (can_see_beneficiary(id) and status = 'active');
-- New people come in only through register_beneficiary() below; nobody deletes a person (use erase instead).

drop policy if exists "register projects read" on beneficiary_projects;
create policy "register projects read" on beneficiary_projects for select using (can_see_beneficiary(beneficiary_id));

drop policy if exists "register consents read" on beneficiary_consents;
create policy "register consents read" on beneficiary_consents for select using (can_see_beneficiary(beneficiary_id));
drop policy if exists "register consents add" on beneficiary_consents;
create policy "register consents add" on beneficiary_consents for insert with check (can_see_beneficiary(beneficiary_id) and recorded_by = auth.uid());
drop policy if exists "register consents withdraw" on beneficiary_consents;
create policy "register consents withdraw" on beneficiary_consents for update using (can_see_beneficiary(beneficiary_id)) with check (can_see_beneficiary(beneficiary_id));

drop policy if exists "register cases read" on cases;
create policy "register cases read" on cases for select using (can_see_beneficiary(beneficiary_id));
drop policy if exists "register cases add" on cases;
create policy "register cases add" on cases for insert with check (can_see_beneficiary(beneficiary_id) and (project_id is null or can_see_project(project_id)));
drop policy if exists "register cases edit" on cases;
create policy "register cases edit" on cases for update using (can_see_beneficiary(beneficiary_id)) with check (can_see_beneficiary(beneficiary_id));

drop policy if exists "register referrals read" on referrals;
create policy "register referrals read" on referrals for select using (can_see_beneficiary(beneficiary_id));
drop policy if exists "register referrals add" on referrals;
create policy "register referrals add" on referrals for insert with check (can_see_beneficiary(beneficiary_id));
drop policy if exists "register referrals edit" on referrals;
create policy "register referrals edit" on referrals for update using (can_see_beneficiary(beneficiary_id)) with check (can_see_beneficiary(beneficiary_id));

-- Column limits: the ID hash, status and merge fields can only be changed by the functions below.
revoke insert, update, delete on beneficiaries, beneficiary_projects, beneficiary_consents, cases, referrals from authenticated, anon;
grant select on beneficiaries, beneficiary_projects, beneficiary_consents, cases, referrals to authenticated;
grant update (first_name, last_name, other_names, sex, date_of_birth, age_estimated, disability, disability_note, vulnerabilities, phone, county, sub_county, ward, village) on beneficiaries to authenticated;
grant insert (beneficiary_id, purpose, granted, given_by, guardian_name, guardian_relationship, method, notice_version, language, given_on, recorded_by) on beneficiary_consents to authenticated;
grant update (withdrawn_on, withdrawn_reason) on beneficiary_consents to authenticated;
grant insert (beneficiary_id, project_id, opened_on, venue, issue_type, summary, lead_lawyer, assigned_to) on cases to authenticated;
grant update (project_id, opened_on, venue, issue_type, summary, lead_lawyer, assigned_to, status, outcome, closed_on) on cases to authenticated;
grant insert (beneficiary_id, case_id, direction, partner, service, referred_on, follow_up_due) on referrals to authenticated;
grant update (partner, service, status, follow_up_due, outcome) on referrals to authenticated;

-- 6. Possible duplicates: call this BEFORE adding someone. People outside your projects come back with a masked name. ----
create or replace function find_beneficiary_matches(p_first text, p_last text, p_dob date, p_sex text, p_phone text, p_id text, p_ward text default null)
returns table (id uuid, uid text, display_name text, sex text, birth_year int, ward text, score numeric, reasons text[], can_open boolean)
language plpgsql stable security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare k text := name_key_of(p_first, p_last); ph text := norm_phone(p_phone); h text := id_hash_of(p_id);
begin
  if not can_use_register() then raise exception 'You are not allowed to use the register'; end if;
  return query
  with c as (
    select b.id, b.uid, b.first_name, b.last_name, b.sex, b.date_of_birth, b.ward,
      coalesce(similarity(b.name_key, k), 0) as sim,
      (h is not null and b.id_hash = h) as same_id,
      (ph is not null and b.phone_norm = ph) as same_phone,
      (p_dob is not null and b.date_of_birth = p_dob) as same_dob,
      (p_dob is not null and b.date_of_birth is not null and extract(year from b.date_of_birth) = extract(year from p_dob)) as same_year,
      (p_ward is not null and b.ward is not null and lower(b.ward) = lower(p_ward)) as same_ward
    from beneficiaries b
    where b.status = 'active' and ((h is not null and b.id_hash = h) or (ph is not null and b.phone_norm = ph) or (k is not null and b.name_key % k))
  ), s as (
    select c.*, (case
      when same_id then 1.0
      when same_phone and same_dob then 0.95
      when sim >= 0.5 and same_dob then 0.9
      when same_phone and sim >= 0.4 then 0.85
      when sim >= 0.6 and same_year and (p_sex is null or c.sex = p_sex) then 0.7
      when sim >= 0.7 and same_ward and (p_sex is null or c.sex = p_sex) then 0.6
      when same_phone then 0.5
      else 0 end)::numeric as sc
    from c
  )
  select s.id, s.uid,
    case when can_see_beneficiary(s.id) then trim(s.first_name || ' ' || s.last_name) else left(s.first_name, 1) || '*** ' || left(s.last_name, 1) || '***' end,
    s.sex, extract(year from s.date_of_birth)::int, s.ward, s.sc,
    array_remove(array[
      case when s.same_id then 'Same ID number' end,
      case when s.same_phone then 'Same phone number' end,
      case when s.same_dob then 'Same date of birth' end,
      case when s.sim >= 0.5 then 'Similar name' end,
      case when s.same_ward then 'Same ward' end
    ], null),
    can_see_beneficiary(s.id)
  from s where s.sc >= 0.5 order by s.sc desc, s.sim desc limit 10;
end $$;
grant execute on function find_beneficiary_matches(text, text, date, text, text, text, text) to authenticated;

-- 7. Add a person (with consent and project) in one step ----
-- p: {first_name,last_name,other_names,sex,date_of_birth,age_estimated,disability,disability_note,vulnerabilities[],phone,
--     id_type,id_number,county,sub_county,ward,village,project_id,confirmed_distinct,
--     consent:{given_by,guardian_name,guardian_relationship,method,language,purposes:{service_records:true,...}}}
create or replace function register_beneficiary(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id uuid; v_uid text; h text; dob date; proj uuid; c jsonb; v_purpose text; v_granted jsonb; existing text;
begin
  if not can_use_register() then raise exception 'You are not allowed to use the register'; end if;
  proj := nullif(p ->> 'project_id', '')::uuid;
  if proj is null or not can_see_project(proj) then raise exception 'Choose one of your projects'; end if;
  dob := nullif(p ->> 'date_of_birth', '')::date;
  if dob is null then raise exception 'Date of birth (or an estimated age) is required'; end if;
  c := coalesce(p -> 'consent', '{}'::jsonb);
  if coalesce((c -> 'purposes' ->> 'service_records')::boolean, false) is not true then
    raise exception 'Consent to keep the person''s records is required before they can be registered';
  end if;
  if age(current_date, dob) < interval '18 years' and (coalesce(c ->> 'given_by', 'self') <> 'guardian' or nullif(trim(c ->> 'guardian_name'), '') is null) then
    raise exception 'For anyone under 18, a parent or guardian must give consent. Enter their name.';
  end if;
  if coalesce(c ->> 'given_by', 'self') = 'guardian' and nullif(trim(c ->> 'guardian_name'), '') is null then
    raise exception 'Enter the guardian''s name';
  end if;

  h := id_hash_of(p ->> 'id_number');
  if h is not null then
    select uid into existing from beneficiaries where id_hash = h and status = 'active';
    if existing is not null then raise exception 'This ID number is already registered as %. Open that record and add them to your project instead.', existing; end if;
  end if;
  if coalesce((p ->> 'confirmed_distinct')::boolean, false) is not true and exists (
    select 1 from find_beneficiary_matches(p ->> 'first_name', p ->> 'last_name', dob, p ->> 'sex', p ->> 'phone', p ->> 'id_number', p ->> 'ward') m where m.score >= 0.85
  ) then
    raise exception 'A very similar person is already registered. Check the matches and confirm they are a different person.';
  end if;

  insert into beneficiaries (first_name, last_name, other_names, sex, date_of_birth, age_estimated, disability, disability_note, vulnerabilities,
                             phone, id_type, id_hash, id_last4, county, sub_county, ward, village)
  values (p ->> 'first_name', p ->> 'last_name', nullif(trim(p ->> 'other_names'), ''), nullif(p ->> 'sex', ''), dob,
          coalesce((p ->> 'age_estimated')::boolean, false), coalesce((p ->> 'disability')::boolean, false), nullif(trim(p ->> 'disability_note'), ''),
          coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'vulnerabilities', '[]'::jsonb))), '{}'),
          nullif(trim(p ->> 'phone'), ''), nullif(p ->> 'id_type', ''), h,
          case when h is not null then right(upper(regexp_replace(p ->> 'id_number', '[^A-Za-z0-9]', '', 'g')), 4) end,
          nullif(trim(p ->> 'county'), ''), nullif(trim(p ->> 'sub_county'), ''), nullif(trim(p ->> 'ward'), ''), nullif(trim(p ->> 'village'), ''))
  returning id, uid into v_id, v_uid;

  insert into beneficiary_projects (beneficiary_id, project_id) values (v_id, proj);

  for v_purpose, v_granted in select * from jsonb_each(coalesce(c -> 'purposes', '{}'::jsonb)) loop
    if v_granted = 'true'::jsonb then
      insert into beneficiary_consents (beneficiary_id, purpose, given_by, guardian_name, guardian_relationship, method, language, recorded_by)
      values (v_id, v_purpose, coalesce(c ->> 'given_by', 'self'), nullif(trim(c ->> 'guardian_name'), ''), nullif(trim(c ->> 'guardian_relationship'), ''),
              coalesce(c ->> 'method', 'written'), nullif(c ->> 'language', ''), auth.uid());
    end if;
  end loop;
  return jsonb_build_object('id', v_id, 'uid', v_uid);
end $$;
grant execute on function register_beneficiary(jsonb) to authenticated;

-- Someone already in the register joins another of your projects (so they are counted once across projects)
create or replace function enroll_beneficiary(p_beneficiary uuid, p_project uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_use_register() or not can_see_project(p_project) then raise exception 'Choose one of your projects'; end if;
  if not exists (select 1 from beneficiaries where id = p_beneficiary and status = 'active') then raise exception 'That person is not in the register'; end if;
  insert into beneficiary_projects (beneficiary_id, project_id) values (p_beneficiary, p_project) on conflict do nothing;
end $$;
grant execute on function enroll_beneficiary(uuid, uuid) to authenticated;

-- 8. Merge two records of the same person; erase on request ----
create or replace function merge_beneficiaries(p_keep uuid, p_remove uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare k beneficiaries; r beneficiaries;
begin
  if not can_merge_register() then raise exception 'You are not allowed to merge records'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Give a reason for the merge'; end if;
  if p_keep = p_remove then raise exception 'Choose two different records'; end if;
  select * into k from beneficiaries where id = p_keep and status = 'active';
  select * into r from beneficiaries where id = p_remove and status = 'active';
  if k.id is null or r.id is null then raise exception 'Both records must be active'; end if;
  if not (can_see_beneficiary(p_keep) and can_see_beneficiary(p_remove)) then raise exception 'You cannot see both records'; end if;

  -- free the removed record's ID hash first (it is unique among active people), then fill gaps on the kept record
  update beneficiaries set id_hash = null, id_last4 = null where id = p_remove;
  update beneficiaries set
    other_names = coalesce(k.other_names, r.other_names), sex = coalesce(k.sex, r.sex),
    phone = coalesce(k.phone, r.phone), id_type = coalesce(k.id_type, r.id_type), id_hash = coalesce(k.id_hash, r.id_hash), id_last4 = coalesce(k.id_last4, r.id_last4),
    county = coalesce(k.county, r.county), sub_county = coalesce(k.sub_county, r.sub_county), ward = coalesce(k.ward, r.ward), village = coalesce(k.village, r.village),
    disability = k.disability or r.disability, disability_note = coalesce(k.disability_note, r.disability_note),
    vulnerabilities = (select coalesce(array_agg(distinct v), '{}') from unnest(k.vulnerabilities || r.vulnerabilities) v)
  where id = p_keep;

  insert into beneficiary_projects (beneficiary_id, project_id, enrolled_on)
    select p_keep, project_id, enrolled_on from beneficiary_projects where beneficiary_id = p_remove on conflict do nothing;
  delete from beneficiary_projects where beneficiary_id = p_remove;
  update cases set beneficiary_id = p_keep where beneficiary_id = p_remove;
  update referrals set beneficiary_id = p_keep where beneficiary_id = p_remove;
  update beneficiary_consents c set beneficiary_id = p_keep
    where c.beneficiary_id = p_remove and not (c.granted and c.withdrawn_on is null and exists (
      select 1 from beneficiary_consents x where x.beneficiary_id = p_keep and x.purpose = c.purpose and x.granted and x.withdrawn_on is null));

  -- the removed record keeps only its ID and a pointer to the record it was merged into
  update beneficiaries set status = 'merged', merged_into = p_keep, merge_note = trim(p_reason),
    first_name = 'Merged', last_name = 'record', other_names = null, phone = null, disability_note = null, county = null, sub_county = null, ward = null, village = null
  where id = p_remove;
end $$;
grant execute on function merge_beneficiaries(uuid, uuid, text) to authenticated;

-- Erasure on request (Data Protection Act: right to erasure). Identifying details go; anonymous counts stay.
create or replace function erase_beneficiary(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_erase_register() then raise exception 'Only the executive director or M&E manager can erase a person''s details'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Give a reason (for example: the person asked for their data to be erased)'; end if;
  if not exists (select 1 from beneficiaries where id = p_id and status = 'active') then raise exception 'That record is not active'; end if;
  update beneficiaries set status = 'erased', erased_at = now(), merge_note = trim(p_reason),
    first_name = 'Erased', last_name = 'record', other_names = null, phone = null, id_hash = null, id_last4 = null, disability_note = null,
    ward = null, village = null, date_of_birth = make_date(extract(year from date_of_birth)::int, 7, 1)
  where id = p_id;
  update cases set summary = null, outcome = null, lead_lawyer = null where beneficiary_id = p_id;
  update referrals set outcome = null where beneficiary_id = p_id;
  update beneficiary_consents set guardian_name = case when guardian_name is null then null else 'Erased' end where beneficiary_id = p_id;
  update beneficiary_consents set withdrawn_on = current_date, withdrawn_reason = 'Record erased' where beneficiary_id = p_id and granted and withdrawn_on is null;
end $$;
grant execute on function erase_beneficiary(uuid, text) to authenticated;

-- 9. Audit trail without personal data, and a log of who opens a record ----
alter table audit_log drop constraint if exists audit_log_action_check;
alter table audit_log add constraint audit_log_action_check check (action in ('insert','update','delete','view'));

-- Columns whose values are not personal and may be shown in the log. Everything else shows as (hidden).
create or replace function audit_register_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; diff jsonb; safe text[] := array['status','issue_type','direction','service','granted','purpose','withdrawn_on','opened_on','closed_on','referred_on','follow_up_due','completed_on','project_id','enrolled_on','given_by','method','sex','disability','age_estimated'];
begin
  if tg_op = 'INSERT' then
    n := to_jsonb(new);
    insert into audit_log (actor, action, table_name, row_id, new_data)
      values (auth.uid(), 'insert', tg_table_name, coalesce(n ->> 'id', n ->> 'beneficiary_id'),
              jsonb_strip_nulls(jsonb_build_object('id', n ->> 'id', 'code', coalesce(n ->> 'uid', n ->> 'case_no'), 'purpose', coalesce(n ->> 'purpose', case when tg_table_name = 'beneficiary_projects' then 'joined a project' end), 'status', n ->> 'status')));
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    select coalesce(jsonb_object_agg(e.key, case when e.key = any(safe) then jsonb_build_object('from', o -> e.key, 'to', e.value) else jsonb_build_object('from', '(hidden)', 'to', '(hidden)') end), '{}'::jsonb)
      into diff from jsonb_each(n) e where n -> e.key is distinct from o -> e.key and e.key <> 'updated_at';
    if diff <> '{}'::jsonb then
      insert into audit_log (actor, action, table_name, row_id, changes) values (auth.uid(), 'update', tg_table_name, coalesce(n ->> 'id', n ->> 'beneficiary_id'), diff);
    end if;
  else
    o := to_jsonb(old);
    insert into audit_log (actor, action, table_name, row_id, old_data)
      values (auth.uid(), 'delete', tg_table_name, coalesce(o ->> 'id', o ->> 'beneficiary_id'), jsonb_strip_nulls(jsonb_build_object('id', o ->> 'id', 'code', coalesce(o ->> 'uid', o ->> 'case_no'))));
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['beneficiaries','beneficiary_projects','beneficiary_consents','cases','referrals'] loop
    execute format('drop trigger if exists audit_%1$s on %1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_register_change()', t);
  end loop;
end $$;

-- Call this when a record is opened. Repeat opens by the same person within 10 minutes are logged once.
create or replace function log_register_view(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_see_beneficiary(p_id) then return; end if;
  if exists (select 1 from audit_log where action = 'view' and actor = auth.uid() and row_id = p_id::text and at > now() - interval '10 minutes') then return; end if;
  insert into audit_log (actor, action, table_name, row_id, new_data)
    values (auth.uid(), 'view', 'beneficiaries', p_id::text, jsonb_build_object('code', (select uid from beneficiaries where id = p_id)));
end $$;
grant execute on function log_register_view(uuid) to authenticated;

-- 10. Unique people reached: counts only, no names. Shown to anyone who can use the register, limited to their projects. ----
create or replace function register_reach_summary(p_project uuid default null, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := coalesce(p_from, date '1900-01-01'); t date := coalesce(p_to, date '2999-12-31'); asof date := least(coalesce(p_to, current_date), current_date); res jsonb;
begin
  if not can_use_register() then raise exception 'You are not allowed to use the register'; end if;
  with scope as (
    select bp.beneficiary_id, bp.project_id, bp.enrolled_on from beneficiary_projects bp
    where (p_project is null or bp.project_id = p_project) and can_see_project(bp.project_id)
  ), reached as (
    select distinct on (b.id) b.id, b.sex, b.date_of_birth, b.disability, b.vulnerabilities, b.county
    from scope s join beneficiaries b on b.id = s.beneficiary_id
    where b.status in ('active','erased') and (
      s.enrolled_on between f and t
      or exists (select 1 from cases c where c.beneficiary_id = b.id and c.project_id = s.project_id and c.opened_on between f and t)
    )
  ), cs as (
    select c.* from cases c where c.opened_on between f and t and c.project_id in (select project_id from scope)
  ), rf as (
    select r.* from referrals r where r.referred_on between f and t and r.beneficiary_id in (select beneficiary_id from scope)
  )
  select jsonb_build_object(
    'unique_people', (select count(*) from reached),
    'new_people', (select count(distinct s.beneficiary_id) from scope s join beneficiaries b on b.id = s.beneficiary_id where b.status in ('active','erased') and s.enrolled_on between f and t),
    'cases_opened', (select count(*) from cs),
    'cases_closed', (select count(*) from cs where status in ('resolved','closed')),
    'people_with_cases', (select count(distinct beneficiary_id) from cs),
    'referrals_made', (select count(*) from rf where direction = 'out'),
    'referrals_completed', (select count(*) from rf where direction = 'out' and status = 'completed'),
    'referrals_overdue', (select count(*) from referrals r where r.direction = 'out' and r.status in ('made','accepted') and r.follow_up_due < current_date and r.beneficiary_id in (select beneficiary_id from scope)),
    'with_disability', (select count(*) from reached where disability),
    'by_sex', coalesce((select jsonb_object_agg(k, n) from (select coalesce(sex, 'Not stated') k, count(*) n from reached group by 1) x), '{}'::jsonb),
    'by_age_group', coalesce((select jsonb_object_agg(k, n) from (select age_group_of(date_of_birth, asof) k, count(*) n from reached group by 1) x), '{}'::jsonb),
    'by_vulnerability', coalesce((select jsonb_object_agg(k, n) from (select v k, count(*) n from reached, unnest(vulnerabilities) v group by 1) x), '{}'::jsonb),
    'by_county', coalesce((select jsonb_object_agg(k, n) from (select coalesce(county, 'Not stated') k, count(*) n from reached group by 1) x), '{}'::jsonb),
    'cases_by_issue', coalesce((select jsonb_object_agg(k, n) from (select issue_type k, count(*) n from cs group by 1) x), '{}'::jsonb)
  ) into res;
  return res;
end $$;
grant execute on function register_reach_summary(uuid, date, date) to authenticated;
