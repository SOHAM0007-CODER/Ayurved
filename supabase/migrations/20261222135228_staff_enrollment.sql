begin;
-- Enroll a specific, verified Google identity once after its first authenticated sign-in.
-- Operator-approved email addresses are stored only in the database, never in migrations.
create table clinic_private.staff_enrollments (
  email text primary key check(email=lower(btrim(email)) and length(email) between 3 and 254),
  role text not null check(role in ('doctor','admin')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_by uuid references auth.users(id) on delete set null
);
alter table clinic_private.staff_enrollments enable row level security;
revoke all on clinic_private.staff_enrollments from public, anon, authenticated;

create function clinic_private.resolve_staff_role(p_actor uuid)
returns text language plpgsql security invoker
set search_path=pg_catalog,clinic_private,pg_temp
as $$
declare
  user_role text;
  is_active boolean;
  enrollment_role text;
begin
  if p_actor is distinct from auth.uid() or p_actor is null then
    return 'patient';
  end if;
  select role,active into user_role,is_active from clinic_private.staff where user_id=p_actor;
  if found then
    return case when is_active then user_role else 'patient' end;
  end if;
  -- Never trust a browser-provided email or user-editable metadata for staff enrollment.
  update clinic_private.staff_enrollments e set claimed_at=now(),claimed_by=p_actor
    from auth.users u
    where u.id=p_actor and u.email_confirmed_at is not null and lower(u.email)=e.email
      and e.claimed_at is null
      and exists(select 1 from auth.identities i
        where i.user_id=p_actor and i.provider='google'
          and i.identity_data->>'email_verified'='true'
          and lower(i.identity_data->>'email')=e.email)
    returning e.role into enrollment_role;
  if found then
    insert into clinic_private.staff(user_id,role) values(p_actor,enrollment_role)
      on conflict(user_id) do nothing;
    if found then
      insert into clinic_private.audit_log(actor_id,action,entity_id,details)
        values(p_actor,'staff-enrollment-claimed',p_actor,jsonb_build_object('role',enrollment_role));
    end if;
  end if;
  select role,active into user_role,is_active from clinic_private.staff where user_id=p_actor;
  return case when is_active then user_role else 'patient' end;
end;
$$;
revoke all on function clinic_private.resolve_staff_role(uuid) from public, anon, authenticated;

-- Preserve the existing dispatcher and its restricted API privileges. Only replace
-- the previous role lookup after the dispatcher's verified-session check.
do $migration$
declare
  definition text;
  old_lookup text := 'select coalesce((select role from clinic_private.staff where user_id=actor and active),''patient'') into actor_role;';
  new_lookup text := 'actor_role := clinic_private.resolve_staff_role(actor);';
begin
  select pg_get_functiondef('clinic_private.dispatch(text,jsonb)'::regprocedure) into definition;
  if position(old_lookup in definition)=0 then
    raise exception 'Expected clinic dispatcher role lookup is missing';
  end if;
  execute replace(definition,old_lookup,new_lookup);
end;
$migration$;
commit;
