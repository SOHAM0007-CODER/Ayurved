import { neon } from '@neondatabase/serverless';
import { createClinicService, validateConfig } from './backend/clinic-service.mjs';

let clinic;
function getClinic(env) {
  if (!clinic) {
    const config = validateConfig(env);
    const sql = config && neon(config.databaseUrl);
    clinic = createClinicService(config, {
      cookieSecret: env.CLINIC_AUTH_COOKIE_SECRET,
      query: (statement, params) => sql.query(statement, params, {
        fetchOptions: { signal: AbortSignal.timeout(20000) }
      })
    });
  }
  return clinic;
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/clinic/')) {
      try {
        return await getClinic(env)(request);
      } catch {
        return Response.json({ error: 'Clinic backend is temporarily unavailable.' }, {
          status: 503, headers: { 'Cache-Control': 'no-store' }
        });
      }
    }
    return env.ASSETS.fetch(request);
  }
};
