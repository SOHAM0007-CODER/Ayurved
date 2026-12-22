import { randomUUID } from 'node:crypto';
import { indiaDate, uid, softDelete, restoreEntry, SLOTS } from '../frontend/public/demo-core.mjs';
import { validateDetails, normalizePhone, onLeave, addLeave, queueNotification, queueFollowUpReminder, exportRows } from '../frontend/public/clinic-core.mjs';
import { snapshotPrescription } from '../frontend/public/letterpad-core.mjs';
import { APPOINTMENT_DURATIONS, SLOT_MINUTES, clockMinutes, timeAfter, isHalfHour, consecutiveSlots, visitEnd, overlapsVisit } from '../frontend/public/slot-duration.mjs';

export const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const check = (ok,message,status) => { if(!ok)fail(message,status); };
const staff = user => user?.role==='doctor'||user?.role==='admin';
const admin = user => user?.role==='admin';
const needStaff = user => check(staff(user),'Staff access required.',403);
const needAdmin = user => check(admin(user),'Admin access required.',403);
const confirm = data => check(data.confirmation==='delete','Type delete to confirm.');
const text = (value,max=2000,required=false) => {
  check(typeof value==='string' && value.length<=max && (!required||value.trim()),'Invalid text field.');
  return value.trim();
};
const field = (data,key,max=2000,required=false) => text(data[key]??'',max,required);
const validDate = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
const validTime = value => typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const dateTime = (date,time) => new Date(date+'T'+time+':00+05:30');
const bookingFor = (state,slot,exceptVisitId) => state.appointments.find(visit=>visit.id!==exceptVisitId && overlapsVisit(slot,visit));
const findSlot = (state,id) => { const slot=state.slots.find(s=>s.id===id);check(slot,'Slot not found.',404);return slot; };
const available = (state,slot,now,exceptVisitId) => !onLeave(slot.date,state.leaves) && dateTime(slot.date,slot.time)>now && !bookingFor(state,slot,exceptVisitId);
const audit = (state,user,action,detail) => state.audit.unshift({id:uid('LOG'),at:new Date().toISOString(),actor:user.role,account:user.id,action,detail});
const safeVisit = v => ({id:v.id,patientId:v.patientId,date:v.date,time:v.time,end:visitEnd(v),durationMinutes:clockMinutes(visitEnd(v))-clockMinutes(v.time),mode:v.mode,status:v.status,fee:v.fee,payment:v.payment,channel:v.channel,concern:v.concern,slotId:v.slotId});
export function publicAvailability(state,now=new Date()){
  return state.slots.filter(s=>isHalfHour(s)&&available(state,s,now)).map(({id,date,time,end})=>({id,date,time,end,status:'available'}));
}
export function projectClinic(state,user,now=new Date()) {
  const publicKeys=['version','hospital','removed','cards','navigation','visibility','address','sections','photos','reviews','doctor','policy'];
  const result=Object.fromEntries(publicKeys.map(k=>[k,state[k]]));
  result.reviews=state.reviews.map(({id,name,text})=>({id,name,text}));
  result.slots=staff(user)?state.slots.map(s=>({...s,status:bookingFor(state,s)?'booked':onLeave(s.date,state.leaves)?'leave':dateTime(s.date,s.time)<=now?'past':isHalfHour(s)?'available':'needs-edit'})):publicAvailability(state,now);
  Object.assign(result,{patients:[],appointments:[],prescriptions:[],notifications:[],audit:[],trash:[],leaves:[],notes:{}});
  if(staff(user)){
    for(const k of ['patients','appointments','prescriptions','notifications','leaves'])result[k]=state[k];
    if(admin(user))Object.assign(result,{audit:state.audit,trash:state.trash,reviews:state.reviews});
  }else if(user){
    result.appointments=state.appointments.filter(v=>v.accountId===user.id).map(safeVisit);
    const ids=new Set(result.appointments.map(v=>v.patientId));
    result.patients=state.patients.filter(p=>ids.has(p.id)).map(({id,name,phone})=>({id,name,phone}));
  }
  return result;
}
function slotInput(state,data,now,except) {
  const {date,time}=data;
  const end=timeAfter(time,SLOT_MINUTES);
  check(validDate(date)&&validTime(time)&&end,'Choose a valid date and start time.');
  check(data.end===undefined||data.end===end,'Each availability slot must be 30 minutes.');
  check(dateTime(date,time)>now,'Choose a future time.');
  check(dateTime(date,time).getTime()-now.getTime()<=366*86400000,'Choose a date within the next year.');
  check(!state.slots.some(s=>s.id!==except&&s.date===date&&time<s.end&&end>s.time),'These times overlap another slot.',409);
  return {date,time,end};
}
function createBooking(state,user,data,now) {
  const slot=state.slots.find(s=>s.id===data.slotId);
  check(slot,'The selected slot is no longer available. Choose another time.',409);
  check(slot.date===data.date&&slot.time===data.time,'The selected time has changed. Choose another slot.',409);
  const minutes=data.durationMinutes??SLOT_MINUTES;
  check(APPOINTMENT_DURATIONS.includes(minutes),'Choose a duration from 30 to 90 minutes in 15-minute increments.');
  const freeSlots=state.slots.filter(s=>available(state,s,now));
  const reserved=consecutiveSlots(freeSlots,slot.id,minutes);
  check(reserved.length>0,'That duration is no longer available. Choose another time or a shorter duration.',409);
  const fields={};
  for(const [key,max] of Object.entries({name:80,phone:16,age:3,gender:20,email:160,city:80,concern:80,symptoms:1500,duration:120,history:2000,allergies:1000,visitType:20,mode:10,channel:10}))fields[key]=field(data,key,max);
  fields.phone=normalizePhone(fields.phone);
  fields.consent=data.consent===true;
  const error=validateDetails(fields);check(!error,error);
  // Clinical records are linked by the authenticated account, never by a claimed email or phone alone.
  const owner=staff(user)?null:user.id;
  let patient=state.patients.find(p=>p.accountId===owner&&p.phone===fields.phone&&p.name.toLowerCase()===fields.name.toLowerCase());
  if(!patient){patient={id:uid('SWA'),accountId:owner,name:fields.name,phone:fields.phone};state.patients.push(patient);}
  Object.assign(patient,{symptoms:fields.symptoms});
  if(fields.age!=='')patient.age=Number(fields.age);else if(patient.age===undefined)patient.age=null;
  for(const key of ['gender','email','city'])if(fields[key])patient[key]=fields[key];else if(patient[key]===undefined)patient[key]='';
  const visit={id:uid('VIS'),patientId:patient.id,accountId:owner,slotId:slot.id,slotIds:reserved.map(s=>s.id),date:slot.date,time:slot.time,end:timeAfter(slot.time,minutes),reservedUntil:reserved.at(-1).end,durationMinutes:minutes,mode:fields.mode,channel:fields.channel,concern:fields.concern,symptoms:fields.symptoms,duration:fields.duration,history:fields.history,allergies:fields.allergies,visitType:fields.visitType,status:'confirmed',fee:fields.mode==='video'?700:500,payment:fields.mode==='video'?'pending-demo-payment':'pay-at-clinic',medicines:'',notes:'',createdBy:user.role,consentAt:now.toISOString()};
  state.appointments.push(visit);queueNotification(state,visit);if(visit.visitType==='followup')queueFollowUpReminder(state,visit,now);audit(state,user,'appointment-created',visit.id);
  return visit.id;
}
function rescheduleBooking(state,visit,data,now) {
  confirm(data);
  const {date,time}=data;
  const minutes=clockMinutes(visitEnd(visit))-clockMinutes(visit.time);
  check(APPOINTMENT_DURATIONS.includes(minutes),'This older appointment has a custom duration. Cancel and rebook it using a supported duration.');
  const reservedMinutes=Math.ceil(minutes/SLOT_MINUTES)*SLOT_MINUTES;
  check(validDate(date)&&validTime(time)&&timeAfter(time,reservedMinutes),'Choose a valid date and start time.');
  check(dateTime(date,time)>now&&dateTime(date,time).getTime()-now.getTime()<=366*86400000,'Choose a future time within the next year.');
  check(!onLeave(date,state.leaves),'Choose a day when the doctor is available.');
  const reserved=[];
  for(let offset=0;offset<minutes;offset+=SLOT_MINUTES){
    const start=timeAfter(time,offset),end=timeAfter(start,SLOT_MINUTES);
    let slot=state.slots.find(s=>s.date===date&&s.time===start&&s.end===end);
    if(slot)check(available(state,slot,now,visit.id),'The new time overlaps another appointment.',409);
    else{
      check(!state.slots.some(s=>s.date===date&&start<s.end&&end>s.time),'The new time overlaps a different slot. Choose a free half-hour boundary.',409);
      slot={id:randomUUID(),date,time:start,end};
      check(!bookingFor(state,slot,visit.id),'The new time overlaps another appointment.',409);
      state.slots.push(slot);
    }
    reserved.push(slot);
  }
  Object.assign(visit,{slotId:reserved[0].id,slotIds:reserved.map(s=>s.id),date,time,end:timeAfter(time,minutes),reservedUntil:reserved.at(-1).end,durationMinutes:minutes});
}
function removeItem(state,user,data) {
  confirm(data);
  const {kind,id}=data;
  check(['patient','photo','section','content','nav','card','review','leave'].includes(kind),'Unsupported removal.');
  if(!['patient','photo','leave'].includes(kind))needAdmin(user);
  if(kind==='leave'){
    const item=state.leaves.find(l=>l.id===id);check(item,'Leave not found.',404);
    state.trash.unshift({id:uid('DEL'),kind,target:id,payload:{item},actor:user.role,at:new Date().toISOString()});
    state.leaves=state.leaves.filter(l=>l.id!==id);
  }else softDelete(state,kind,id,user.role);
  audit(state,user,'item-removed',kind);
}
function restore(state,user,id,now) {
  const entry=state.trash.find(e=>e.id===id);check(entry,'Archived item not found.',404);
  const visits=entry.kind==='appointment'?[entry.payload]:entry.kind==='patient'?entry.payload.appointments:[];
  for(const visit of visits){
    if(visit.status!=='confirmed')continue;
    const minutes=clockMinutes(visitEnd(visit))-clockMinutes(visit.time);
    const candidates=state.slots.filter(s=>available(state,s,now));
    const slot=candidates.find(s=>s.id===visit.slotId&&s.date===visit.date&&s.time===visit.time);
    check(slot&&consecutiveSlots(candidates,slot.id,minutes).length>0,'An archived appointment conflicts with current availability.',409);
  }
  restoreEntry(state,id);
  audit(state,user,'item-restored',entry.kind);
}
export function applyAction(state,user,action,data,now=new Date()) {
  check(user,'Sign in to continue.',401);
  if(action==='book')return createBooking(state,user,data,now);
  if(action==='cancel'){
    confirm(data);
    const visit=state.appointments.find(v=>v.id===data.id);
    check(visit&&(staff(user)||visit.accountId===user.id),'Appointment not found.',404);
    check(visit.status==='confirmed','Appointment is already cancelled.',409);
    softDelete(state,'appointment',visit.id,user.role);queueNotification(state,visit,'appointment-cancelled');audit(state,user,'appointment-cancelled',visit.id);
    return visit.id;
  }
  needStaff(user);
  switch(action){
    case 'slot-add': {
      const slot={id:randomUUID(),...slotInput(state,data,now)};
      state.slots.push(slot);audit(state,user,'slot-added',slot.id);return slot.id;
    }
    case 'slot-edit': {
      const slot=findSlot(state,data.id),visit=bookingFor(state,slot);
      if(visit){
        rescheduleBooking(state,visit,data,now);
        queueNotification(state,visit,'appointment-rescheduled');audit(state,user,'appointment-rescheduled',visit.id);
      }else{
        Object.assign(slot,slotInput(state,data,now,slot.id));audit(state,user,'slot-edited',slot.id);
      }
      return slot.id;
    }
    case 'slot-remove': {
      confirm(data);const slot=findSlot(state,data.id);
      check(!bookingFor(state,slot),'Reschedule or cancel the booked appointment before deleting its slot.',409);
      state.slots=state.slots.filter(s=>s.id!==slot.id);audit(state,user,'slot-removed',slot.id);return;
    }
    case 'slot-week': {
      check(validDate(data.date),'Choose a valid week date.');
      const start=new Date(data.date+'T12:00:00Z');let count=0;
      for(let i=0;i<7;i++){
        const date=new Date(start.getTime()+i*86400000).toISOString().slice(0,10);
        for(const time of SLOTS){
          const end=timeAfter(time,SLOT_MINUTES);
          if(dateTime(date,time)<=now||dateTime(date,time).getTime()-now.getTime()>366*86400000||state.slots.some(s=>s.date===date&&time<s.end&&end>s.time))continue;
          state.slots.push({id:randomUUID(),date,time,end});count++;
        }
      }
      audit(state,user,'slots-added',String(count));return count;
    }
    case 'leave-add': {
      confirm(data);
      const reason=field(data,'reason',300);
      let affected;
      try{({affected}=addLeave(state,{start:data.start,end:data.end,reason},user.role,now));}catch(error){fail(error.message);}
      for(const v of affected)queueNotification(state,v,'doctor-leave');audit(state,user,'leave-added',data.start+' to '+data.end);return;
    }
    case 'remove': return removeItem(state,user,data);
    case 'restore': needAdmin(user);return restore(state,user,data.id,now);
    case 'purge': needAdmin(user);confirm(data);state.trash=state.trash.filter(e=>e.id!==data.id);audit(state,user,'item-purged','Archived copy removed');return;
    case 'visit-save': {
      const v=state.appointments.find(v=>v.id===data.id);check(v,'Visit not found.',404);
      v.medicines=field(data,'medicines',4000);v.notes=field(data,'notes',4000);audit(state,user,'visit-updated',v.id);return;
    }
    case 'prescription-save': {
      const patient=state.patients.find(p=>p.id===data.patientId);check(patient,'Choose a patient.');
      const note={text:field(data,'text',8000),strokes:data.strokes};
      check(Array.isArray(note.strokes)&&note.strokes.length<=2000,'Invalid handwriting.');
      let points=0;
      for(const stroke of note.strokes){
        check(['pen','ruler','eraser'].includes(stroke.tool)&&/^#[0-9a-f]{6}$/i.test(stroke.colour)&&Number.isFinite(stroke.width)&&stroke.width>0&&stroke.width<=32&&Array.isArray(stroke.points),'Invalid drawing stroke.');
        points+=stroke.points.length;check(points<=30000&&stroke.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<10000&&Math.abs(p.y)<10000),'Drawing is too large or invalid.');
      }
      const linked=state.appointments.find(v=>v.id===data.visitId&&v.patientId===patient.id);
      const rx=snapshotPrescription(note,patient,{hospital:state.hospital,address:state.address,doctor:state.doctor,visitId:linked?.id||null},now);
      state.prescriptions.unshift(rx);audit(state,user,'prescription-saved',rx.id);return rx.id;
    }
    case 'visibility': {
      const key=field(data,'key',100,true);
      if(!admin(user))check(['approach','photos'].includes(key),'Admin access required.',403);
      check(typeof data.visible==='boolean','Invalid visibility value.');state.visibility[key]=data.visible;return;
    }
    case 'photo-add': {
      const title=field(data,'title',100,true),src=field(data,'src',2200000,true);
      check(/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(src),'Invalid image.');
      const id=uid('PHOTO');state.photos.unshift({id,title,src,local:false});
      if(data.target==='doctor')state.doctor.photo=id;
      return id;
    }
    case 'profile': needAdmin(user);state.doctor.name=field(data,'doctorName',100,true);state.doctor.credentials=field(data,'credentials',300,true);state.doctor.achievements=field(data,'achievements',2000).split('\n').map(s=>s.trim()).filter(Boolean).slice(0,12);if(Array.isArray(data.awardPhotos))state.doctor.awardPhotos=data.awardPhotos.filter(id=>state.photos.some(p=>p.id===id)).slice(0,12);return;
    case 'settings': needAdmin(user);state.hospital=field(data,'hospital',100,true);state.address={title:field(data,'title',120,true),text:field(data,'address',400,true),hours:field(data,'hours',150,true),reviewsUrl:field(data,'reviewsUrl',300)};check(!state.address.reviewsUrl||/^https:\/\//i.test(state.address.reviewsUrl),'Use an HTTPS reviews link.');return;
    case 'card-add': needAdmin(user);state.cards.push({id:uid('card'),title:field(data,'title',100,true),text:field(data,'text',2000,true),category:field(data,'category',60)});return;
    case 'card-edit': {needAdmin(user);const card=state.cards.find(c=>c.id===data.id);check(card,'Card not found.',404);card.title=field(data,'title',100,true);card.text=field(data,'text',2000,true);return;}
    case 'nav-add': needAdmin(user);check(state.sections.some(s=>s.id===data.target)||state.cards.some(c=>c.id===data.target)||data.target==='booking','Invalid destination.');state.navigation.push({id:uid('nav'),label:field(data,'label',40,true),target:data.target,custom:true});return;
    case 'review-add': needAdmin(user);state.reviews.push({id:uid('review'),name:field(data,'name',70,true)+' · Sample',text:field(data,'text',1000,true)});return;
    case 'review-reply': {needAdmin(user);const review=state.reviews.find(r=>r.id===data.id);check(review,'Review not found.',404);review.replyDraft=field(data,'reply',2000,true);review.replySavedAt=now.toISOString();return;}
    case 'export': {
      needAdmin(user);check(data.consent===true,'Export opt-in is required.');const purpose=field(data,'purpose',200,true);
      const rows=exportRows(state,data.dataset,data.clinical===true);audit(state,user,'data-export',`${data.dataset} · ${rows.length} rows · Opt-in=1 · Purpose: ${purpose}`);return rows;
    }
    default: fail('Unknown action.',404);
  }
}
