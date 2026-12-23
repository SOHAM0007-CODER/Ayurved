import { addDays, currentWeek, indiaDate, seedState } from './demo-core.mjs';
import { migrateClinicState } from './clinic-core.mjs';

export class ClinicApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
let expectedUser=null;
let authUrl;
let authPromise;
const publicActions=new Set(['public_site','photo','availability','snapshot','slot_list']);
export function setExpectedUser(userId){expectedUser=userId||null;}

async function loadConfig() {
  const response = await fetch('/api/clinic/status', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
  if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) return false;
  if (!response.ok) throw new ClinicApiError(503, 'The clinic connection is unavailable.');
  const config = await response.json();
  if (config.configured === false) return false;
  if (config.provider !== 'neon' || typeof config.authUrl !== 'string') throw new ClinicApiError(503, 'Clinic authentication is unavailable.');
  authUrl = config.authUrl;
  return true;
}

export async function clinicMode() {
  try {
    return await loadConfig();
  } catch {
    // A network failure must never silently switch an active clinic into the sample database.
    return true;
  }
}

async function getAuth() {
  if (!authUrl) await loadConfig();
  if (!authUrl) throw new ClinicApiError(503, 'Clinic authentication is unavailable.');
  authPromise ??= import('./neon-auth-client.mjs').then(({createAuthClient}) => createAuthClient(authUrl))
    .catch(() => {
      authPromise = undefined;
      throw new ClinicApiError(503, 'Clinic authentication is unavailable.');
    });
  return authPromise;
}

async function request(body, headers = {}) {
  let response;
  try {
    response = await fetch('/api/clinic/rpc', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      credentials: 'same-origin', cache: 'no-store', body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000)
    });
  } catch {
    throw new ClinicApiError(503, 'The clinic connection is unavailable. Please try again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new ClinicApiError(response.status, result?.error || 'Clinic request failed.');
  return result;
}

async function authHeaders(expected) {
  const auth = await getAuth();
  const {data, error} = await auth.getSession();
  if (error) throw new ClinicApiError(503,'Clinic authentication is unavailable. Try again.');
  const session = data?.session;
  if (!session || !data.user || (expected && data.user.id !== expected)) {
    throw new ClinicApiError(401,'Sign in required.');
  }
  // Neon injects the signed JWT into the session retrieved by the SDK. Reuse it
  // after an OAuth callback, when the one-time session verifier has been consumed.
  let token = session.token;
  if (typeof token !== 'string' || token.split('.').length !== 3) {
    const {data: tokenData, error: tokenError} = await auth.token();
    if (tokenError || !tokenData?.token) throw new ClinicApiError(401,'Your session has expired.');
    token = tokenData.token;
  }
  return { Authorization: 'Bearer ' + token, 'X-Clinic-Session': session.id };
}

export async function login(email,password) {
  const auth=await getAuth();
  try {
    const {error}=await auth.signIn.email({email,password});
    if(error) throw new ClinicApiError(error.status===429?429:401,'Sign-in failed.');
    return await request({action:'me',data:{}},await authHeaders(null));
  } catch(error) {
    if(error instanceof ClinicApiError) throw error;
    throw new ClinicApiError(401,'Sign-in failed. Check your account details.');
  }
}
export async function register(name,email,password) {
  const auth=await getAuth();
  try {
    const {error}=await auth.signUp.email({name,email,password});
    if(error) throw new ClinicApiError(error.status||400,'Account could not be created.');
    return await getIdentity();
  } catch(error) {
    if(error instanceof ClinicApiError) throw error;
    throw new ClinicApiError(400,'Account could not be created. Check the details or sign in with Google.');
  }
}
export async function getIdentity() {
  return request({action:'me',data:{}},await authHeaders(null));
}
export async function startGoogle(next) {
  const auth=await getAuth();
  const callback = new URL('/',window.location.origin);
  callback.searchParams.set('clinic_google','success');
  if(next==='booking'||next==='appointments') callback.searchParams.set('next',next);
  const failure=new URL('/',window.location.origin);
  failure.searchParams.set('clinic_google','error');
  try {
    const {error}=await auth.signIn.social({provider:'google',callbackURL:callback.toString(),errorCallbackURL:failure.toString()});
    if(error) throw new Error();
  } catch {
    throw new ClinicApiError(502,'Google sign-in could not be started. Please try again.');
  }
}
export async function logout() {
  const auth=await getAuth();
  const {data}=await auth.getSession();
  if(expectedUser && data?.user?.id !== expectedUser) throw new ClinicApiError(401,'The browser session has changed.');
  const {error}=await auth.signOut();
  if(error) throw new ClinicApiError(503,'Sign-out could not be completed. Try again.');
  return {signed_out:true};
}
export async function rpc(action,data={},expected=expectedUser) {
  const headers=publicActions.has(action)&&!expected ? {} : await authHeaders(expected);
  return request({action,data,expected_user:expected},headers);
}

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
