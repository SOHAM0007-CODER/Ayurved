import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { createClinicService, validateConfig } from './clinic-service.mjs';

export function createClinicApi(env = process.env) {
  const config = validateConfig(env);
  const database = config && new URL(config.databaseUrl);
  database?.searchParams.delete('sslmode');
  database?.searchParams.delete('channel_binding');
  const pool = config && new pg.Pool({
    connectionString: database.toString(),
    ssl: { rejectUnauthorized: true },
    max: 8,
    connectionTimeoutMillis: 12000,
    idleTimeoutMillis: 20000,
    statement_timeout: 15000,
    application_name: 'swasthyam-clinic'
  });
  pool?.on('error', () => console.error('Clinic database connection interrupted.'));
  const service = createClinicService(config, {
    cookieSecret: env.CLINIC_AUTH_COOKIE_SECRET || randomBytes(32).toString('hex'),
    query: async (sql, params) => (await pool.query(sql, params)).rows
  });

  return async function clinicApi(req, res, pathname) {
    if (!pathname.startsWith('/api/clinic/')) return false;
    const scheme = config && new URL(config.origin).protocol || 'http:';
    const url = new URL(req.url, scheme + '//' + (req.headers.host || 'localhost'));
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    const options = { method: req.method, headers };
    if (!['GET', 'HEAD'].includes(req.method)) {
      options.body = Readable.toWeb(req);
      options.duplex = 'half';
    }
    const response = await service(new Request(url, options));
    for (const [name, value] of response.headers) {
      if (name !== 'set-cookie') res.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.writeHead(response.status);
    res.end(Buffer.from(await response.arrayBuffer()));
    return true;
  };
}
