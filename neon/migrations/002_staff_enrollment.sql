begin;
-- Enroll a specific, verified Google identity once after its first authenticated sign-in.
-- Operator-approved email addresses are stored only in the database, never in migrations.
create table clinic_private.staff_enrollments (
  email text primary key check(email=lower(btrim(email)) and length(email) between 3 and 254),
  role text not null check(role in ('doctor','admin')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_by uuid references neon_auth."user"(id) on delete set null
);
alter table clinic_private.staff_enrollments enable row level security;
revoke all on clinic_private.staff_enrollments from public;

create function clinic_private.resolve_staff_role(p_actor uuid)
returns text language plpgsql security invoker
set search_path=pg_catalog,clinic_private,pg_temp
as $$
declare
  user_role text;
  is_active boolean;
  enrollment_role text;
begin
  if p_actor is null then
    return 'patient';
  end if;
  select role,active into user_role,is_active from clinic_private.staff where user_id=p_actor;
  if found then
    return case when is_active then user_role else 'patient' end;
  end if;
  -- Never trust a browser-provided email or user-editable metadata for staff enrollment.
  update clinic_private.staff_enrollments e set claimed_at=now(),claimed_by=p_actor
    from neon_auth."user" u
    where u.id=p_actor and u."emailVerified" is true and lower(u.email)=e.email
      and e.claimed_at is null
      and exists(select 1 from neon_auth."account" i where i."userId"=p_actor and i."providerId"='google')
      -- A pre-registered password account must not inherit staff access through linking.
      and not exists(select 1 from neon_auth."account" i where i."userId"=p_actor and i."providerId"='credential')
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
revoke all on function clinic_private.resolve_staff_role(uuid) from public;


commit;
