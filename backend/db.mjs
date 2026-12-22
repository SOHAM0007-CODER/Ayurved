import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { seedState } from '../frontend/public/demo-core.mjs';
import { migrateClinicState } from '../frontend/public/clinic-core.mjs';
import { SLOT_MINUTES, clockMinutes, timeAfter } from '../frontend/public/slot-duration.mjs';

let pool;
let initialized;
export function database() {
  if (!process.env.DATABASE_URL) throw Object.assign(new Error('Database configuration is required.'), { status: 503 });
  if (!pool) {
    const url = new URL(process.env.DATABASE_URL);
    const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && !process.env.VERCEL && process.env.NODE_ENV!=='production';
    // Configure TLS explicitly so a connection-string SSL option cannot override certificate verification.
    for (const key of ['sslmode','sslcert','sslkey','sslrootcert','ssl']) url.searchParams.delete(key);
    const ssl=local?false:{rejectUnauthorized:true,...(process.env.DATABASE_CA_CERT?{ca:process.env.DATABASE_CA_CERT.replaceAll('\\n','\n')}:{})};
    pool = new pg.Pool({ connectionString:url.toString(),ssl,max:4,connectionTimeoutMillis:10000,idleTimeoutMillis:10000,query_timeout:15000 });
  }
  return pool;
}

export async function initialize() {
  if (initialized) return initialized;
  initialized = (async () => {
    const client = await database().connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(481295013)');
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS swasthyam;
        CREATE TABLE IF NOT EXISTS swasthyam.accounts (
          id uuid PRIMARY KEY, email text UNIQUE NOT NULL, password_hash text NOT NULL,
          role text NOT NULL CHECK (role IN ('patient','doctor','admin')), created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS swasthyam.sessions (
          token_hash text PRIMARY KEY, account_id uuid NOT NULL REFERENCES swasthyam.accounts(id) ON DELETE CASCADE,
          expires_at timestamptz NOT NULL
        );
        CREATE TABLE IF NOT EXISTS swasthyam.auth_limits (
          key text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
        );
        CREATE TABLE IF NOT EXISTS swasthyam.clinic (
          id integer PRIMARY KEY CHECK (id=1), data jsonb NOT NULL, revision bigint NOT NULL DEFAULT 0
        );
        REVOKE ALL ON SCHEMA swasthyam FROM PUBLIC;
        REVOKE ALL ON ALL TABLES IN SCHEMA swasthyam FROM PUBLIC;
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
            REVOKE ALL ON SCHEMA swasthyam FROM anon;
            REVOKE ALL ON ALL TABLES IN SCHEMA swasthyam FROM anon;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
            REVOKE ALL ON SCHEMA swasthyam FROM authenticated;
            REVOKE ALL ON ALL TABLES IN SCHEMA swasthyam FROM authenticated;
          END IF;
        END $$;
      `);
      const initial = migrateClinicState(seedState());
      Object.assign(initial, { patients: [], appointments: [], prescriptions: [], notifications: [], audit: [], slots: [], trash: [], notes: {} });
      await client.query('INSERT INTO swasthyam.clinic(id,data) VALUES (1,$1) ON CONFLICT DO NOTHING', [JSON.stringify(initial)]);
      // Preserve existing coverage and appointment times when splitting old, longer availability blocks.
      const {rows:[row]}=await client.query('SELECT data FROM swasthyam.clinic WHERE id=1 FOR UPDATE');
      const before=JSON.stringify(row.data);
      migrateClinicState(row.data);
      if(row.data.slots.some(s=>clockMinutes(s.end)-clockMinutes(s.time)>SLOT_MINUTES)){
        row.data.slots=row.data.slots.flatMap(slot=>{
          const length=clockMinutes(slot.end)-clockMinutes(slot.time);
          if(length<=SLOT_MINUTES||!Number.isFinite(length))return [slot];
          const parts=[];
          for(let offset=0;offset<length;offset+=SLOT_MINUTES){
            parts.push({...slot,id:offset===0?slot.id:randomUUID(),time:timeAfter(slot.time,offset),end:timeAfter(slot.time,Math.min(offset+SLOT_MINUTES,length))});
          }
          return parts;
        });
      }
      if(JSON.stringify(row.data)!==before)await client.query('UPDATE swasthyam.clinic SET data=$1,revision=revision+1 WHERE id=1',[JSON.stringify(row.data)]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  })().catch(error => { initialized = undefined; throw error; });
  return initialized;
}

export async function readClinic() {
  const result = await database().query('SELECT data,revision FROM swasthyam.clinic WHERE id=1');
  return result.rows[0];
}
export async function readAvailability() {
  const {rows:[row]}=await database().query(`
    SELECT data->'slots' AS slots, data->'leaves' AS leaves,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',visit->'id','date',visit->'date','time',visit->'time','end',visit->'end','reservedUntil',visit->'reservedUntil','status',visit->'status'))
        FROM jsonb_array_elements(data->'appointments') visit WHERE visit->>'status'='confirmed'),'[]'::jsonb) AS appointments
    FROM swasthyam.clinic WHERE id=1
  `);
  return row;
}
// A row lock serializes every availability mutation, even across separate Vercel instances.
export async function changeClinic(change) {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    const { rows: [row] } = await client.query('SELECT data,revision FROM swasthyam.clinic WHERE id=1 FOR UPDATE');
    const result = await change(row.data);
    await client.query('UPDATE swasthyam.clinic SET data=$1,revision=revision+1 WHERE id=1', [JSON.stringify(row.data)]);
    await client.query('COMMIT');
    return { result, data: row.data, revision: String(BigInt(row.revision)+1n) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function closeDatabase() { if (pool) await pool.end(); }
