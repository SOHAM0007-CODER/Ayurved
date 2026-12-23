begin;

alter table clinic_private.site_settings
  add column address_title text not null default 'Swasthyam Ayurvedic Hospital' check(length(btrim(address_title)) between 1 and 100),
  add column reviews_url text not null default '' check(length(reviews_url)<=300 and (reviews_url='' or reviews_url ~ '^https://[^[:space:]]+$')),
  add column award_photos jsonb not null default '[]' check(jsonb_typeof(award_photos)='array' and jsonb_array_length(award_photos)<=12);

-- Make the original built-in navigation available for admin management as well as on the website.
update clinic_private.site_settings set navigation='[
  {"id":"home","label":"Home","target":"home"},
  {"id":"treatments","label":"Treatments","target":"treatments"},
  {"id":"faqs","label":"FAQs","target":"faqs"},
  {"id":"reviews","label":"Reviews","target":"reviews"},
  {"id":"photos","label":"Photos","target":"photos"},
  {"id":"story","label":"Our story","target":"approach"},
  {"id":"doctor","label":"Our doctor","target":"doctors"},
  {"id":"journal","label":"Journal","target":"journal"},
  {"id":"my-appointments","label":"My appointments","target":"my-appointments"},
  {"id":"about","label":"About Us","target":"approach"},
  {"id":"contact","label":"Contact","target":"contact"}
]'::jsonb where singleton and navigation='[]'::jsonb;

create table clinic_private.review_cards (
  id text primary key default gen_random_uuid()::text check(length(id) between 1 and 100),
  name text not null check(length(btrim(name)) between 1 and 100),
  body text not null check(length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
-- These are the same illustrative public review cards already in the website.
insert into clinic_private.review_cards(id,name,body) values
  ('r1','Aditi S. · Sample','A calm space and a thoughtful conversation. I appreciated having time to ask my questions.'),
  ('r2','Rahul M. · Sample','The appointment experience felt easy to follow, from choosing a time to understanding the next steps.'),
  ('r3','Neha K. · Sample','A warm welcome and a personal approach. A lovely example of the care experience.');

create table clinic_private.site_archives (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('section','content','nav','card','review','photo')),
  target_id text not null check(length(target_id) between 1 and 100),
  actor_id uuid not null,
  deleted_at timestamptz not null default now(),
  retain_until date not null,
  restored_at timestamptz,
  restored_by uuid,
  payload jsonb not null default '{}'
);
create unique index site_archive_open_idx on clinic_private.site_archives(kind,target_id) where restored_at is null;
alter table clinic_private.review_cards enable row level security;
alter table clinic_private.site_archives enable row level security;
revoke all on clinic_private.review_cards, clinic_private.site_archives from public;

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
    when 'availability' then
      start_day := coalesce((p_data->>'start')::date,today);
      end_day := coalesce((p_data->>'end')::date,start_day);
      if start_day < today or end_day < start_day or end_day > (case when staff_access then today+120 else date_trunc('week',today::timestamp)::date+6 end) then
        raise exception 'Date range unavailable' using errcode='22023';
      end if;
      return coalesce((select jsonb_agg(jsonb_build_object('date',d.day::date,'time',t.slot,'available',
          (d.day::date+t.slot) at time zone 'Asia/Kolkata'>now()
          and not exists(select 1 from clinic_private.appointments a where a.date=d.day::date and a.time=t.slot and a.status<>'cancelled')
          and not exists(select 1 from clinic_private.leaves l where l.archived_at is null and d.day::date between l.start_date and l.end_date))
          order by d.day,t.slot)
        from generate_series(start_day::timestamp,end_day::timestamp,interval '1 day') d(day)
        cross join unnest(array['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00']::time[]) t(slot)), '[]');
    else null;
  end case;

  if actor is null then raise exception 'Sign in required' using errcode='28000'; end if;
  if p_action='me' then return jsonb_build_object('user_id',actor,'role',actor_role); end if;
  if p_action in ('search_patients','patient_record','staff_appointments','set_visit_notes','complete_visit',
      'save_prescription','add_leave','remove_leave','leaves','notifications') and not staff_access then
    raise exception 'Staff access required' using errcode='42501';
  end if;
  if p_action in ('archive_patient','deletion_log','restore','export','audit','save_site','save_review','review_drafts','add_photo','remove_photo','add_review','archive_site','set_visibility')
      and actor_role<>'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;

  -- Serializes booking, leave, cancellation, archiving and restoration for this single doctor.
  -- The partial unique index independently prevents duplicate active slots.
  if p_action in ('book','cancel','add_leave','remove_leave','archive_patient','restore') then
    perform pg_advisory_xact_lock(41927131);
  end if;

  if p_action in ('save_site','set_visibility','add_review','archive_site','remove_photo','add_photo','restore') then
    perform pg_advisory_xact_lock(41927132);
  end if;

  case p_action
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
      if booking_date is null or booking_time is null or booking_date<today
        or booking_date>(case when staff_access then today+120 else date_trunc('week',today::timestamp)::date+6 end)
        or (booking_date+booking_time) at time zone 'Asia/Kolkata' <= now() then
        raise exception 'Date or time unavailable' using errcode='22023';
      end if;
      if coalesce(p_data->>'mode','clinic')<>'clinic' or p_data->'consent' is distinct from 'true'::jsonb then
        raise exception 'In-clinic booking and consent required' using errcode='22023';
      end if;
      if exists(select 1 from clinic_private.leaves where archived_at is null and booking_date between start_date and end_date)
        or exists(select 1 from clinic_private.appointments where date=booking_date and time=booking_time and status<>'cancelled') then
        raise exception 'Slot just taken or unavailable' using errcode='23505';
      end if;
      target := nullif(p_data->>'patient_id','')::uuid;
      if target is not null then
        select * into patient from clinic_private.patients p where p.id=target and archived_at is null
          and (staff_access or exists(select 1 from clinic_private.patient_access a where a.patient_id=p.id and a.user_id=actor));
        if not found then raise exception 'Patient unavailable' using errcode='42501'; end if;
      else
        phone_value := regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g');
        phone_value := regexp_replace(phone_value,'^(91|0)([6-9][0-9]{9})$','\2');
        insert into clinic_private.patients(name,phone,email,age,gender,city)
          values(btrim(p_data->>'name'),phone_value,coalesce(btrim(p_data->>'email'),''),nullif(p_data->>'age','')::integer,
                 coalesce(p_data->>'gender',''),coalesce(btrim(p_data->>'city'),''))
          returning * into patient;
        if not staff_access then
          insert into clinic_private.patient_access(user_id,patient_id) values(actor,patient.id);
        end if;
      end if;
      if p_data->>'channel'='email' and patient.email='' then raise exception 'Email required' using errcode='22023'; end if;
      insert into clinic_private.appointments(patient_id,requested_by,request_id,request_data,date,time,visit_type,channel,symptoms,duration,history,allergies)
        values(patient.id,actor,request_key,p_data,booking_date,booking_time,p_data->>'visit_type',p_data->>'channel',btrim(p_data->>'symptoms'),
               coalesce(p_data->>'duration',''),coalesce(p_data->>'history',''),coalesce(p_data->>'allergies',''))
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
        'visit_type',v.visit_type,'status',v.status,'fee',v.fee,'payment',v.payment) order by v.date desc,v.time desc)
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
      return coalesce((select jsonb_agg(to_jsonb(v)) from (select a.id,a.patient_id,p.name patient_name,p.phone,a.date,a.time,a.visit_type,a.status,a.fee,a.payment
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
