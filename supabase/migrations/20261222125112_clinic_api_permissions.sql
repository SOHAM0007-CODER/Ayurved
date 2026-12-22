begin;
-- Authorized for the dedicated Swasthyam Ayurved API only. No table or secret grants.
grant usage on schema clinic_private to anon, authenticated;
grant execute on function clinic_private.dispatch(text,jsonb) to anon, authenticated;
grant execute on function public.clinic_request(text,jsonb) to anon, authenticated;
commit;
