import { addDays, currentWeek, indiaDate, seedState } from './demo-core.mjs';
import { migrateClinicState } from './clinic-core.mjs';

export class ClinicApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
let expectedUser=null;
export function setExpectedUser(userId){expectedUser=userId||null;}

export async function clinicMode() {
  try {
    const response = await fetch('/api/clinic/status', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
    if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) return false;
    if (!response.ok) return true;
    return (await response.json()).configured !== false;
  } catch {
    // A network failure must never silently switch an active clinic into the sample database.
    return true;
  }
}

async function request(path, body) {
  let response;
  try {
    response = await fetch('/api/clinic/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000)
    });
  } catch {
    throw new ClinicApiError(503, 'The clinic connection is unavailable. Please try again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new ClinicApiError(response.status, result?.error || 'Clinic request failed.');
  return result;
}

export const login = (email, password) => request('login', { email, password });
export async function startGoogle(next) {
  const result=await request('google/start',{next});
  const url=new URL(result.url);
  if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.pathname!=='/auth/v1/authorize'){
    throw new ClinicApiError(502,'Unexpected sign-in destination.');
  }
  window.location.assign(url.toString());
}
export const logout = () => request('logout', { expected_user:expectedUser });
export const rpc = (action, data = {}) => request('rpc', { action, data, expected_user:expectedUser });

export function emptyClinicState() {
  const state = seedState();
  Object.assign(state, {
    patients: [], appointments: [], notes: {}, prescriptions: [], trash: [],
    notifications: [], leaves: [], audit: []
  });
  return migrateClinicState(state);
}

export const appointment = row => ({
  ...row, patientId: row.patient_id, visitType: row.visit_type, mode: 'clinic',
  time: String(row.time).slice(0, 5), notes: row.notes || '', medicines: row.medicines || ''
});
export const leave = row => ({ ...row, start: row.start_date, end: row.end_date });
export const archive = row => ({
  ...row, target: row.target_id, actor: row.actor_id, at: row.deleted_at,
  retainUntil: row.retain_until, payload: row.payload||{}
});
export const audit = row => ({
  ...row, actor: row.actor_id, at: row.created_at, detail: JSON.stringify(row.details || {})
});
export const notification = row => ({
  ...row, visitId: row.visit_id, patientName: row.patient_name, dueAt: row.due_at,
  at: row.created_at, text: row.kind.replaceAll('-', ' ')
});
export const prescription = row => ({
  ...row, patientId: row.patient_id, visitId: row.visit_id, patientName: row.patient_name,
  patientPhone: row.patient_phone, doctor: { name: row.doctor_name }, hospital: row.hospital_name,
  address: { text: '' }, savedAt: row.created_at, date: indiaDate(new Date(row.created_at))
});

export function bookingPayload(draft, requestId) {
  return {
    request_id: requestId, date: draft.date, time: draft.time, mode: 'clinic',
    patient_id: draft.patientId || null, name: draft.name, phone: draft.phone,
    email: draft.email, age: draft.age === '' ? null : draft.age, gender: draft.gender,
    city: draft.city, symptoms: draft.symptoms, duration: draft.duration,
    history: draft.history, allergies: draft.allergies, visit_type: draft.visitType,
    channel: draft.channel, consent: draft.consent
  };
}

export async function availabilityFor(date, staff) {
  const today = indiaDate();
  const week = currentWeek();
  const start = staff ? date : today;
  const end = staff ? date : week.at(-1).key;
  if (!start || start < today || end > addDays(today, 120)) return [];
  return rpc('availability', { start, end });
}

export async function paged(action, data = {}) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const page = await rpc(action, { ...data, offset });
    records.push(...page);
    if (page.length < 100) return records;
    if (offset >= 100000) throw new ClinicApiError(400, 'Use a narrower search.');
  }
}

export function asBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
