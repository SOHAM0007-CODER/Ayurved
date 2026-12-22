import {indiaDate,uid,slotAvailable} from './demo-core.mjs';

export const CONCERNS = ['General consultation','Digestive concerns','Joint / back discomfort','Skin / hair concerns','Sleep / stress concerns','Metabolic health','Women’s health','Follow-up','Other'];
export const CHANNELS = ['sms','whatsapp','email'];
export const normalizePhone = value => String(value??'').replace(/\D/g,'').replace(/^(?:91|0)(?=\d{10}$)/,'');
export const validPhone = value => /^[6-9]\d{9}$/.test(value);
export const validName = value => /^[\p{L}\p{M}][\p{L}\p{M} .’'\-]{1,79}$/u.test(value.trim());
export const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
export function patientsMatching(patients,query){
  const text=query.trim().toLocaleLowerCase(),digits=query.replace(/\D/g,'');
  return patients.filter(p=>p.name.toLocaleLowerCase().includes(text)||(digits.length>0&&!/[\p{L}]/u.test(query)&&normalizePhone(p.phone).includes(digits.startsWith('91')&&digits.length>10?digits.slice(2):digits)));
}
export function onLeave(date,leaves){return leaves.some(l=>l.start<=date&&date<=l.end);}
export function clinicSlotAvailable(date,time,state,now=new Date()){
  return !onLeave(date,state.leaves||[])&&slotAvailable(date,time,state.appointments,now);
}
export function validateDetails(d){
  if(!validPhone(d.phone))return 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
  if(!validName(d.name))return 'Enter a patient name using letters, spaces, apostrophes or hyphens (2–80 characters).';
  if(!/^\d{1,3}$/.test(String(d.age))||Number(d.age)>120)return 'Enter age between 0 and 120 years.';
  if(!['female','male','other','undisclosed'].includes(d.gender))return 'Choose a gender option, including Prefer not to say.';
  if(!['first','followup'].includes(d.visitType))return 'Choose first visit or follow-up.';
  if(!CONCERNS.includes(d.concern))return 'Choose a consultation concern.';
  if(d.symptoms.trim().length<3||d.symptoms.length>1500)return 'Describe the concern in 3–1500 characters.';
  if(d.email&&!validEmail(d.email))return 'Enter a valid email address.';
  if(!CHANNELS.includes(d.channel))return 'Choose SMS, WhatsApp or email.';
  if((d.channel==='email'||d.mode==='video')&&!validEmail(d.email))return 'Email is required for email verification and video consultations.';
  if(!['clinic','video'].includes(d.mode))return 'Choose in-clinic or video consultation.';
  if(!d.consent)return 'Please agree to the booking and notification terms.';
  return '';
}
export function addLeave(state,{start,end,reason},actor,now=new Date()){
  if(!['doctor','admin'].includes(actor))throw new Error('Staff access required.');
  const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  if(!isDate(start)||!isDate(end)||start<indiaDate(now)||end<start)throw new Error('Choose a valid leave range starting today or later.');
  if(state.leaves.some(l=>start<=l.end&&end>=l.start))throw new Error('This leave overlaps an existing leave.');
  const affected=state.appointments.filter(v=>v.status==='confirmed'&&start<=v.date&&v.date<=end);
  const leave={id:uid('LEAVE'),start,end,reason:reason.trim().slice(0,300),actor,at:now.toISOString()};state.leaves.push(leave);
  return {leave,affected};
}
export function createAppointment(state,d,actor,now=new Date()){
  const error=validateDetails(d);if(error)throw new Error(error);
  if(!clinicSlotAvailable(d.date,d.time,state,now))throw new Error('This slot is no longer available. Please choose another time.');
  let patient=state.patients.find(p=>normalizePhone(p.phone)===d.phone&&p.name.toLocaleLowerCase()===d.name.toLocaleLowerCase());
  if(!patient){patient={id:uid('SWA'),name:d.name,phone:d.phone,symptoms:d.symptoms};state.patients.push(patient);}
  Object.assign(patient,{email:d.email,age:Number(d.age),gender:d.gender,city:d.city});
  const visit={id:uid('VIS'),patientId:patient.id,date:d.date,time:d.time,symptoms:d.symptoms,concern:d.concern,duration:d.duration,history:d.history,allergies:d.allergies,visitType:d.visitType,mode:d.mode,channel:d.channel,consentAt:now.toISOString(),medicines:'To be recorded by the doctor.',notes:'',status:'confirmed',fee:d.mode==='video'?700:500,payment:d.mode==='video'?'pending-demo-payment':'pay-at-clinic',createdBy:actor};
  state.appointments.push(visit);return visit;
}
export function queueNotification(state,visit,kind='appointment-confirmation',now=new Date()){
  const p=state.patients.find(p=>p.id===visit.patientId);if(!p)return;
  const row={id:uid('MSG'),visitId:visit.id,patientName:p.name,channel:visit.channel||'sms',destination:visit.channel==='email'?p.email:p.phone,kind,status:'demo-preview',at:now.toISOString(),text:`${state.hospital}: ${kind==='appointment-cancelled'?'Your appointment is cancelled.':kind==='appointment-rescheduled'?'Your appointment has been rescheduled.':kind==='doctor-leave'?'Doctor is unavailable; please contact the clinic to reschedule.':'Your appointment is registered.'} ${visit.date} at ${visit.time} IST. ${visit.mode==='video'?'Video consultation.':''}`};
  state.notifications.unshift(row);return row;
}
export function csvExport(rows){
  const keys=[...new Set(rows.flatMap(row=>Object.keys(row)))];
  const cell=value=>'"'+String(value??'').replace(/^[=+@\-\t\r]/,"'\u0024&").replaceAll('"','""')+'"';
  return '\ufeff'+[keys.map(cell).join(','),...rows.map(row=>keys.map(k=>cell(row[k])).join(','))].join('\r\n');
}
export function exportRows(state,dataset,clinical=false){
  if(dataset==='patients')return state.patients.map(p=>({name:p.name,phone:p.phone,email:p.email||'',age:p.age??'',gender:p.gender||'',...(clinical?{symptoms:p.symptoms}: {})}));
  if(dataset==='appointments')return state.appointments.map(v=>({patient:state.patients.find(p=>p.id===v.patientId)?.name,phone:state.patients.find(p=>p.id===v.patientId)?.phone,date:v.date,time:v.time,status:v.status,mode:v.mode||'clinic',fee:v.fee,payment:v.payment||'pay-at-clinic',...(clinical?{symptoms:v.symptoms,medicines:v.medicines,notes:v.notes}: {})}));
  if(dataset==='logs')return state.audit.map(({at,actor,action,detail})=>({at,actor,action,detail}));
  throw new Error('Choose a supported export dataset.');
}
export function migrateClinicState(state){
  for(const key of ['leaves','notifications','audit'])if(!Array.isArray(state[key]))state[key]=[];
  state.policy||={confirmationFlag:1,keyword:'delete'};
  state.doctor||={name:'Your Ayurvedic doctor',credentials:'Qualifications & registration to be added',achievements:[],photo:'doctor-man'};
  for(const [id,title] of [['doctor-front','Doctor profile & achievements'],['wellness-gallery','Wellness slideshow'],['conditions','Ayurveda & your health']])if(!state.sections.some(s=>s.id===id))state.sections.push({id,title});
  const home=state.sections.find(s=>s.id==='home');if(home)home.title='Doctor hero';
  state.visibility['search-hub']=false;
  return state;
}
