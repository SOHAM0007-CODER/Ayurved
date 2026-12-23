import * as clinic from './clinic-client.mjs';
import { indiaDate, seedState, uid } from './demo-core.mjs';
import { migrateClinicState } from './clinic-core.mjs';
import { weekFor } from './schedule.mjs';
import { timeAfter } from './slot-duration.mjs';

let lastSnapshot;
const photos = new Map();
let configured;

async function ensureConnected() {
  configured ??= clinic.clinicMode();
  if (!await configured) throw new clinic.ClinicApiError(404, 'The clinic backend is not configured.');
}

async function identity() {
  try {
    const user = await clinic.getIdentity();
    return {id:user.user_id,role:user.role};
  } catch(error) {
    if(error.status === 401) return null;
    throw error;
  }
}

function visit(row) {
  const value=clinic.appointment(row);
  const minutes=row.duration_minutes||30;
  return {...value, durationMinutes:minutes, end:timeAfter(value.time,minutes),
    reservedUntil:timeAfter(value.time,Math.ceil(minutes/30)*30)};
}

function weekRange(date=indiaDate()) {
  const week=weekFor(date);
  return {start:week[0].key,end:week.at(-1).key};
}

async function publicPhoto(photo) {
  if(!photos.has(photo.id)) {
    const {data}=await clinic.rpc('photo',{id:photo.id},null);
    if(typeof data!=='string'||!/^[A-Za-z0-9+/=\r\n]+$/.test(data)) throw new Error('Invalid clinic image.');
    photos.set(photo.id,'data:image/webp;base64,'+data.replace(/\s/g,''));
  }
  return {...photo,remote:true,src:photos.get(photo.id)};
}

async function readState(scheduleDate,expected) {
  const signedIn=await identity();
  if(expected && signedIn?.id!==expected) throw new clinic.ClinicApiError(401,'The browser session has changed.');
  const raw=await clinic.rpc('snapshot',{},signedIn?.id||null);
  if(signedIn && raw.user?.id!==signedIn.id) throw new clinic.ClinicApiError(401,'Your clinic session has expired.');
  const data=raw.site, state=migrateClinicState(seedState());
  const publicPhotos=await Promise.all((data.photos||[]).map(publicPhoto));
  state.hospital=data.hospital||state.hospital;
  state.doctor={...state.doctor,name:data.doctor_name||state.doctor.name,credentials:data.credentials||state.doctor.credentials,
    achievements:data.achievements||[],awardPhotos:data.award_photos||[],photo:publicPhotos.find(p=>p.target==='doctor')?.id||state.doctor.photo};
  state.address={...state.address,title:data.address_title||state.address.title,text:data.address||state.address.text,
    hours:data.hours||state.address.hours,reviewsUrl:data.reviews_url||''};
  state.photos=[...publicPhotos,...state.photos];
  state.cards=data.cards||[];
  state.navigation=data.navigation||state.navigation;
  state.visibility={...state.visibility,...data.visibility};
  state.removed=Object.entries(state.visibility).filter(([key,value])=>key.startsWith('removed:')&&value===true).map(([key])=>key.slice(8));
  state.patients=raw.patients||[];
  state.appointments=(raw.appointments||[]).map(visit);
  state.leaves=(raw.leaves||[]).map(clinic.leave);
  state.prescriptions=(raw.prescriptions||[]).map(row=>({...clinic.prescription(row),address:{text:state.address.text},doctor:{name:row.doctor_name,credentials:state.doctor.credentials}}));
  state.notifications=(raw.notifications||[]).filter(n=>n.status==='preview').map(clinic.notification);
  state.audit=(raw.audit||[]).map(clinic.audit);
  state.trash=(raw.trash||[]).filter(e=>!e.restored_at).map(clinic.archive);
  state.reviews=(data.reviews||[]).map(review=>{
    const draft=(raw.drafts||[]).find(d=>d.review_id===review.id);
    return {...review,replyDraft:draft?.reply||'',replySavedAt:draft?.updated_at};
  });
  state.slots=raw.user&&raw.user.role!=='patient'
    ? await clinic.rpc('slot_list',{...weekRange(scheduleDate),staff:true},raw.user.id):[];
  if(!lastSnapshot||BigInt(raw.revision)>=BigInt(lastSnapshot.revision)) lastSnapshot={...raw,state};
  return {user:raw.user,state,revision:raw.revision};
}

async function action(name,data,actor) {
  const call=(op,body={})=>clinic.rpc(op,body,actor);
  const currentSite=lastSnapshot?.site;
  const saveSite=patch=>call('save_site',{expected_updated_at:currentSite.updated_at,...patch});
  switch(name){
    case 'book': {
      data.requestId ||= crypto.randomUUID();
      const payload={...clinic.bookingPayload(data,data.requestId),slot_id:data.slotId,
        duration_minutes:data.durationMinutes,concern:data.concern,mode:data.mode};
      return (await call('book',payload)).id;
    }
    case 'cancel': return (await call('cancel',data)).id;
    case 'visit-save': return call('set_visit_notes',data);
    case 'complete-visit': return call('complete_visit',data);
    case 'prescription-save': return (await call('save_prescription',{patient_id:data.patientId,visit_id:data.visitId,
      text:data.text,strokes:data.strokes,request_id:data.requestId||crypto.randomUUID()})).id;
    case 'leave-add': return call('add_leave',data);
    case 'remove':
      if(data.kind==='patient') return call('archive_patient',data);
      if(data.kind==='leave') return call('remove_leave',data);
      return call('archive_site',data);
    case 'restore': return call('restore',data);
    case 'visibility': return call('set_visibility',data);
    case 'photo-add': {
      const prefix='data:image/webp;base64,';
      if(!data.src.startsWith(prefix))throw new clinic.ClinicApiError(400,'Only compressed WebP photos are supported.');
      return call('add_photo',{title:data.title,target:data.target,data:data.src.slice(prefix.length)});
    }
    case 'profile': return saveSite({doctor_name:data.doctorName,credentials:data.credentials,
      achievements:data.achievements.split('\n').map(item=>item.trim()).filter(Boolean).slice(0,12),award_photos:data.awardPhotos});
    case 'settings': return saveSite({hospital:data.hospital,address_title:data.title,address:data.address,hours:data.hours,reviews_url:data.reviewsUrl});
    case 'card-add': return saveSite({cards:[...currentSite.cards,{id:uid('card'),title:data.title,text:data.text,category:data.category}]});
    case 'card-edit': return saveSite({cards:currentSite.cards.map(card=>card.id===data.id?{...card,title:data.title,text:data.text}:card)});
    case 'nav-add': return saveSite({navigation:[...currentSite.navigation,{id:uid('nav'),label:data.label,target:data.target,custom:true}]});
    case 'review-add': return call('add_review',data);
    case 'review-reply': return call('save_review',{review_id:data.id,reply:data.reply});
    case 'export': return call('export',data);
    case 'slot-add': return call('slot_add',data);
    case 'slot-edit': return call('slot_edit',data);
    case 'slot-remove': return call('slot_remove',data);
    case 'slot-week': return (await call('slot_week',data)).count;
    default: throw new clinic.ClinicApiError(400,'This operation is unavailable.');
  }
}

// Keep the teammate's UI request contract while using the Neon API.
export async function request(path,data={}) {
  await ensureConnected();
  if(path==='state') return readState(data.scheduleDate);
  if(path==='session') return {user:await identity()};
  if(path==='slots') return {slots:await clinic.rpc('slot_list',{...weekRange(data.date)},null)};
  if(path==='auth/google'){await clinic.startGoogle(data.next);return;}
  if(path==='auth/login'||path==='auth/register'){
    const auth=path==='auth/login'?await clinic.login(data.email,data.password):await clinic.register(data.name,data.email,data.password);
    const payload=await readState(data.scheduleDate,auth.user_id);
    if(!payload.user)throw new clinic.ClinicApiError(401,'Please sign in to continue.');
    return {user:payload.user};
  }
  if(path==='auth/logout'){
    clinic.setExpectedUser(lastSnapshot?.user?.id||null);
    try{await clinic.logout();}finally{clinic.setExpectedUser(null);}
    lastSnapshot=undefined;
    return {user:null};
  }
  if(path==='action'){
    const actor=lastSnapshot?.user?.id;
    if(!actor)throw new clinic.ClinicApiError(401,'Sign in to continue.');
    const result=await action(data.action,data.data,actor);
    const scheduleDate=['slot-add','slot-edit'].includes(data.action)?data.data.date:data.scheduleDate;
    const payload=await readState(scheduleDate,actor);
    return {...payload,result};
  }
  throw new clinic.ClinicApiError(404,'Unknown clinic operation.');
}
