-- Preserve existing clinic records and add the updated appointment schedule.
begin;
create table clinic_private.slots (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time time not null,
  constraint slots_valid_time check (extract(second from time)=0 and time<='23:30'::time),
  unique(date,time),
  exclude using gist (tsrange(date+time,date+time+interval '30 minutes','[)') with &&)
);
alter table clinic_private.slots enable row level security;
revoke all on clinic_private.slots from public;
alter table clinic_private.appointments add column duration_minutes integer not null default 30 check(duration_minutes in (30,45,60,75,90));
alter table clinic_private.appointments drop constraint appointments_time_check;
alter table clinic_private.appointments add constraint appointments_valid_time check(extract(second from time)=0 and date+time+make_interval(mins=>((duration_minutes+29)/30)*30)<=date+interval '1 day');
alter table clinic_private.appointments add constraint appointments_no_overlap
  exclude using gist (tsrange(date+time,date+time+make_interval(mins=>((duration_minutes+29)/30)*30),'[)') with &&)
  where (status<>'cancelled');
alter table clinic_private.notifications drop constraint notifications_kind_check;
alter table clinic_private.notifications add constraint notifications_kind_check check(kind in ('appointment-confirmation','appointment-cancelled','followup-reminder','doctor-leave','appointment-rescheduled'));

-- Keep the existing standard hours available for the next year.
insert into clinic_private.slots(date,time)
select (d.day)::date,s.time
from generate_series((now() at time zone 'Asia/Kolkata')::date,(now() at time zone 'Asia/Kolkata')::date+366,interval '1 day') d(day)
cross join unnest(array['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00']::time[]) s(time);
insert into clinic_private.slots(date,time)
select date,time from clinic_private.appointments on conflict(date,time) do nothing;

create function clinic_private.slot_rows(p_start date,p_end date,p_staff boolean)
returns jsonb language sql stable security invoker
set search_path=pg_catalog,clinic_private,pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'date',q.date,'time',to_char(q.time,'HH24:MI'),
    'end',case when q.time='23:30'::time then '24:00' else to_char(q.time+interval '30 minutes','HH24:MI') end,
    'status',q.status,'available',q.status='available') order by q.date,q.time),'[]')
  from (
    select s.*, case
      when exists(select 1 from clinic_private.appointments a where a.date=s.date and a.status<>'cancelled'
        and tsrange(a.date+a.time,a.date+a.time+make_interval(mins=>((a.duration_minutes+29)/30)*30),'[)') &&
          tsrange(s.date+s.time,s.date+s.time+interval '30 minutes','[)')) then 'booked'
      when exists(select 1 from clinic_private.leaves l where l.archived_at is null and s.date between l.start_date and l.end_date) then 'leave'
      when (s.date+s.time) at time zone 'Asia/Kolkata'<=now() then 'past'
      else 'available' end status
    from clinic_private.slots s where s.date between p_start and p_end
  ) q where p_staff or q.status='available'
$$;
revoke all on function clinic_private.slot_rows(date,date,boolean) from public;

-- Check the requested 30-minute reservation units within the booking lock.
create function clinic_private.require_slots(p_date date,p_time time,p_minutes integer,p_except uuid default null)
returns void language plpgsql security invoker
set search_path=pg_catalog,clinic_private,pg_temp
as $$
begin
  if p_minutes is null or p_minutes not in (30,45,60,75,90) or
      p_date+p_time+make_interval(mins=>((p_minutes+29)/30)*30)>p_date+interval '1 day'
      or exists(select 1 from clinic_private.leaves where archived_at is null and p_date between start_date and end_date)
      or exists(select 1 from clinic_private.appointments a where a.date=p_date and a.status<>'cancelled' and a.id is distinct from p_except
        and tsrange(a.date+a.time,a.date+a.time+make_interval(mins=>((a.duration_minutes+29)/30)*30),'[)') &&
          tsrange(p_date+p_time,p_date+p_time+make_interval(mins=>((p_minutes+29)/30)*30),'[)'))
      or (select count(*) from generate_series(0,p_minutes-1,30) g(n)
          join clinic_private.slots s on s.date=p_date and s.time=p_time+make_interval(mins=>g.n)) <> ((p_minutes+29)/30)
    then raise exception 'Slot or duration unavailable' using errcode='23505'; end if;
end;
$$;
revoke all on function clinic_private.require_slots(date,time,integer,uuid) from public;
create or replace function clinic_private.dispatch(p_actor uuid, p_session uuid, p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security definer
set search_path = pg_catalog, clinic_private, pg_temp
as $$
declare
  actor uuid := p_actor;
  actor_role text := 'patient';
  staff_access boolean := false;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  booking_date date;
  booking_time time;
  booking_minutes integer;
  slot_row clinic_private.slots%rowtype;
  slot_count integer;
  snapshot_site jsonb;
  snapshot_user jsonb;
  slot_offset integer;
  patient clinic_private.patients%rowtype;
  visit clinic_private.appointments%rowtype;
  leave_row clinic_private.leaves%rowtype;
  archive clinic_private.deletion_log%rowtype;
  site_archive clinic_private.site_archives%rowtype;
  rx clinic_private.prescriptions%rowtype;
  site clinic_private.site_settings%rowtype;
  target uuid;
  request_key uuid;
  phone_value text;
  search_value text;
  result jsonb;
  start_day date;
  end_day date;
  image_bytes bytea;
  page_offset integer;
  site_kind text;
  site_id text;
  site_label text;
  visibility_key text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 450000 then
    raise exception 'Invalid request' using errcode='22023';
  end if;
  -- The Node API verifies a branch-issued JWT and passes only its authenticated subject.
  -- Independently require an active session for that subject.
  if actor is not null and p_session is not null
      and exists(select 1 from neon_auth."user" u where u.id=actor and not coalesce(u.banned,false))
      and exists(select 1 from neon_auth."session" s where s."userId"=actor
        and s.id=p_session and s."expiresAt">now()) then
    actor_role := clinic_private.resolve_staff_role(actor);
    staff_access := actor_role in ('doctor','admin');
  else
    actor := null;
  end if;

  case p_action
    when 'public_site' then
      select to_jsonb(s)-'singleton' into result from clinic_private.site_settings s;
      return result || jsonb_build_object('photos',coalesce((select jsonb_agg(to_jsonb(f)-'image'-'archived_at' order by f.created_at desc)
        from clinic_private.photos f where archived_at is null),'[]'),
        'reviews',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'text',r.body) order by r.created_at,r.id)
          from clinic_private.review_cards r where archived_at is null),'[]'));
    when 'photo' then
      select jsonb_build_object('data',encode(image,'base64')) into result from clinic_private.photos
      where id=(p_data->>'id')::uuid and archived_at is null;
      if result is null then raise exception 'Photo unavailable' using errcode='P0002'; end if;
      return result;
    when 'snapshot' then
      snapshot_site := clinic_private.dispatch(null,null,'public_site','{}');
      if actor is not null then
        select jsonb_build_object('id',u.id,'email',u.email,'role',actor_role) into snapshot_user from neon_auth."user" u where u.id=actor;
      end if;
      result := jsonb_build_object('site',snapshot_site,'user',snapshot_user,
        'revision',(extract(epoch from statement_timestamp())*1000000)::bigint::text,
        'patients','[]'::jsonb,'appointments','[]'::jsonb,'prescriptions','[]'::jsonb,'notifications','[]'::jsonb,
        'leaves','[]'::jsonb,'trash','[]'::jsonb,'audit','[]'::jsonb,'drafts','[]'::jsonb);
      if actor is null then return result; end if;
      if staff_access then
        result := result || jsonb_build_object(
          'patients',coalesce((select jsonb_agg(to_jsonb(p)-'archived_at' ||
            jsonb_build_object('symptoms',coalesce((select a.symptoms from clinic_private.appointments a where a.patient_id=p.id order by a.created_at desc limit 1),''))
            order by p.name) from clinic_private.patients p where p.archived_at is null),'[]'),
          'appointments',coalesce((select jsonb_agg(to_jsonb(a)-'request_data'-'requested_by'||jsonb_build_object('concern',coalesce(a.request_data->>'concern','')) order by a.date desc,a.time desc)
            from clinic_private.appointments a join clinic_private.patients p on p.id=a.patient_id where p.archived_at is null),'[]'),
          'prescriptions',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc)
            from clinic_private.prescriptions r join clinic_private.patients p on p.id=r.patient_id where p.archived_at is null),'[]'),
          'leaves',clinic_private.dispatch(actor,p_session,'leaves','{}'),
          'notifications',clinic_private.dispatch(actor,p_session,'notifications','{}'));
        if actor_role='admin' then
          result := result || jsonb_build_object(
            'trash',clinic_private.dispatch(actor,p_session,'deletion_log','{}'),
            'audit',clinic_private.dispatch(actor,p_session,'audit','{}'),
            'drafts',clinic_private.dispatch(actor,p_session,'review_drafts','{}'));
        end if;
        return result;
      end if;
      return result||jsonb_build_object('patients',clinic_private.dispatch(actor,p_session,'my_patients','{}'),
        'appointments',clinic_private.dispatch(actor,p_session,'my_appointments','{}'));
    when 'slot_list' then
      start_day := (p_data->>'start')::date;
      end_day := (p_data->>'end')::date;
      if start_day is null or end_day is null or end_day<start_day or end_day-start_day>6
        or end_day>today+372 or start_day<today-366 then
        raise exception 'Date range unavailable' using errcode='22023';
      end if;
      return clinic_private.slot_rows(start_day,least(end_day,today+366),staff_access and p_data->'staff'='true'::jsonb);
    when 'availability' then
      start_day := coalesce((p_data->>'start')::date,today);
      end_day := coalesce((p_data->>'end')::date,start_day);
      if end_day<start_day or end_day-start_day>6 or end_day>today+366 or start_day<today-6 then
        raise exception 'Date range unavailable' using errcode='22023';
      end if;
      return clinic_private.slot_rows(start_day,end_day,true);
    else null;
  end case;

  if actor is null then raise exception 'Sign in required' using errcode='28000'; end if;
  if p_action='me' then return jsonb_build_object('user_id',actor,'role',actor_role); end if;
  if p_action in ('search_patients','patient_record','staff_appointments','set_visit_notes','complete_visit',
      'save_prescription','add_leave','remove_leave','leaves','notifications','slot_add','slot_edit','slot_remove','slot_week') and not staff_access then
    raise exception 'Staff access required' using errcode='42501';
  end if;
  if p_action in ('archive_patient','deletion_log','restore','export','audit','save_site','save_review','review_drafts','add_photo','remove_photo','add_review','archive_site','set_visibility')
      and actor_role<>'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;

  -- Serializes booking, leave, cancellation, archiving and restoration for this single doctor.
  -- The partial unique index independently prevents duplicate active slots.
  if p_action in ('book','cancel','add_leave','remove_leave','archive_patient','restore','slot_add','slot_edit','slot_remove','slot_week') then
    perform pg_advisory_xact_lock(41927131);
  end if;

  if p_action in ('save_site','set_visibility','add_review','archive_site','remove_photo','add_photo','restore') then
    perform pg_advisory_xact_lock(41927132);
  end if;

  case p_action
    when 'slot_add', 'slot_edit', 'slot_remove', 'slot_week' then
      if p_action='slot_week' then
        start_day := (p_data->>'date')::date;
        if start_day is null or start_day<today-6 or start_day>today+366 then
          raise exception 'Invalid week' using errcode='22023'; end if;
        insert into clinic_private.slots(date,time)
          select d.day::date,t.slot from generate_series(start_day,start_day+6,interval '1 day') d(day)
          cross join unnest(array['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00']::time[]) t(slot)
          where d.day::date<=today+366 and (d.day::date+t.slot) at time zone 'Asia/Kolkata'>now()
          on conflict do nothing;
        get diagnostics slot_count=row_count;
        insert into clinic_private.audit_log(actor_id,action,details) values(actor,'slots-added',jsonb_build_object('count',slot_count));
        return jsonb_build_object('count',slot_count);
      end if;
      if p_action<>'slot_add' then
        select * into slot_row from clinic_private.slots where id=(p_data->>'id')::uuid for update;
        if not found then raise exception 'Slot unavailable' using errcode='P0002'; end if;
        select * into visit from clinic_private.appointments a where a.date=slot_row.date and a.status<>'cancelled'
          and tsrange(a.date+a.time,a.date+a.time+make_interval(mins=>((a.duration_minutes+29)/30)*30),'[)') &&
            tsrange(slot_row.date+slot_row.time,slot_row.date+slot_row.time+interval '30 minutes','[)') limit 1;
      end if;
      if p_action='slot_remove' then
        if p_data->>'confirmation' is distinct from 'delete' then raise exception 'Confirmation required' using errcode='22023'; end if;
        if visit.id is not null then raise exception 'Booked slot cannot be removed' using errcode='23505'; end if;
        delete from clinic_private.slots where id=slot_row.id;
        insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'slot-removed',slot_row.id);
        return jsonb_build_object('id',slot_row.id);
      end if;
      booking_date := (p_data->>'date')::date;
      booking_time := (p_data->>'time')::time;
      if booking_date is null or booking_time is null or booking_date<today or booking_date>today+366
        or (booking_date+booking_time) at time zone 'Asia/Kolkata'<=now() then
        raise exception 'Choose a future time within the next year' using errcode='22023'; end if;
      if visit.id is not null then
        if visit.status<>'confirmed' or p_data->>'confirmation' is distinct from 'delete' or slot_row.time<>visit.time
          then raise exception 'Confirmed appointment required' using errcode='22023'; end if;
        for slot_offset in select n from generate_series(0,visit.duration_minutes-1,30) g(n) loop
          insert into clinic_private.slots(date,time) values(booking_date,booking_time+make_interval(mins=>slot_offset))
            on conflict(date,time) do nothing;
        end loop;
        perform clinic_private.require_slots(booking_date,booking_time,visit.duration_minutes,visit.id);
        update clinic_private.appointments set date=booking_date,time=booking_time where id=visit.id;
        update clinic_private.notifications set status='void' where visit_id=visit.id and kind='followup-reminder';
        if visit.visit_type='followup' and booking_date-2>today then
          select * into patient from clinic_private.patients where id=visit.patient_id;
          insert into clinic_private.notifications(visit_id,kind,channel,destination,due_at)
            values(visit.id,'followup-reminder',visit.channel,case when visit.channel='email' then patient.email else patient.phone end,booking_date-2);
        end if;
        select * into patient from clinic_private.patients where id=visit.patient_id;
        insert into clinic_private.notifications(visit_id,kind,channel,destination)
          values(visit.id,'appointment-rescheduled',visit.channel,case when visit.channel='email' then patient.email else patient.phone end);
        insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'appointment-rescheduled',visit.id);
        return jsonb_build_object('id',visit.id);
      end if;
      if p_action='slot_add' then
        insert into clinic_private.slots(date,time) values(booking_date,booking_time) returning id into target;
      else
        update clinic_private.slots set date=booking_date,time=booking_time where id=slot_row.id returning id into target;
      end if;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,p_action,target);
      return jsonb_build_object('id',target);
    when 'book' then
      request_key := (p_data->>'request_id')::uuid;
      if request_key is null then raise exception 'Request ID required' using errcode='22023'; end if;
      select * into visit from clinic_private.appointments where requested_by=actor and request_id=request_key;
      if found then
        if not staff_access and not exists(select 1 from clinic_private.patient_access a where a.user_id=actor and a.patient_id=visit.patient_id) then
          raise exception 'Patient unavailable' using errcode='42501';
        end if;
        if visit.request_data<>p_data then raise exception 'Request ID already used' using errcode='23505'; end if;
        return to_jsonb(visit)-'request_data'-'requested_by';
      end if;
      booking_date := (p_data->>'date')::date;
      booking_time := (p_data->>'time')::time;
      booking_minutes := coalesce((p_data->>'duration_minutes')::integer,30);
      if booking_date is null or booking_time is null or booking_date<today
        or booking_date>today+366
        or (booking_date+booking_time) at time zone 'Asia/Kolkata' <= now() then
        raise exception 'Date or time unavailable' using errcode='22023';
      end if;
      if coalesce(p_data->>'mode','clinic')<>'clinic' or p_data->'consent' is distinct from 'true'::jsonb or length(coalesce(p_data->>'concern',''))>80 then
        raise exception 'In-clinic booking and consent required' using errcode='22023';
      end if;
      if p_data ? 'slot_id' and not exists(select 1 from clinic_private.slots where id=(p_data->>'slot_id')::uuid and date=booking_date and time=booking_time) then
        raise exception 'Slot unavailable' using errcode='23505';
      end if;
      perform clinic_private.require_slots(booking_date,booking_time,booking_minutes);
      target := nullif(p_data->>'patient_id','')::uuid;
      if target is not null then
        select * into patient from clinic_private.patients p where p.id=target and archived_at is null
          and (staff_access or exists(select 1 from clinic_private.patient_access a where a.patient_id=p.id and a.user_id=actor));
        if not found then raise exception 'Patient unavailable' using errcode='42501'; end if;
      else
        phone_value := regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g');
        phone_value := regexp_replace(phone_value,'^(91|0)([6-9][0-9]{9})$','\2');
        -- Returning patients can reuse a single exact match only within the
        -- caller's authorized patient set. Never link an unrelated account by phone alone.
        select count(*) into slot_count from clinic_private.patients p where p.archived_at is null
          and p.phone=phone_value and lower(p.name)=lower(btrim(p_data->>'name'))
          and (staff_access or exists(select 1 from clinic_private.patient_access a where a.patient_id=p.id and a.user_id=actor));
        if slot_count=1 then
          select * into patient from clinic_private.patients p where p.archived_at is null
            and p.phone=phone_value and lower(p.name)=lower(btrim(p_data->>'name'))
            and (staff_access or exists(select 1 from clinic_private.patient_access a where a.patient_id=p.id and a.user_id=actor));
          update clinic_private.patients set
            email=coalesce(nullif(btrim(p_data->>'email'),''),email),
            age=coalesce(nullif(p_data->>'age','')::integer,age),
            gender=coalesce(nullif(p_data->>'gender',''),gender),
            city=coalesce(nullif(btrim(p_data->>'city'),''),city)
            where id=patient.id returning * into patient;
        else
          insert into clinic_private.patients(name,phone,email,age,gender,city)
            values(btrim(p_data->>'name'),phone_value,coalesce(btrim(p_data->>'email'),''),nullif(p_data->>'age','')::integer,
                   coalesce(p_data->>'gender',''),coalesce(btrim(p_data->>'city'),''))
            returning * into patient;
          if not staff_access then
            insert into clinic_private.patient_access(user_id,patient_id) values(actor,patient.id);
          end if;
        end if;
      end if;
      if p_data->>'channel'='email' and patient.email='' then raise exception 'Email required' using errcode='22023'; end if;
      insert into clinic_private.appointments(patient_id,requested_by,request_id,request_data,date,time,visit_type,channel,symptoms,duration,history,allergies,duration_minutes)
        values(patient.id,actor,request_key,p_data,booking_date,booking_time,p_data->>'visit_type',p_data->>'channel',btrim(p_data->>'symptoms'),
               coalesce(p_data->>'duration',''),coalesce(p_data->>'history',''),coalesce(p_data->>'allergies',''),booking_minutes)
        returning * into visit;
      insert into clinic_private.notifications(visit_id,kind,channel,destination)
        values(visit.id,'appointment-confirmation',visit.channel,case when visit.channel='email' then patient.email else patient.phone end);
      if visit.visit_type='followup' and booking_date-2>today then
        insert into clinic_private.notifications(visit_id,kind,channel,destination,due_at)
          values(visit.id,'followup-reminder',visit.channel,case when visit.channel='email' then patient.email else patient.phone end,booking_date-2);
      end if;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'appointment-booked',visit.id);
      return to_jsonb(visit)-'request_data'-'requested_by';
    when 'my_patients' then
      return coalesce((select jsonb_agg(to_jsonb(p)-'archived_at' order by p.name)
        from clinic_private.patients p join clinic_private.patient_access a on a.patient_id=p.id
        where a.user_id=actor and p.archived_at is null),'[]');
    when 'my_appointments' then
      return coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'patient_id',v.patient_id,'patient_name',p.name,'date',v.date,'time',v.time,
        'visit_type',v.visit_type,'status',v.status,'fee',v.fee,'payment',v.payment,'channel',v.channel,'duration_minutes',v.duration_minutes) order by v.date desc,v.time desc)
        from clinic_private.appointments v join clinic_private.patients p on p.id=v.patient_id
        join clinic_private.patient_access a on a.patient_id=p.id where a.user_id=actor and p.archived_at is null),'[]');
    when 'cancel' then
      if p_data->>'confirmation' is distinct from 'delete' then raise exception 'Confirmation required' using errcode='22023'; end if;
      target := (p_data->>'id')::uuid;
      select v.* into visit from clinic_private.appointments v join clinic_private.patients p on p.id=v.patient_id
        where v.id=target and p.archived_at is null and (staff_access or exists(
          select 1 from clinic_private.patient_access a where a.patient_id=v.patient_id and a.user_id=actor)) for update of v;
      if not found then raise exception 'Appointment unavailable' using errcode='42501'; end if;
      if visit.status='cancelled' then return jsonb_build_object('id',target,'status','cancelled'); end if;
      if visit.status<>'confirmed' then raise exception 'Only confirmed appointments can be cancelled' using errcode='22023'; end if;
      update clinic_private.appointments set status='cancelled' where id=target;
      update clinic_private.notifications set status='void' where visit_id=target and kind='followup-reminder';
      select * into patient from clinic_private.patients where id=visit.patient_id;
      insert into clinic_private.notifications(visit_id,kind,channel,destination)
        values(target,'appointment-cancelled',visit.channel,case when visit.channel='email' then patient.email else patient.phone end);
      insert into clinic_private.deletion_log(kind,target_id,actor_id,retain_until) values('appointment',target,actor,(today+interval '4 years')::date);
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'appointment-cancelled',target);
      return jsonb_build_object('id',target,'status','cancelled');
    when 'search_patients' then
      search_value := lower(btrim(coalesce(p_data->>'query','')));
      page_offset := greatest(0,least(100000,coalesce((p_data->>'offset')::integer,0)));
      return coalesce((select jsonb_agg(to_jsonb(p)) from (
        select id,name,phone,email,age,gender,city from clinic_private.patients
        where archived_at is null and (search_value='' or
          (position(btrim(regexp_replace(search_value,'[0-9+() -]+',' ','g')) in lower(name))>0
          and position(regexp_replace(regexp_replace(search_value,'[^0-9]','','g'),'^(91)([0-9]{10})$','\2') in phone)>0))
        order by lower(name),id limit 100 offset page_offset) p),'[]');
    when 'patient_record' then
      target := (p_data->>'id')::uuid;
      select * into patient from clinic_private.patients where id=target and archived_at is null;
      if not found then raise exception 'Patient unavailable' using errcode='P0002'; end if;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'patient-record-viewed',target);
      return jsonb_build_object('patient',to_jsonb(patient),'appointments',coalesce((select jsonb_agg(to_jsonb(v)-'request_data'-'requested_by' order by date desc,time desc)
        from clinic_private.appointments v where patient_id=target),'[]'),'prescriptions',coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc)
        from clinic_private.prescriptions r where patient_id=target),'[]'));
    when 'staff_appointments' then
      page_offset := greatest(0,least(100000,coalesce((p_data->>'offset')::integer,0)));
      return coalesce((select jsonb_agg(to_jsonb(v)) from (select a.id,a.patient_id,p.name patient_name,p.phone,a.date,a.time,a.visit_type,a.status,a.fee,a.payment,a.duration_minutes
        from clinic_private.appointments a join clinic_private.patients p on p.id=a.patient_id where p.archived_at is null
        order by a.date desc,a.time desc,a.id limit 100 offset page_offset) v),'[]');
    when 'set_visit_notes', 'complete_visit' then
      target := (p_data->>'id')::uuid;
      select v.* into visit from clinic_private.appointments v join clinic_private.patients p on p.id=v.patient_id
        where v.id=target and p.archived_at is null for update of v;
      if not found or visit.status='cancelled' then raise exception 'Appointment unavailable' using errcode='22023'; end if;
      if p_action='complete_visit' then
        update clinic_private.appointments set status='completed' where id=target returning * into visit;
        update clinic_private.notifications set status='void' where visit_id=target and kind='followup-reminder';
      else
        update clinic_private.appointments set notes=coalesce(p_data->>'notes',notes),medicines=coalesce(p_data->>'medicines',medicines)
          where id=target returning * into visit;
      end if;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,p_action,target);
      return to_jsonb(visit)-'request_data'-'requested_by';
    when 'save_prescription' then
      request_key := (p_data->>'request_id')::uuid;
      if request_key is null then raise exception 'Request ID required' using errcode='22023'; end if;
      target := (p_data->>'patient_id')::uuid;
      select * into patient from clinic_private.patients where id=target and archived_at is null;
      if not found then raise exception 'Patient unavailable' using errcode='P0002'; end if;
      select * into rx from clinic_private.prescriptions where author_id=actor and request_id=request_key;
      if found then
        if rx.patient_id<>target or rx.text is distinct from coalesce(p_data->>'text','')
          or rx.strokes is distinct from coalesce(p_data->'strokes','[]')
          or rx.visit_id is distinct from nullif(p_data->>'visit_id','')::uuid then
          raise exception 'Request ID already used' using errcode='23505';
        end if;
        return to_jsonb(rx);
      end if;
      if nullif(p_data->>'visit_id','') is not null and not exists(select 1 from clinic_private.appointments
        where id=(p_data->>'visit_id')::uuid and patient_id=target and status<>'cancelled') then
        raise exception 'Visit unavailable' using errcode='22023';
      end if;
      if btrim(coalesce(p_data->>'text',''))='' and coalesce(p_data->'strokes','[]')='[]' then
        raise exception 'Prescription is empty' using errcode='22023';
      end if;
      select * into site from clinic_private.site_settings where singleton;
      insert into clinic_private.prescriptions(request_id,patient_id,visit_id,author_id,text,strokes,patient_name,patient_phone,doctor_name,hospital_name)
        values(request_key,target,nullif(p_data->>'visit_id','')::uuid,actor,coalesce(p_data->>'text',''),coalesce(p_data->'strokes','[]'),
          patient.name,patient.phone,site.doctor_name,site.hospital) returning * into rx;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'prescription-saved',rx.id);
      return to_jsonb(rx);
    when 'add_leave' then
      start_day := (p_data->>'start')::date; end_day := (p_data->>'end')::date;
      if p_data->>'confirmation' is distinct from 'delete' or start_day is null or end_day is null
        or start_day<today or end_day<start_day then raise exception 'Invalid leave or confirmation' using errcode='22023'; end if;
      if exists(select 1 from clinic_private.leaves where archived_at is null and start_date<=end_day and end_date>=start_day) then
        raise exception 'Leave overlaps existing leave' using errcode='23505';
      end if;
      insert into clinic_private.leaves(start_date,end_date,reason,created_by) values(start_day,end_day,coalesce(p_data->>'reason',''),actor)
        returning * into leave_row;
      insert into clinic_private.notifications(visit_id,kind,channel,destination)
        select v.id,'doctor-leave',v.channel,case when v.channel='email' then p.email else p.phone end
        from clinic_private.appointments v join clinic_private.patients p on p.id=v.patient_id
        where v.status='confirmed' and v.date between start_day and end_day;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'leave-added',leave_row.id);
      return to_jsonb(leave_row);
    when 'remove_leave', 'archive_patient' then
      if p_data->>'confirmation' is distinct from 'delete' then raise exception 'Confirmation required' using errcode='22023'; end if;
      target := (p_data->>'id')::uuid;
      if p_action='remove_leave' then
        update clinic_private.leaves set archived_at=now() where id=target and archived_at is null;
      else
        if exists(select 1 from clinic_private.appointments where patient_id=target and status='confirmed') then
          raise exception 'Resolve confirmed appointments before archiving this patient' using errcode='22023';
        end if;
        update clinic_private.patients set archived_at=now() where id=target and archived_at is null;
      end if;
      if not found then raise exception 'Record unavailable' using errcode='P0002'; end if;
      insert into clinic_private.deletion_log(kind,target_id,actor_id,retain_until)
        values(case when p_action='remove_leave' then 'leave' else 'patient' end,target,actor,(today+interval '7 years')::date);
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,p_action,target);
      return jsonb_build_object('id',target,'archived',true);
    when 'restore' then
      target := (p_data->>'id')::uuid;
      select * into site_archive from clinic_private.site_archives where id=target and restored_at is null for update;
      if found then
        if site_archive.kind='review' then
          update clinic_private.review_cards set archived_at=null where id=site_archive.target_id;
        elsif site_archive.kind='photo' and site_archive.payload->>'remote'='true' then
          update clinic_private.photos set archived_at=null where id=site_archive.target_id::uuid;
        else
          update clinic_private.site_settings set visibility=visibility-('removed:'||site_archive.kind||':'||site_archive.target_id),updated_at=now() where singleton;
        end if;
        update clinic_private.site_archives set restored_at=now(),restored_by=actor where id=target;
        update clinic_private.site_settings set updated_at=now() where singleton;
        insert into clinic_private.audit_log(actor_id,action,entity_id,details)
          values(actor,'site-item-restored',target,jsonb_build_object('kind',site_archive.kind,'target',site_archive.target_id));
        return jsonb_build_object('id',target,'restored',true);
      end if;
      select * into archive from clinic_private.deletion_log where id=target and restored_at is null for update;
      if not found then raise exception 'Archive unavailable' using errcode='P0002'; end if;
      if archive.kind='appointment' then
        select * into visit from clinic_private.appointments where id=archive.target_id;
        if visit.status<>'cancelled' or (visit.date+visit.time) at time zone 'Asia/Kolkata'<=now()
          or exists(select 1 from clinic_private.leaves where archived_at is null and visit.date between start_date and end_date)
          or exists(select 1 from clinic_private.patients where id=visit.patient_id and archived_at is not null) then
          raise exception 'Appointment cannot be restored' using errcode='22023';
        end if;
        perform clinic_private.require_slots(visit.date,visit.time,visit.duration_minutes,visit.id);
        update clinic_private.appointments set status='confirmed' where id=visit.id;
        update clinic_private.notifications set status='void' where visit_id=visit.id and kind='appointment-cancelled';
        update clinic_private.notifications set status='preview' where visit_id=visit.id and kind='followup-reminder' and due_at>today;
      elsif archive.kind='leave' then
        select * into leave_row from clinic_private.leaves where id=archive.target_id;
        if exists(select 1 from clinic_private.leaves where archived_at is null and start_date<=leave_row.end_date and end_date>=leave_row.start_date) then
          raise exception 'Leave overlaps existing leave' using errcode='23505';
        end if;
        update clinic_private.leaves set archived_at=null where id=archive.target_id;
      else
        update clinic_private.patients set archived_at=null where id=archive.target_id;
      end if;
      update clinic_private.deletion_log set restored_at=now(),restored_by=actor where id=target;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'record-restored',archive.target_id);
      return jsonb_build_object('id',target,'restored',true);
    when 'leaves' then
      return coalesce((select jsonb_agg(to_jsonb(l) order by start_date) from clinic_private.leaves l where archived_at is null),'[]');
    when 'notifications' then
      return coalesce((select jsonb_agg(to_jsonb(n)) from (select x.*,p.name patient_name
        from clinic_private.notifications x join clinic_private.appointments a on a.id=x.visit_id
        join clinic_private.patients p on p.id=a.patient_id order by x.created_at desc limit 200) n),'[]');
    when 'deletion_log' then
      return coalesce((select jsonb_agg(item order by at desc) from (
        select to_jsonb(d) item, d.deleted_at at from clinic_private.deletion_log d
        union all select to_jsonb(s),s.deleted_at from clinic_private.site_archives s
      ) rows),'[]');
    when 'audit' then
      return coalesce((select jsonb_agg(to_jsonb(a)) from (select * from clinic_private.audit_log order by id desc limit 200) a),'[]');
    when 'export' then
      if p_data->'consent' is distinct from 'true'::jsonb or length(btrim(coalesce(p_data->>'purpose',''))) not between 3 and 200 then
        raise exception 'Export purpose and consent required' using errcode='22023';
      end if;
      case p_data->>'dataset'
        when 'patients' then select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'phone',phone,'email',email,'age',age,'gender',gender)),'[]') into result from clinic_private.patients where archived_at is null;
        when 'appointments' then select coalesce(jsonb_agg(case when p_data->'clinical'='true'::jsonb then to_jsonb(v)-'request_data'-'requested_by'
          else jsonb_build_object('id',id,'patient_id',patient_id,'date',date,'time',time,'status',status,'fee',fee,'payment',payment) end),'[]') into result from clinic_private.appointments v;
        when 'logs' then select coalesce(jsonb_agg(to_jsonb(a)),'[]') into result from clinic_private.audit_log a;
        when 'deletion-log' then select coalesce(jsonb_agg(item order by at desc),'[]') into result from (
          select to_jsonb(d) item,d.deleted_at at from clinic_private.deletion_log d
          union all select to_jsonb(s),s.deleted_at from clinic_private.site_archives s
        ) rows;
        else raise exception 'Unsupported dataset' using errcode='22023';
      end case;
      insert into clinic_private.audit_log(actor_id,action,details) values(actor,'data-export',jsonb_build_object(
        'dataset',p_data->>'dataset','purpose',p_data->>'purpose','clinical',coalesce(p_data->'clinical','false'),'rows',jsonb_array_length(result)));
      return result;
    when 'save_site' then
      select * into site from clinic_private.site_settings where singleton;
      if p_data ? 'expected_updated_at' and (p_data->>'expected_updated_at')::timestamptz is distinct from site.updated_at then
        raise exception 'Website settings changed; reload before editing' using errcode='23505';
      end if;
      if p_data ? 'award_photos' and (jsonb_typeof(p_data->'award_photos')<>'array' or exists(
        select 1 from jsonb_array_elements(p_data->'award_photos') x(value)
        where jsonb_typeof(x.value)<>'string' or not (
          x.value #>> '{}' in ('herbal-oil','therapy','yoga','nature','hero-spa','doctor-man','tea')
          or exists(select 1 from clinic_private.photos f where f.id::text=x.value #>> '{}' and f.archived_at is null)
        )
      )) then raise exception 'Invalid award photo selection' using errcode='22023'; end if;
      update clinic_private.site_settings set address_title=coalesce(p_data->>'address_title',address_title),
        reviews_url=coalesce(p_data->>'reviews_url',reviews_url),award_photos=coalesce(p_data->'award_photos',award_photos),hospital=coalesce(p_data->>'hospital',hospital),doctor_name=coalesce(p_data->>'doctor_name',doctor_name),
        credentials=coalesce(p_data->>'credentials',credentials),address=coalesce(p_data->>'address',address),hours=coalesce(p_data->>'hours',hours),
        achievements=coalesce(p_data->'achievements',achievements),visibility=coalesce(p_data->'visibility',visibility),
        cards=coalesce(p_data->'cards',cards),navigation=coalesce(p_data->'navigation',navigation),updated_at=now() where singleton;
      insert into clinic_private.audit_log(actor_id,action) values(actor,'site-settings-saved');
      return jsonb_build_object('saved',true);
    when 'set_visibility' then
      visibility_key := p_data->>'key';
      if visibility_key is null or length(visibility_key) not between 1 and 110 or visibility_key like 'removed:%'
        or jsonb_typeof(p_data->'visible') is distinct from 'boolean' then
        raise exception 'Invalid visibility option' using errcode='22023';
      end if;
      update clinic_private.site_settings set visibility=jsonb_set(visibility,array[visibility_key],p_data->'visible',true),updated_at=now() where singleton;
      insert into clinic_private.audit_log(actor_id,action,details) values(actor,'site-visibility-updated',jsonb_build_object('key',visibility_key));
      return jsonb_build_object('saved',true);
    when 'add_review' then
      if length(btrim(coalesce(p_data->>'name',''))) not between 1 and 70 then raise exception 'Invalid sample name' using errcode='22023'; end if;
      insert into clinic_private.review_cards(name,body)
        values(btrim(p_data->>'name')||' · Sample',btrim(p_data->>'text')) returning id into site_id;
      update clinic_private.site_settings set updated_at=now() where singleton;
      insert into clinic_private.audit_log(actor_id,action,details) values(actor,'sample-review-added',jsonb_build_object('id',site_id));
      return jsonb_build_object('id',site_id);
    when 'archive_site' then
      if p_data->>'confirmation' is distinct from 'delete' then raise exception 'Confirmation required' using errcode='22023'; end if;
      site_kind := p_data->>'kind';
      site_id := p_data->>'id';
      if site_kind is null or site_kind not in ('section','content','nav','card','review','photo') or site_id is null or length(site_id) not between 1 and 100 then
        raise exception 'Invalid website item' using errcode='22023';
      end if;
      select * into site from clinic_private.site_settings where singleton;
      visibility_key := 'removed:'||site_kind||':'||site_id;
      if site.visibility->visibility_key='true'::jsonb then raise exception 'Website item already archived' using errcode='23505'; end if;
      if site_kind='review' then
        update clinic_private.review_cards set archived_at=now() where id=site_id and archived_at is null returning name into site_label;
        if not found then raise exception 'Review unavailable' using errcode='P0002'; end if;
      elsif site_kind='photo' and site_id not in ('herbal-oil','therapy','yoga','nature','hero-spa','doctor-man','tea') then
        update clinic_private.photos set archived_at=now() where id::text=site_id and archived_at is null returning title into site_label;
        if not found then raise exception 'Photo unavailable' using errcode='P0002'; end if;
      else
        if site_kind in ('nav','card') then
          select coalesce(item->>'label',item->>'title') into site_label
          from jsonb_array_elements(case when site_kind='nav' then site.navigation else site.cards end) item
          where item->>'id'=site_id;
          if not found then raise exception 'Website item unavailable' using errcode='P0002'; end if;
        elsif site_kind='section' and site_id not in ('home','care-values','treatments','approach','doctors','journey','journal','faqs','contact','photos','reviews','address','site-footer','doctor-front','wellness-gallery','conditions','faq-bot') then
          raise exception 'Invalid website section' using errcode='22023';
        elsif site_kind='content' and site_id !~ '^(treatment|journal|faq)-[0-9]+$' then
          raise exception 'Invalid website content' using errcode='22023';
        end if;
        update clinic_private.site_settings set visibility=jsonb_set(visibility,array[visibility_key],'true',true),updated_at=now() where singleton;
      end if;
      insert into clinic_private.site_archives(kind,target_id,actor_id,retain_until,payload)
        values(site_kind,site_id,actor,(today+interval '7 years')::date,jsonb_build_object('label',coalesce(site_label,site_id),
          'remote',site_kind='photo' and site_id not in ('herbal-oil','therapy','yoga','nature','hero-spa','doctor-man','tea'))) returning id into target;
      update clinic_private.site_settings set updated_at=now() where singleton;
      insert into clinic_private.audit_log(actor_id,action,entity_id,details)
        values(actor,'site-item-archived',target,jsonb_build_object('kind',site_kind,'target',site_id));
      return jsonb_build_object('id',target,'archived',true);
    when 'save_review' then
      if not exists(select 1 from clinic_private.review_cards where id=p_data->>'review_id' and archived_at is null) then
        raise exception 'Sample review unavailable' using errcode='P0002';
      end if;
      insert into clinic_private.review_drafts(review_id,reply,edited_by) values(p_data->>'review_id',btrim(p_data->>'reply'),actor)
      on conflict(review_id) do update set reply=excluded.reply,edited_by=actor,updated_at=now();
      insert into clinic_private.audit_log(actor_id,action) values(actor,'review-draft-saved');
      return jsonb_build_object('saved',true,'published',false);
    when 'review_drafts' then
      return coalesce((select jsonb_agg(to_jsonb(r) order by updated_at desc) from clinic_private.review_drafts r),'[]');
    when 'add_photo' then
      image_bytes := decode(p_data->>'data','base64');
      if substring(image_bytes from 1 for 4) is distinct from convert_to('RIFF','UTF8')
        or substring(image_bytes from 9 for 4) is distinct from convert_to('WEBP','UTF8') then
        raise exception 'Compressed WebP required' using errcode='22023';
      end if;
      insert into clinic_private.photos(title,target,image) values(btrim(p_data->>'title'),p_data->>'target',image_bytes) returning id into target;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'photo-added',target);
      return jsonb_build_object('id',target);
    when 'remove_photo' then
      if p_data->>'confirmation' is distinct from 'delete' then raise exception 'Confirmation required' using errcode='22023'; end if;
      target := (p_data->>'id')::uuid;
      update clinic_private.photos set archived_at=now() where id=target and archived_at is null;
      if not found then raise exception 'Photo unavailable' using errcode='P0002'; end if;
      insert into clinic_private.site_archives(kind,target_id,actor_id,retain_until,payload)
        select 'photo',id::text,actor,(today+interval '7 years')::date,jsonb_build_object('label',title,'remote',true)
        from clinic_private.photos where id=target;
      update clinic_private.site_settings set updated_at=now() where singleton;
      insert into clinic_private.audit_log(actor_id,action,entity_id) values(actor,'photo-archived',target);
      return jsonb_build_object('id',target,'archived',true);
    else raise exception 'Unknown operation' using errcode='22023';
  end case;
end;
$$;

revoke all on function clinic_private.dispatch(uuid,uuid,text,jsonb) from public;
commit;
