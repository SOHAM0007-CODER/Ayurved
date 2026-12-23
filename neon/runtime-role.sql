-- Run as the database owner after the clinic migrations in a new trial database.
-- Create this role once and assign a strong generated password separately.
create role clinic_app login noinherit nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema clinic_private to clinic_app;
grant execute on function clinic_private.dispatch(uuid,uuid,text,jsonb) to clinic_app;
