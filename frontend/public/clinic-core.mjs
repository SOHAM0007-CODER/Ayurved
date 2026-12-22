import {indiaDate,uid,slotAvailable,addDays,retainUntil,STAFF_HORIZON_DAYS} from './demo-core.mjs';

export const CONCERNS = ['General consultation','Digestive concerns','Joint / back discomfort','Skin / hair concerns','Sleep / stress concerns','Metabolic health','Women’s health','Follow-up','Other'];
export const FOLLOWUP_DAYS = [7,15,30,60];
export const FOLLOWUP_REMINDER_LEAD_DAYS = 2;
export const CHANNELS = ['sms','whatsapp','email'];
export const normalizePhone = value => String(value??'').replace(/\D/g,'').replace(/^(?:91|0)(?=\d{10}$)/,'');
export const validPhone = value => /^[6-9]\d{9}$/.test(value);
export const validName = value => /^[\p{L}\p{M}][\p{L}\p{M} .’'\-]{1,79}$/u.test(value.trim());
export const validEmail = value => /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)*\.[^\s@.]{2,}$/.test(value);
export const validCity = value => /^[\p{L}\p{M}][\p{L}\p{M} .’'\-]{1,79}$/u.test(value.trim());
export const validDuration = value => /^[\p{L}\p{N}][\p{L}\p{N} ,.\-\/]{0,119}$/u.test(value.trim());
const phoneDigits=digits=>digits.startsWith('91')&&digits.length>10?digits.slice(2):digits;
export function patientsMatching(patients,query){
  const raw=String(query??'').trim();if(!raw)return patients.slice();
  const letters=raw.replace(/[\d+()\-\s]+/g,' ').trim().toLocaleLowerCase(),digits=raw.replace(/\D/g,'');
  const hasLetters=/\p{L}/u.test(raw);
  // LIKE '%q%': name text and phone digits are matched independently and both must hold when both are typed.
  return patients.filter(p=>{
    const nameOk=!hasLetters||p.name.toLocaleLowerCase().includes(hasLetters&&/\d/.test(raw)?letters:raw.toLocaleLowerCase());
    const phoneOk=digits.length===0||normalizePhone(p.phone).includes(phoneDigits(digits));
    return nameOk&&phoneOk;
  });
}
export function onLeave(date,leaves){return leaves.some(l=>l.start<=date&&date<=l.end);}
export function clinicSlotAvailable(date,time,state,now=new Date(),actor='patient'){
  const staff=actor==='doctor'||actor==='admin';
  return !onLeave(date,state.leaves||[])&&slotAvailable(date,time,state.appointments,now,staff?{horizonDays:STAFF_HORIZON_DAYS}:{});
}
export function validateDetails(d){
  if(!validPhone(d.phone))return 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
  if(!validName(d.name))return 'Enter a patient name using letters, spaces, apostrophes or hyphens (2–80 characters).';
  const age=String(d.age??'').trim();
  if(age!==''&&(!/^\d{1,3}$/.test(age)||Number(age)>120))return 'Age is optional; if entered, use a number between 0 and 120.';
  if(d.gender&&!['female','male','other','undisclosed'].includes(d.gender))return 'Choose a valid gender option, or leave it blank.';
  if(!CONCERNS.includes(d.concern))return 'Choose a consultation concern.';
  if(!['first','followup'].includes(d.visitType))return 'Choose first visit or follow-up.';
  if(String(d.symptoms??'').trim().length<3||d.symptoms.length>1500)return 'Describe your problem in 3–1500 characters.';
  if(d.email&&!validEmail(d.email))return 'Enter a valid email address, e.g. name@example.com.';
  if(d.city&&!validCity(d.city))return 'City can contain letters, spaces, dots, apostrophes or hyphens (2–80 characters).';
  if(d.duration&&!validDuration(d.duration))return 'Duration can contain letters, numbers and simple punctuation, e.g. 2 weeks.';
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
  if(!clinicSlotAvailable(d.date,d.time,state,now,actor))throw new Error('This slot is no longer available. Please choose another time.');
  let patient=state.patients.find(p=>normalizePhone(p.phone)===d.phone&&p.name.toLocaleLowerCase()===d.name.toLocaleLowerCase());
  if(!patient){patient={id:uid('SWA'),name:d.name,phone:d.phone,symptoms:d.symptoms};state.patients.push(patient);}
  // Optional fields only overwrite stored values when actually filled in, so a returning patient
  // who skips them keeps their existing record. Age is tested as a string because 0 is valid.
  const filled=value=>String(value??'').trim()!=='';
  const age=String(d.age??'').trim();
  if(filled(d.email))patient.email=d.email.trim();
  if(filled(d.city))patient.city=d.city.trim();
  if(age!=='')patient.age=Number(age);else if(patient.age===undefined)patient.age=null;
  if(d.gender)patient.gender=d.gender;else if(patient.gender===undefined)patient.gender='';
  const visit={id:uid('VIS'),patientId:patient.id,date:d.date,time:d.time,symptoms:d.symptoms,duration:d.duration,history:d.history,allergies:d.allergies,visitType:d.visitType,mode:d.mode,concern:d.concern,channel:d.channel,consentAt:now.toISOString(),medicines:'To be recorded by the doctor.',notes:'',status:'confirmed',fee:d.mode==='video'?700:500,payment:d.mode==='video'?'pending-demo-payment':'pay-at-clinic',createdBy:actor};
  state.appointments.push(visit);
  if(visit.visitType==='followup')queueFollowUpReminder(state,visit,now);
  return visit;
}
export function followUpDate(from,days){
  if(!FOLLOWUP_DAYS.includes(days))throw new Error('Choose 7, 15, 30 or 60 days.');
  return addDays(from,days);
}
export function queueFollowUpReminder(state,visit,now=new Date()){
  const p=state.patients.find(p=>p.id===visit.patientId);if(!p)return null;
  // The reminder is due two days before the visit. If that date is today or already past (visit is
  // today, tomorrow or in two days), it would fire at the same moment as the booking confirmation,
  // which already carries the date and time, so no separate reminder is scheduled.
  const dueAt=addDays(visit.date,-FOLLOWUP_REMINDER_LEAD_DAYS);
  if(dueAt<=indiaDate(now))return null;
  const row={id:uid('MSG'),visitId:visit.id,patientName:p.name,channel:visit.channel||'sms',destination:visit.channel==='email'?p.email:p.phone,kind:'followup-reminder',status:'scheduled-demo-preview',at:now.toISOString(),dueAt,text:`${state.hospital}: Reminder — your follow-up appointment is on ${visit.date} at ${visit.time} IST. Please contact the clinic if you need to reschedule.`};
  state.notifications.unshift(row);return row;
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
  if(dataset==='deletion-log')return (state.trash||[]).map(e=>({deleted_at:e.at,kind:e.kind,deleted_by:e.actor,retain_until:e.retainUntil||'',record:e.kind==='patient'?e.payload?.patient?.name||'':e.kind==='appointment'?`${e.payload?.date||''} ${e.payload?.time||''}`.trim():String(e.target??''),...(clinical?{payload:JSON.stringify(e.payload??null)}:{})}));
  throw new Error('Choose a supported export dataset.');
}
export function migrateClinicState(state){
  for(const key of ['leaves','notifications','audit'])if(!Array.isArray(state[key]))state[key]=[];
  state.policy||={confirmationFlag:1,keyword:'delete'};
  state.doctor||={name:'Your Ayurvedic doctor',credentials:'Qualifications & registration to be added',achievements:[],photo:'doctor-man'};
  if(!Array.isArray(state.doctor.awardPhotos))state.doctor.awardPhotos=[];
  for(const [id,title] of [['doctor-front','Doctor profile & achievements'],['wellness-gallery','Wellness slideshow'],['conditions','Ayurveda & your health'],['faq-bot','Quick help assistant']])if(!state.sections.some(s=>s.id===id))state.sections.push({id,title});
  const home=state.sections.find(s=>s.id==='home');if(home)home.title='Doctor hero';
  state.visibility['search-hub']=false;
  state.address||={};state.address.reviewsUrl??='';
  // About Us and Contact belong at the very end of the navigation.
  if(Array.isArray(state.navigation)){for(const id of ['about','contact']){const i=state.navigation.findIndex(n=>n.id===id);if(i>=0)state.navigation.push(...state.navigation.splice(i,1));}}
  if(Array.isArray(state.navigation)&&!state.appointmentsNavigationMigrated){
    const deleted=state.trash?.some(e=>e.kind==='nav'&&e.target==='my-appointments');
    if(!deleted&&!state.navigation.some(n=>n.id==='my-appointments')){
      const at=state.navigation.findIndex(n=>n.id==='about');
      state.navigation.splice(at<0?state.navigation.length:at,0,{id:'my-appointments',label:'My appointments',target:'my-appointments'});
    }
    state.appointmentsNavigationMigrated=true;
  }
  for(const e of state.trash||[])if(!e.retainUntil)e.retainUntil=retainUntil(e.kind,new Date(e.at||Date.now()));
  return state;
}
