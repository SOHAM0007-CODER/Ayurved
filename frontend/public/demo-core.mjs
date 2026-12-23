export const STORAGE_KEY = 'swasthyam-demo-v2';
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function indiaDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = type => parts.find(p => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function currentWeek(now = new Date()) {
  const today = indiaDate(now), date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return Array.from({length:7}, (_, i) => {
    const d = new Date(date); d.setUTCDate(d.getUTCDate() + i);
    const key = d.toISOString().slice(0,10);
    return {key,day:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i],number:d.getUTCDate(),past:key<today};
  });
}
export const SLOTS = ['09:00','09:30','10:00','10:30','11:00','11:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00'];
export const timeLabel = time => new Date(`2000-01-01T${time}:00Z`).toLocaleTimeString('en-IN',{timeZone:'UTC',hour:'numeric',minute:'2-digit'});
export const dateLabel = key => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-IN',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
export function addDays(key, days) { const d=new Date(`${key}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10); }
export function slotAvailable(date, time, appointments, now = new Date(), {horizonDays=0}={}) {
  const today = indiaDate(now);
  const inRange = horizonDays>0 ? date>=today && date<=addDays(today,horizonDays) : currentWeek(now).some(d=>d.key===date && !d.past);
  return inRange && SLOTS.includes(time) && new Date(`${date}T${time}:00+05:30`) > now && !appointments.some(a=>a.date===date && a.time===time && a.status!=='cancelled');
}
export function can(role, action) {
  if(role==='admin') return true;
  if(role==='patient') return action==='cancel';
  return role==='doctor' && ['patients','photos','visibility','notes','prescriptions','cancel'].includes(action);
}
export const STAFF_HORIZON_DAYS = 120;
export const RETENTION_YEARS = {appointment:4, patient:7, default:7};
export function retainUntil(kind, from = new Date()) {
  const years = RETENTION_YEARS[kind] ?? RETENTION_YEARS.default, d = new Date(from);
  d.setUTCFullYear(d.getUTCFullYear()+years);return d.toISOString().slice(0,10);
}
export function seedState(now = new Date()) {
  const week=currentWeek(now), today=indiaDate(now);
  return {
    version:2, hospital:'Swasthyam', removed:[], notes:{}, prescriptions:[], trash:[], cards:[],
    navigation:[['home','Home','home'],['treatments','Treatments','treatments'],['faqs','FAQs','faqs'],['reviews','Reviews','reviews'],['photos','Photos','photos'],['story','Our story','approach'],['doctor','Our doctor','doctors'],['journal','Journal','journal'],['my-appointments','My appointments','my-appointments'],['about','About Us','approach'],['contact','Contact','contact']].map(([id,label,target])=>({id,label,target})),
    visibility:{approach:true,photos:true},
    address:{title:'Swasthyam Ayurvedic Hospital',text:'Lane 5, Koregaon Park, Pune, Maharashtra 411001',hours:'Monday–Sunday · 9:00 am–5:30 pm (sample)'},
    sections:['home','care-values','treatments','approach','doctors','journey','journal','faqs','contact','photos','reviews','address','site-footer'].map(id=>({id,title:({home:'Welcome banner','care-values':'Care values',treatments:'Treatments',approach:'About Us',doctors:'Our doctor',journey:'Your first visit',journal:'Journal',faqs:'FAQs',contact:'Appointment invitation',photos:'Photos',reviews:'Google reviews preview',address:'Address & map','site-footer':'Footer information'})[id]})),
    photos:[['herbal-oil','Botanical care'],['therapy','A moment of care'],['yoga','Mindful living'],['nature','Close to nature'],['hero-spa','Our wellness space'],['doctor-man','Your doctor'],['tea','Everyday rituals']].map(([id,title])=>({id,title,src:`assets/${id}.jpg`})),
    reviews:[{id:'r1',name:'Aditi S. · Sample',text:'A calm space and a thoughtful conversation. I appreciated having time to ask my questions.'},{id:'r2',name:'Rahul M. · Sample',text:'The appointment experience felt easy to follow, from choosing a time to understanding the next steps.'},{id:'r3',name:'Neha K. · Sample',text:'A warm welcome and a personal approach. A lovely example of the care experience.'}],
    patients:[{id:'SWA-1001',name:'Aarav Deshmukh',phone:'9000000001',symptoms:'Recurring knee discomfort · Sample record'},{id:'SWA-1002',name:'Meera Joshi',phone:'9000000002',symptoms:'Sleep routine concerns · Sample record'},{id:'SWA-1003',name:'Rohan Shah',phone:'9000000003',symptoms:'Digestive discomfort · Sample record'}],
    appointments:[{id:'VIS-1001',patientId:'SWA-1001',date:today,time:'11:00',symptoms:'Knee discomfort after long walks · Sample',medicines:'Sample preparation A — demonstration text only, not a prescription.',notes:'Review of daily routine. Follow-up discussion planned.',status:'confirmed',fee:500},{id:'VIS-0991',patientId:'SWA-1001',date:offsetDate(today,-14),time:'10:00',symptoms:'Initial consultation · Sample',medicines:'Sample preparation B — demonstration text only, not clinical advice.',notes:'Initial visit recorded.',status:'completed',fee:500},{id:'VIS-1002',patientId:'SWA-1002',date:week[5].key,time:'14:00',symptoms:'Sleep routine concerns · Sample',medicines:'To be recorded by the doctor.',notes:'',status:'confirmed',fee:500},{id:'VIS-1003',patientId:'SWA-1003',date:today,time:'15:30',symptoms:'Digestive discomfort · Sample',medicines:'To be recorded by the doctor.',notes:'',status:'confirmed',fee:500}]
  };
}
function offsetDate(key, offset) { const d=new Date(`${key}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10); }
export const uid = prefix => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
export function softDelete(state,kind,id,role) {
  const action = ({patient:'patients',photo:'photos',appointment:'cancel',note:'notes'})[kind] || 'content';
  if(!can(role,action)) throw new Error('This role cannot remove that item.');
  let payload;
  if(kind==='patient') {
    const p=state.patients.find(p=>p.id===id); if(!p) return;
    payload={patient:p,appointments:state.appointments.filter(a=>a.patientId===id),note:state.notes[id],prescriptions:(state.prescriptions||[]).filter(rx=>rx.patientId===id)};
    state.patients=state.patients.filter(p=>p.id!==id); state.appointments=state.appointments.filter(a=>a.patientId!==id);state.prescriptions=(state.prescriptions||[]).filter(rx=>rx.patientId!==id);delete state.notes[id];
  } else if(kind==='appointment') {
    const a=state.appointments.find(a=>a.id===id);if(!a || a.status==='cancelled') return;
    payload={...a};a.status='cancelled';
  } else if(kind==='note') { payload=state.notes[id];if(!payload)return;delete state.notes[id];
  } else if(['nav','card','review'].includes(kind)) {
    const key=({nav:'navigation',card:'cards',review:'reviews'})[kind];const index=state[key].findIndex(x=>x.id===id);if(index<0)return;
    payload={item:state[key][index],index};state[key].splice(index,1);
  } else {
    const key=`${kind}:${id}`;if(state.removed.includes(key))return;payload={key};state.removed.push(key);
  }
  const now=new Date(),entry={id:uid('DEL'),kind,target:id,payload,actor:role,at:now.toISOString(),retainUntil:retainUntil(kind,now)};state.trash.unshift(entry);return entry;
}
export function restoreEntry(state,id) {
  const entry=state.trash.find(x=>x.id===id);if(!entry)return;
  const {kind,target,payload}=entry;
  if(kind==='patient') {if(!state.patients.some(p=>p.id===target))state.patients.push(payload.patient);payload.appointments.forEach(a=>{if(!state.appointments.some(x=>x.id===a.id))state.appointments.push(a);});if(payload.note)state.notes[target]=payload.note;state.prescriptions||=[];(payload.prescriptions||[]).forEach(rx=>{if(!state.prescriptions.some(x=>x.id===rx.id))state.prescriptions.push(rx);});}
  else if(kind==='appointment') {const i=state.appointments.findIndex(a=>a.id===target);if(i>=0)state.appointments[i]=payload;else if(state.patients.some(p=>p.id===payload.patientId))state.appointments.push(payload);else throw new Error('Restore the patient first.');}
  else if(kind==='note')state.notes[target]=payload;
  else if(kind==='leave'){state.leaves||=[];if(state.leaves.some(l=>l.id!==target&&payload.item.start<=l.end&&payload.item.end>=l.start))throw new Error('Remove the overlapping leave first.');if(!state.leaves.some(l=>l.id===target))state.leaves.push(payload.item);}
  else if(['nav','card','review'].includes(kind)){const key=({nav:'navigation',card:'cards',review:'reviews'})[kind];if(!state[key].some(x=>x.id===target))state[key].splice(payload.index,0,payload.item);}
  else state.removed=state.removed.filter(x=>x!==payload.key);
  state.trash=state.trash.filter(x=>x.id!==id);
}
