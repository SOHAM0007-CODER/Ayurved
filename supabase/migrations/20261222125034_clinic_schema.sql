-- Swasthyam Ayurved trial. Apply to a dedicated, empty Supabase project.
-- No patient seed data, credentials, or grants are included.
begin;
create schema clinic_private;
revoke all on schema clinic_private from public, anon, authenticated;

create table clinic_private.staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('doctor','admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table clinic_private.patients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  email text not null default '' check (length(email) <= 160 and (email = '' or email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  age integer check (age between 0 and 120),
  gender text not null default '' check (gender in ('','female','male','other','undisclosed')),
  city text not null default '' check (length(city) <= 80),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index patients_phone_idx on clinic_private.patients(phone);
create index patients_name_idx on clinic_private.patients(lower(name));
-- Explicit account-to-patient association. Shared phone numbers never authorize access.
create table clinic_private.patient_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  patient_id uuid not null references clinic_private.patients(id),
  created_at timestamptz not null default now(),
  primary key(user_id, patient_id)
);
create index patient_access_patient_idx on clinic_private.patient_access(patient_id);

create table clinic_private.appointments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references clinic_private.patients(id),
  requested_by uuid not null,
  request_id uuid not null,
  request_data jsonb not null,
  date date not null,
  time time not null check (time in ('09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00')),
  visit_type text not null check (visit_type in ('first','followup')),
  channel text not null check (channel in ('sms','whatsapp','email')),
  symptoms text not null check (length(btrim(symptoms)) between 3 and 1500),
  duration text not null default '' check(length(duration)<=120),
  history text not null default '' check(length(history)<=2000),
  allergies text not null default '' check(length(allergies)<=1000),
  notes text not null default '' check(length(notes)<=10000),
  medicines text not null default '' check(length(medicines)<=10000),
  status text not null default 'confirmed' check(status in ('confirmed','completed','cancelled')),
  fee integer not null default 500 check(fee=500),
  payment text not null default 'pay-at-clinic' check(payment='pay-at-clinic'),
  consent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(requested_by, request_id)
);
create unique index appointments_one_active_slot on clinic_private.appointments(date,time) where status <> 'cancelled';
create index appointments_patient_idx on clinic_private.appointments(patient_id,date desc);

create table clinic_private.leaves (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date date not null check(end_date>=start_date),
  reason text not null default '' check(length(reason)<=300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index leaves_range_idx on clinic_private.leaves(start_date,end_date) where archived_at is null;

create table clinic_private.prescriptions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  patient_id uuid not null references clinic_private.patients(id),
  visit_id uuid references clinic_private.appointments(id),
  author_id uuid not null,
  text text not null default '' check(length(text)<=20000),
  strokes jsonb not null default '[]' check(jsonb_typeof(strokes)='array' and octet_length(strokes::text)<=300000),
  patient_name text not null,
  patient_phone text not null,
  doctor_name text not null,
  hospital_name text not null,
  created_at timestamptz not null default now(),
  unique(author_id,request_id)
);
create index prescriptions_patient_idx on clinic_private.prescriptions(patient_id,created_at desc);

create table clinic_private.notifications (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references clinic_private.appointments(id),
  kind text not null check(kind in ('appointment-confirmation','appointment-cancelled','followup-reminder','doctor-leave')),
  channel text not null check(channel in ('sms','whatsapp','email')),
  destination text not null,
  due_at date,
  status text not null default 'preview' check(status in ('preview','void')),
  created_at timestamptz not null default now()
);
create index notifications_visit_idx on clinic_private.notifications(visit_id);
create index notifications_due_idx on clinic_private.notifications(due_at) where status='preview';

create table clinic_private.deletion_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('appointment','patient','leave')),
  target_id uuid not null,
  actor_id uuid not null,
  deleted_at timestamptz not null default now(),
  retain_until date not null,
  restored_at timestamptz,
  restored_by uuid
);
create unique index deletion_log_open_idx on clinic_private.deletion_log(kind,target_id) where restored_at is null;

create table clinic_private.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  action text not null,
  entity_id uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_created_idx on clinic_private.audit_log(created_at desc);

-- Only approved public content belongs in this table.
create table clinic_private.site_settings (
  singleton boolean primary key default true check(singleton),
  hospital text not null default 'Swasthyam' check(length(hospital) between 1 and 100),
  doctor_name text not null default 'Your Ayurvedic doctor' check(length(doctor_name) between 1 and 100),
  credentials text not null default '' check(length(credentials)<=300),
  address text not null default '' check(length(address)<=500),
  hours text not null default '' check(length(hours)<=120),
  achievements jsonb not null default '[]' check(jsonb_typeof(achievements)='array' and jsonb_array_length(achievements)<=12 and octet_length(achievements::text)<=4000),
  visibility jsonb not null default '{}' check(jsonb_typeof(visibility)='object' and octet_length(visibility::text)<=16000),
  cards jsonb not null default '[]' check(jsonb_typeof(cards)='array' and octet_length(cards::text)<=50000),
  navigation jsonb not null default '[]' check(jsonb_typeof(navigation)='array' and octet_length(navigation::text)<=10000),
  updated_at timestamptz not null default now()
);
insert into clinic_private.site_settings(singleton) values(true);
create table clinic_private.review_drafts (
  review_id text primary key check(length(review_id) between 1 and 200),
  reply text not null check(length(btrim(reply)) between 1 and 2000),
  edited_by uuid not null,
  updated_at timestamptz not null default now()
);
create table clinic_private.photos (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(btrim(title)) between 1 and 100),
  target text not null check(target in ('gallery','doctor')),
  -- Compressed website images only, never clinical attachments.
  image bytea not null check(octet_length(image) between 12 and 300000),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

alter table clinic_private.staff enable row level security;
alter table clinic_private.patients enable row level security;
alter table clinic_private.patient_access enable row level security;
alter table clinic_private.appointments enable row level security;
alter table clinic_private.leaves enable row level security;
alter table clinic_private.prescriptions enable row level security;
alter table clinic_private.notifications enable row level security;
alter table clinic_private.deletion_log enable row level security;
alter table clinic_private.audit_log enable row level security;
alter table clinic_private.site_settings enable row level security;
alter table clinic_private.review_drafts enable row level security;
alter table clinic_private.photos enable row level security;
-- All tables default-deny direct client access; only authorized RPC operations can reach them.
revoke all on all tables in schema clinic_private from public, anon, authenticated;
revoke all on all sequences in schema clinic_private from public, anon, authenticated;
commit;
