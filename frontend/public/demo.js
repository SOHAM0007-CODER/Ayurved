import {escapeHTML as h,indiaDate,timeLabel,dateLabel,can,seedState,SLOTS} from './demo-core.mjs';
import {CONCERNS,CHANNELS,normalizePhone,validPhone,patientsMatching,onLeave,validateDetails,csvExport,migrateClinicState} from './clinic-core.mjs';
import {compressPhoto} from './photo-store.mjs';
import {request} from './account.mjs';
import {weekFor,scheduleHTML} from './schedule.mjs';
import {APPOINTMENT_DURATIONS,SLOT_MINUTES,consecutiveSlots,timeAfter,visitEnd} from './slot-duration.mjs';
import {freshLetterpad,paintStroke,paintNote} from './letterpad-core.mjs';
const q=(s,r=document)=>r.querySelector(s), qa=(s,r=document)=>[...r.querySelectorAll(s)];
let state=migrateClinicState(seedState());
Object.assign(state,{patients:[],appointments:[],prescriptions:[],notifications:[],trash:[],audit:[],slots:[],leaves:[]});
let user=null, publicSlots=[], bookingWeek=0, scheduleDate=indiaDate(), editingSlot=null, authResume=false, patientAccount=false;
let authAppointments=false,revision=-1n, sessionGeneration=0, busy=false, sampleSlotsActive=false;
const photoSrc=p=>p?.src||'assets/nature.jpg';
function accept(payload){
  user=payload.user;
  const next=BigInt(payload.revision);
  if(next>=revision){state=payload.state;revision=next;}
}
async function reloadState(){
  const generation=sessionGeneration;
  const payload=await request('state',{scheduleDate});
  if(generation!==sessionGeneration)return;
  const previous=user;
  accept(payload);
  if(previous&&(previous.id!==user?.id||previous.role!==user?.role)){clearPrivateView();setRole('patient');}
  renderAccount();renderPublic();
  if(role!=='patient'&&(!user||user.role!==role)){clearPrivateView();setRole('patient');}
}
async function mutate(action,data={}){
  const generation=sessionGeneration;
  const payload=await request('action',{action,data,scheduleDate});
  if(generation!==sessionGeneration)throw new Error('Session changed.');
  accept(payload);renderAccount();return payload.result;
}
async function perform(action,data={},onDone){
  if(busy)return;
  busy=true;
  try{const result=await mutate(action,data);if(onDone)onDone(result);return result;}
  catch(error){notify(error.message);if(error.status===401){await signOut(false);openAuth();}else if(error.status===409){await reloadState().catch(()=>{});}}
  finally{busy=false;}
}

// Retire the old default booking link in existing clinic previews too.
state.navigation=state.navigation.filter(n=>n.id!=='consultation');
const defaultNavIds=new Set(['my-appointments','home','about','treatments','faqs','reviews','photos','story','doctor','journal','contact']);
const prescriptionImages=new Map();
let padDraft=null;
let role='patient',panel='records',selectedPatient=null,selectedVisit=null,search='',draft=null,confirmResolve=null,toastTimer;
const booking=q('#booking-dialog'), confirmDialog=q('#confirm-dialog'), receipt=q('#receipt-dialog');
const removed=(kind,id)=>state.removed.includes(`${kind}:${id}`);

function notify(message){q('#toast').textContent=message;q('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>q('#toast').hidden=true,4500);}
const icon=name=>`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const btn=(action,label,extra='',cls='button secondary')=>`<button class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const formatStatus=s=>`<span class="status ${h(s)}">${h(s)}</span>`;
function modal(dialog){dialog.showModal();document.body.classList.add('dialog-open');}
qa('dialog').forEach(d=>d.addEventListener('close',()=>{if(!q('dialog[open]'))document.body.classList.remove('dialog-open');}));

function askDelete(label,description='This action will be recorded in the Admin deletion log.'){
  state.policy.confirmationFlag=1; // Destructive actions always require the configured keyword.
  if(confirmDialog.open)return Promise.resolve(false);
  confirmDialog.innerHTML=`<div class="eyebrow">PLEASE CONFIRM</div><h2 id="confirm-title">${h(label)}</h2><p>${h(description)}</p><label for="delete-word">Type <strong>${h(state.policy.keyword)}</strong> to continue</label><input id="delete-word" autocomplete="off" spellcheck="false" placeholder="${h(state.policy.keyword)}"><div class="dialog-actions">${btn('keep','Keep it','','button secondary')}<button id="confirm-delete" class="button danger" disabled>Confirm</button></div>`;
  modal(confirmDialog);q('#delete-word').focus();
  return new Promise(resolve=>confirmResolve=resolve);
}
function finishConfirm(value){confirmDialog.close();const resolve=confirmResolve;confirmResolve=null;resolve?.(value);}
confirmDialog.addEventListener('cancel',event=>{event.preventDefault();finishConfirm(false);});
confirmDialog.addEventListener('close',()=>{if(confirmResolve){const resolve=confirmResolve;confirmResolve=null;resolve(false);}});
document.addEventListener('input',event=>{if(event.target.id==='delete-word')q('#confirm-delete').disabled=event.target.value!==state.policy.keyword;});
confirmDialog.addEventListener('click',event=>{if(event.target.id==='confirm-delete' && q('#delete-word').value===state.policy.keyword)finishConfirm(true);});

function renderNav(){
  const patientLinks=state.navigation.filter(n=>{if(n.id==='consultation'||removed('nav',n.id))return false;const s=n.target;return state.visibility[`nav:${n.id}`]!==false&&!removed('section',s)&&state.visibility[s]!==false&&(!s.startsWith('card-')||state.cards.some(c=>c.id===s&&!removed('card',c.id)));});
  const nav=q('#main-nav'),mobile=matchMedia('(max-width:960px)').matches;
  const visible=role==='patient'?patientLinks:[{label:'Patients',target:'records'},{label:'Appointments',target:'appointments'},{label:'Availability',target:'schedule'},{label:'Letterpad',target:'letterpad'},{label:'Leave',target:'leave'},{label:'Notifications',target:'notifications'},...(role==='admin'?[{label:'Site controls',target:'site'},{label:'Content studio',target:'content'},{label:'Deletion log',target:'trash'},{label:'Exports & logs',target:'exports'},{label:'Reviews',target:'review-desk'}]:[]),{label:'View website',target:'website'}];
  const custom=n=>role==='patient'&&!defaultNavIds.has(n.id);
  const link=n=>role==='patient'?`<a href="#${h(n.target)}" data-nav-target="${h(n.target)}" ${custom(n)?'data-custom-nav':''}>${h(n.label)}</a>`:`<a href="#workspace" data-workspace-target="${h(n.target)}">${h(n.label)}</a>`;
  const hasCustom=visible.some(custom);
  nav.innerHTML=mobile?visible.map(link).join(''):`<div class="nav-primary">${visible.map(link).join('')}</div>${hasCustom?'<details class="nav-overflow"><summary>More <span aria-hidden="true">⌄</span></summary><div class="overflow-menu"></div></details>':''}`;
  if(!mobile&&hasCustom){
    const main=q('.nav-primary',nav),more=q('.nav-overflow',nav),overflow=q('.overflow-menu',nav);
    const gap=parseFloat(getComputedStyle(main).columnGap)||0;
    const width=()=>[...main.children].reduce((sum,el)=>sum+el.offsetWidth,0)+Math.max(0,main.children.length-1)*gap;
    const available=width()<=nav.clientWidth?nav.clientWidth:nav.clientWidth-more.offsetWidth-15;
    while(width()>available){const extras=qa('[data-custom-nav]',main);if(!extras.length)break;overflow.prepend(extras.at(-1));}
    more.hidden=!overflow.children.length;
  }
  const name=state.hospital;
  qa('.brand>span').forEach(el=>el.innerHTML=`${h(name.toUpperCase())}<small>AYURVEDIC HOSPITAL</small>`);
}
let resizePending=false;new ResizeObserver(()=>{if(!resizePending){resizePending=true;requestAnimationFrame(()=>{resizePending=false;renderNav();});}}).observe(q('#main-nav'));
document.addEventListener('click',event=>{
  const staffLink=event.target.closest('[data-workspace-target]');
  if(staffLink){event.preventDefault();if(staffLink.dataset.workspaceTarget==='website')setRole('patient');else{panel=staffLink.dataset.workspaceTarget;renderWorkspace();window.scrollTo({top:0,behavior:'instant'});}q('.nav-overflow')?.removeAttribute('open');return;}
  const link=event.target.closest('[data-nav-target]');if(!link)return;
  q('.nav-overflow')?.removeAttribute('open');
  const target=link.dataset.navTarget;if(target==='my-appointments'){event.preventDefault();openPatientAppointments();return;}if(patientAccount&&target!=='booking')setRole('patient');
  if(target==='booking'){event.preventDefault();openBooking();}
  else if(role!=='patient'){event.preventDefault();setRole('patient');requestAnimationFrame(()=>document.getElementById(target)?.scrollIntoView({behavior:'smooth'}));}
});

function renderPublic(){
  state.sections.forEach(s=>{const el=document.getElementById(s.id);if(el)el.hidden=removed('section',s.id)||state.visibility[s.id]===false;});
  qa('.treatment-card').forEach((el,i)=>{el.dataset.contentKey=`treatment-${i}`;el.hidden=removed('content',`treatment-${i}`)||state.visibility[`content:treatment-${i}`]===false;});
  qa('#journal-grid>article').forEach((el,i)=>el.hidden=removed('content',`journal-${i}`)||state.visibility[`content:journal-${i}`]===false);
  qa('.faq-list>details').forEach((el,i)=>el.hidden=removed('content',`faq-${i}`)||state.visibility[`content:faq-${i}`]===false);
  qa('#public-page img').forEach(img=>{const id=img.getAttribute('src')?.match(/assets\/(.+)\.jpg/)?.[1];if(id)img.hidden=removed('photo',id);});
  q('#photo-gallery').innerHTML=state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<button class="gallery-item" data-action="view-photo" data-id="${p.id}" aria-label="View ${h(p.title)}"><img src="${h(photoSrc(p))}" alt="${h(p.title)}" loading="lazy"><span>${h(p.title)} <i>↗</i></span></button>`).join('')||'<p class="empty-state">New photographs will appear here.</p>';
  q('#review-cards').innerHTML=state.reviews.map(r=>`<article class="review-card"><div class="stars" aria-label="Five stars">★★★★★</div><blockquote>“${h(r.text)}”</blockquote><strong>${h(r.name.replace(/ · Sample$/,''))}</strong></article>`).join('')||'<p class="empty-state">Reviews will appear here.</p>';
  q('#address-card').innerHTML=`${icon('pin')}<div class="eyebrow">VISIT SWASTHYAM</div><h3>${h(state.address.title)}</h3><p>${h(state.address.text)}</p><p>${h(state.address.hours.replace(/ \(sample\)$/i,''))}</p><a class="text-link" href="https://maps.google.com/?q=Koregaon+Park+Pune" target="_blank" rel="noopener">Open map ↗</a>`;
  q('#custom-sections').innerHTML=state.cards.filter(c=>!removed('card',c.id)&&state.visibility[c.id]!==false).map(c=>`<article class="custom-card" id="${h(c.id)}"><div class="eyebrow">${h(c.category||'FROM SWASTHYAM')}</div><h3>${h(c.title)}</h3><p>${h(c.text)}</p></article>`).join('');
  const reviewsLink=q('#google-reviews-link');if(reviewsLink){const url=state.address.reviewsUrl||'';reviewsLink.hidden=!/^https:\/\//i.test(url);if(!reviewsLink.hidden)reviewsLink.href=url;}
  const help=q('#faq-bot');if(help)help.hidden=role!=='patient'||patientAccount||removed('section','faq-bot')||state.visibility['faq-bot']===false;
  renderDoctorFront();
  if(role!=='patient')q('#site-footer').hidden=true;
  renderNav();
}

function setRole(next){
  if(next!=='patient'&&next!==user?.role)return;
  patientAccount=false;
  role=next;panel='records';selectedPatient=null;selectedVisit=null;search='';q('#global-search').value='';q('#search-results').innerHTML='';
  renderAccount();
  q('#public-page').hidden=role!=='patient';q('#workspace').hidden=role==='patient';window.scrollTo({top:0,behavior:'instant'});
  document.body.dataset.role=role;q('#site-footer').hidden=role!=='patient'||removed('section','site-footer')||state.visibility['site-footer']===false;renderNav();
  q('.search-hub').hidden=role==='patient';
  q('#global-search').placeholder='Search patient name or phone number';
  q('label[for="global-search"]').textContent=q('#global-search').placeholder;
  q('#search-caption').textContent=role==='patient'?'':`${role==='admin'?'Admin':'Doctor'} workspace · Find a patient, continue their care`;
  const help=q('#faq-bot');if(help)help.hidden=role!=='patient'||removed('section','faq-bot')||state.visibility['faq-bot']===false;
  if(role!=='patient')renderWorkspace();
}

q('#global-search-form').addEventListener('submit',e=>{e.preventDefault();runSearch();});
q('#global-search').addEventListener('input',runSearch);
function runSearch(){
  search=q('#global-search').value.trim();
  if(role==='patient')return;
  selectedPatient=null;if(panel==='records')renderRecords();else{panel='records';renderWorkspace();}
}

function openBooking(interest,symptoms=''){
  if(q('#detail-dialog').open)q('#detail-dialog').close();if(booking.open)return;window.setMenu?.(false);
  bookingWeek=0;draft={date:indiaDate(),time:'',slotId:'',durationMinutes:SLOT_MINUTES,phone:'',name:'',symptoms,interest:interest||'Ayurvedic consultation',step:1,mode:'clinic',channel:'sms',email:user?.role==='patient'?user.email:'',age:'',gender:'',city:'',concern:'General consultation',duration:'',history:'',allergies:'',visitType:'first',consent:false,staff:!!user&&user.role!=='patient'};
  refreshSlots();
  renderBooking();modal(booking);
}
window.SwasthyamDemo={openBooking,openPatientLogin:openPatientAppointments,isRemoved:removed,doctorProfile:()=>({...state.doctor,credentials:publicCredentials(state.doctor),image:photoSrc(state.photos.find(p=>p.id===state.doctor.photo))||'assets/doctor-man.jpg'}),isHidden:(kind,id)=>state.visibility[`${kind}:${id}`]===false};
function selectedSlots(){
  if(!draft?.slotId)return [];
  const selected=publicSlots.find(s=>s.id===draft.slotId&&s.date===draft.date&&s.time===draft.time);
  return selected?consecutiveSlots(publicSlots,selected.id,draft.durationMinutes):[];
}
const durationLabel=minutes=>minutes<60?`${minutes} minutes`:minutes===60?'1 hour':`1 hour ${minutes-60} minutes`;
const durationTick=minutes=>minutes<60?`${minutes} min`:minutes===60?'1 hr':`1 hr ${minutes-60} min`;
const bookingTime=()=>`${timeLabel(draft.time)} – ${timeLabel(timeAfter(draft.time,draft.durationMinutes))} · ${durationLabel(draft.durationMinutes)}`;
const visitTime=visit=>`${timeLabel(visit.time)} – ${timeLabel(visitEnd(visit))}`;
function clearSlotSelection(){
  draft.time='';draft.slotId='';draft.durationMinutes=SLOT_MINUTES;
}
function bookingHead(){return `<button class="dialog-close" data-action="cancel-booking" aria-label="Close booking">×</button><div class="eyebrow">${draft.staff?'DOCTOR’S APPOINTMENT DESK':'YOUR FIRST STEP TO FEELING WELL'}</div><h2 id="flow-title">${draft.staff?'Register an appointment.':'Your care. Your time.'}</h2><div class="booking-steps">${['Time & contact','Patient details','Confirm booking'].map((l,i)=>`<span class="${draft.step===i+1?'current':''}"><i>${i+1}</i>${l}</span>`).join('')}</div>`;}
function rememberBooking(){
  const form=q('form',booking);if(!form)return;
  for(const key of ['phone','mode','channel','name','email','age','gender','city','concern','symptoms','duration','history','allergies','visitType'])if(form.elements[key])draft[key]=form.elements[key].value.trim();
  if(form.elements.consent)draft.consent=form.elements.consent.checked;
}
let renderedStep=null;
function renderBooking(){
  const preserveScroll=booking.open&&renderedStep===draft.step;
  const scrollTop=preserveScroll?booking.scrollTop:0;
  const active=preserveScroll&&booking.contains(document.activeElement)?document.activeElement:null;
  const focusAction=active?.dataset?.action,focusId=active?.dataset?.id,focusName=active?.name,focusValue=active?.type==='radio'?active.value:undefined;
  let selStart=null,selEnd=null;
  if(active?.tagName==='INPUT'||active?.tagName==='TEXTAREA')try{selStart=active.selectionStart;selEnd=active.selectionEnd;}catch{}
  let html=bookingHead();const week=weekFor(indiaDate(),bookingWeek);
  if(draft.step===1){
    html+=`<form id="slot-form"><fieldset class="mode-choice"><legend class="sr-only">Consultation type</legend><label><input type="radio" name="mode" value="clinic" ${draft.mode==='clinic'?'checked':''}> In-clinic <small>₹500 · Pay at clinic</small></label><label><input type="radio" name="mode" value="video" disabled> Video consultation <small>Coming soon</small></label></fieldset><div class="week-controls"><button type="button" data-action="book-prev" ${bookingWeek===0?'disabled':''}>Previous week</button><button type="button" data-action="book-next" ${bookingWeek>=52?'disabled':''}>Next week</button></div><div class="calendar-top"><strong>Choose your day</strong><span>${dateLabel(week[0].key)} — ${dateLabel(week[6].key)} · IST</span></div><div class="week-grid">${week.map(d=>`<button type="button" class="day-box ${draft.date===d.key?'selected':''}" data-action="choose-day" data-id="${d.key}" ${d.past?'disabled':''} aria-pressed="${draft.date===d.key}"><span>${d.day}</span><strong>${d.number}</strong>${onLeave(d.key,state.leaves)?'<small>Leave</small>':''}</button>`).join('')}</div><div class="slot-label">Choose a start time <small>30-minute slots · India Standard Time</small></div><div class="time-grid" id="live-times">${slotButtons()}</div><div id="duration-options">${durationOptions()}</div><p class="availability-note" id="availability-note">${sampleSlotsActive?'Sample availability':''}</p><p id="slot-error" class="form-error" role="alert"></p><label for="mobile">Mobile number</label><div class="mobile-input"><span>+91</span><input id="mobile" name="phone" type="tel" inputmode="numeric" pattern="[6-9][0-9]{9}" maxlength="16" autocomplete="tel-national" placeholder="9000000000" value="${h(draft.phone)}" required data-phone></div><small id="mobile-help" class="field-help">10 digits, starting with 6–9. Country code and spaces are handled automatically.</small><label>Preferred contact method<select name="channel">${CHANNELS.map(c=>`<option value="${c}" ${draft.channel===c?'selected':''}>${c==='sms'?'SMS':c==='whatsapp'?'WhatsApp':'Email'} </option>`).join('')}</select></label><button class="button primary full-width" type="submit">Continue to patient details</button></form>`;
  }else if(draft.step===2){
    html+=`<div class="selected-slot">${icon('calendar')} ${dateLabel(draft.date)} · ${bookingTime()} · ${draft.mode==='video'?'Video · ₹700':'In-clinic · ₹500'}<span>+91 ${h(draft.phone)}</span></div><form id="patient-form" class="patient-details-form"><div class="form-grid"><label>Patient name<input name="name" autocomplete="name" placeholder="Full name" minlength="2" maxlength="80" data-name value="${h(draft.name)}" required></label><label>Age (years, optional)<input name="age" type="text" inputmode="numeric" pattern="[0-9]{1,3}" maxlength="3" data-digits value="${h(draft.age)}"></label><label>Gender (optional)<select name="gender"><option value="">Select an option</option>${[['female','Female'],['male','Male'],['other','Other'],['undisclosed','Prefer not to say']].map(([v,l])=>`<option value="${v}" ${draft.gender===v?'selected':''}>${l}</option>`).join('')}</select></label><label>Visit type<select name="visitType"><option value="first">First visit</option><option value="followup" ${draft.visitType==='followup'?'selected':''}>Follow-up</option></select></label><label>Email ${draft.mode==='video'||draft.channel==='email'?'(required)':'(optional)'}<input name="email" type="email" maxlength="160" autocomplete="email" value="${h(draft.email)}" ${draft.mode==='video'||draft.channel==='email'?'required':''} placeholder="patient@example.com"></label><label>City (optional)<input name="city" maxlength="80" value="${h(draft.city)}" placeholder="City / town"></label></div><label>Concern / existing diagnosis<select name="concern">${CONCERNS.map(c=>`<option ${draft.concern===c?'selected':''}>${h(c)}</option>`).join('')}</select></label><small class="field-help">Select the concern you wish to discuss.</small><label>Symptoms / reason for visit<textarea name="symptoms" rows="3" minlength="3" maxlength="1500" placeholder="What is troubling you? Include any existing diagnosis." required>${h(draft.symptoms)}</textarea></label><label>How long have you had this concern? (optional)<input name="duration" maxlength="120" value="${h(draft.duration)}" placeholder="e.g. Two weeks"></label><div class="form-grid"><label>Current medicines & medical history (optional)<textarea name="history" maxlength="2000" rows="2" placeholder="Existing treatment or relevant conditions">${h(draft.history)}</textarea></label><label>Allergies (optional)<textarea name="allergies" maxlength="1000" rows="2" placeholder="Known medicine / food allergies">${h(draft.allergies)}</textarea></label></div><label class="check-row"><input type="checkbox" name="consent" required ${draft.consent?'checked':''}><span>${draft.staff?'Patient has agreed':'I agree'} to this appointment and to being contacted via ${h(draft.channel)}.</span></label><p id="details-error" class="form-error" role="alert"></p><div class="dialog-actions">${btn('booking-back','Back','type="button"')}<button class="button primary" type="submit">${'Review appointment'}</button></div></form>`;
  }else{
    html+=`<div class="booking-summary"><h3>${h(draft.name)}</h3><p>+91 ${h(draft.phone)} · ${dateLabel(draft.date)} · ${bookingTime()} IST</p><p>${draft.mode==='video'?'Video consultation · ₹700 · Payment due':'In-clinic consultation · ₹500 · Pay at clinic'}</p><p>${h(draft.concern)}</p><p>Please review your appointment details before confirming.</p></div><div class="dialog-actions">${btn('booking-back','Edit details')}${btn('confirm-booking','Confirm appointment','','button primary')}</div>`;
  }
  booking.innerHTML=html;
  renderedStep=draft.step;
  if(preserveScroll){
    const target=focusAction?qa('[data-action]',booking).find(el=>el.dataset.action===focusAction&&(focusId===undefined||el.dataset.id===focusId)):focusName?qa('[name]',booking).find(el=>el.name===focusName&&(focusValue===undefined||el.value===focusValue)):null;
    if(target&&!target.disabled){
      target.focus({preventScroll:true});
      if(selStart!==null&&selEnd!==null)try{target.setSelectionRange(selStart,selEnd);}catch{}
    }
  }
  booking.scrollTop=scrollTop;
}
function cancelBooking(){booking.close();draft=null;renderedStep=null;authResume=false;}
booking.addEventListener('cancel',event=>{event.preventDefault();cancelBooking();});
booking.addEventListener('click',event=>{if(event.target===booking){const r=booking.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)cancelBooking();}});
async function completeBooking(){
  if(!user){authResume=true;openAuth();return;}
  if(busy)return;
  busy=true;
  try{
    const id=await mutate('book',draft);cancelBooking();showReceipt(id);
    if(role!=='patient')renderWorkspace();else if(patientAccount)renderPatientAccount();
    await refreshSlots();
  }catch(error){
    notify(error.message);if(error.status===409){draft.step=1;clearSlotSelection();await refreshSlots();if(draft&&booking.open)renderBooking();}
  }finally{busy=false;}
}

document.addEventListener('input',event=>{
  const el=event.target;
  if(el.id==='duration-slider'&&draft?.slotId){
    const maximum=maxAvailableDuration();
    const requested=Number(el.value);
    if(maximum){
      draft.durationMinutes=Math.min(requested,maximum);
      q('#slot-error').textContent=requested>maximum?'There are not enough consecutive slots for that duration.':'';
      updateBookingChoices();
    }
    return;
  }
  if(el.matches('[data-phone]')){el.value=normalizePhone(el.value);el.setCustomValidity(el.value&&!validPhone(el.value)?'Use 10 digits starting with 6–9.':'');el.setAttribute('aria-invalid',String(el.value.length===10&&!validPhone(el.value)));}
  if(el.matches('[data-digits]'))el.value=el.value.replace(/\D/g,'');
  if(el.matches('[data-name]')){const valid=/^[\p{L}\p{M} .’'\-]*$/u.test(el.value);el.setCustomValidity(valid?'':'Use letters, spaces, apostrophes or hyphens.');}
});
document.addEventListener('submit',event=>{
  const form=event.target;
  if(form.id==='slot-form'){
    event.preventDefault();rememberBooking();draft.phone=normalizePhone(draft.phone);
    if(!validPhone(draft.phone)||!selectedSlots().length){q('#slot-error').textContent='Choose an available start time, duration and valid mobile number.';return;}
    if(sampleSlotsActive){q('#slot-error').textContent='Sample slots are for viewing only.';return;}
    if(!user){authResume=true;openAuth();return;}
    draft.step=2;renderBooking();
  }
  if(form.id==='patient-form'){event.preventDefault();rememberBooking();const error=validateDetails(draft);if(error){q('#details-error').textContent=error;return;}draft.step=3;renderBooking();}

});

function receiptHTML(visit){const p=state.patients.find(p=>p.id===visit.patientId);return `<article class="designer-receipt"><div class="receipt-top"><div class="brand">${icon('lotus')}<span>${h(state.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><span>APPOINTMENT RECEIPT</span></div><div class="receipt-heading"><small>YOUR TIME TO FEEL WELL</small><h2 id="receipt-title">${visit.status==='cancelled'?'Appointment cancelled.':'You’re on the calendar.'}</h2><p>Keep this note for your ${visit.mode==='video'?'video consultation':'visit'}.</p></div><div class="receipt-ref"><span>BOOKING ${h(visit.id.slice(0,13))}</span>${formatStatus(visit.status)}</div><div class="receipt-fields"><div><small>PATIENT</small><strong>${h(p?.name||'Patient removed')}</strong></div><div><small>WHEN</small><strong>${dateLabel(visit.date)}</strong><span>${visitTime(visit)} · IST</span></div><div><small>MOBILE</small><strong>+91 ${h(p?.phone||'—')}</strong></div><div><small>VISIT</small><strong>${visit.mode==='video'?'Video consultation':'In-clinic consultation'}</strong></div></div><div class="receipt-total"><span>Consultation fee</span><strong>₹${Number(visit.fee).toFixed(2)}</strong></div><p class="receipt-payment">${visit.mode==='video'?'Payment due · No advance collected':'Pay at clinic · No advance collected'}</p><p class="receipt-disclaimer">${visit.mode==='video' ? 'Contact the clinic for payment and joining details. <br>' : ''}To cancel your appointment, open your booking confirmation.</p><div class="barcode" aria-hidden="true"></div><p class="receipt-disclaimer">APPOINTMENT CONFIRMATION</p></article>`;}
function showReceipt(id){const visit=state.appointments.find(v=>v.id===id);if(!visit)return;receipt.innerHTML=`<button class="dialog-close" data-action="close-receipt" aria-label="Close receipt">×</button>${receiptHTML(visit)}<div class="receipt-actions">${btn('print-receipt','Print receipt',`data-id="${h(id)}"`)}${''}${visit.status!=='cancelled'?btn('cancel-visit','Cancel appointment',`data-id="${h(id)}"`,'button danger-outline'):''}${btn('close-receipt','Done','','button primary')}</div>`;modal(receipt);}
function printHTML(html){q('#print-root').innerHTML=html;q('#print-root').setAttribute('aria-hidden','false');window.print();}
window.addEventListener('afterprint',()=>{q('#print-root').innerHTML='';q('#print-root').setAttribute('aria-hidden','true');});

function renderWorkspace(){
  const tabs=[['records','Patient records'],['appointments','Appointments'],['schedule','Availability'],['letterpad','Letterpad'],['leave','Doctor leave'],['notifications','Notifications'],...(role==='admin'?[['site','Site controls'],['content','Content studio'],['trash','Deletion log'],['exports','Exports & logs'],['review-desk','Review replies']]:[])];
  q('#workspace').innerHTML=`<div class="workspace-heading"><div><div class="eyebrow">SWASTHYAM · ${role.toUpperCase()} WORKSPACE</div><h2>${role==='admin'?'Everything, in <em>your hands.</em>':'Welcome, Doctor.'}</h2></div><span class="staff-badge">${role==='admin'?'Admin access':'Doctor access'}</span></div><div class="workspace-tabs" role="group" aria-label="Workspace panels">${tabs.map(([id,label])=>`<button data-action="panel" data-id="${id}" aria-pressed="${panel===id}" class="${panel===id?'active':''}">${label}${id==='trash'?` <i>${state.trash.length}</i>`:''}</button>`).join('')}</div><div id="workspace-content"></div>`;
  if(panel==='schedule')renderSchedule();if(panel==='leave')renderLeave();if(panel==='notifications')renderNotifications();if(panel==='exports'&&role==='admin')renderExports();if(panel==='review-desk'&&role==='admin')renderReviewDesk();
  if(panel==='records')renderRecords();if(panel==='appointments')renderAppointments();if(panel==='letterpad')renderLetterpad();if(panel==='site')renderSiteControls();if(panel==='content'&&role==='admin')renderContent();if(panel==='trash'&&role==='admin')renderTrash();
}
function renderRecords(){
  const patients=patientsMatching(state.patients,search);
  const p=state.patients.find(p=>p.id===selectedPatient);
  if(!p){q('#workspace-content').innerHTML=`<div class="stat-strip"><div><strong>${state.patients.length}</strong><span>Patients</span></div><div><strong>${state.appointments.filter(a=>a.status==='confirmed').length}</strong><span>Active appointments</span></div><div><strong>${state.appointments.filter(a=>a.date===indiaDate()&&a.status!=='cancelled').length}</strong><span>Today’s visits</span></div></div><div class="panel-heading"><h3>${search?'Search results':'Your patients'}</h3><span>${patients.length} patient${patients.length===1?'':'s'}</span></div><div class="patient-list">${patients.map(p=>{const visits=state.appointments.filter(a=>a.patientId===p.id);return `<button class="patient-row" data-action="patient" data-id="${h(p.id)}"><span class="avatar">${h(p.name.split(' ').map(n=>n[0]).slice(0,2).join(''))}</span><span><strong>${h(p.name)}</strong><small>+91 ${h(p.phone)} · ${h(p.symptoms)}</small></span><span class="visit-count">${visits.length} visit${visits.length===1?'':'s'} ↗</span></button>`;}).join('')||'<div class="empty-state">No matching patients. Try a name or phone number.</div>'}</div>`;return;}
  const visits=state.appointments.filter(a=>a.patientId===p.id).sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time));
  const visit=visits.find(v=>v.id===selectedVisit)||visits[0];selectedVisit=visit?.id;
  q('#workspace-content').innerHTML=`<div class="patient-heading"><div>${btn('all-patients','← All patients','','small-link')}<h3>${h(p.name)}</h3><p>+91 ${h(p.phone)}</p></div><div class="dialog-actions">${btn('patient-note','New letterpad',`data-id="${h(p.id)}"`)}${btn('patient-prescriptions',`Prescriptions (${state.prescriptions.filter(rx=>rx.patientId===p.id).length})`,`data-id="${h(p.id)}"`)}${role==='admin'?btn('remove-patient','Remove patient',`data-id="${h(p.id)}"`,'button danger-outline'):''}</div></div><div class="tickets-layout"><aside class="ticket-stack">${visits.map((v,i)=>`<button class="visit-ticket ${v.id===visit?.id?'selected':''}" data-action="visit" data-id="${h(v.id)}"><span class="ticket-top"><b>SWASTHYAM</b>${formatStatus(v.status)}</span><small>VISIT ${String(visits.length-i).padStart(2,'0')} · ${h(v.id.slice(0,13))}</small><strong>${dateLabel(v.date)}</strong><span>${visitTime(v)} · IST</span><div class="ticket-tear"></div><span class="ticket-bottom">+91 ${h(p.phone)} <i>↗</i></span></button>`).join('')||'<p class="empty-state">No visits yet.</p>'}</aside><div class="visit-detail">${visit?visitHTML(p,visit):'<p>No visit selected.</p>'}</div></div>`;
}
function intakeHTML(patient,v){return `<div class="intake-summary"><div><small>CONTACT</small><strong>+91 ${h(patient.phone)}</strong><span>${h(patient.email||'Email not recorded')}</span></div><div><small>ABOUT PATIENT</small><strong>${patient.age!=null?h(patient.age)+' years':'Age not recorded'} · ${h(patient.gender||'Gender not recorded')}</strong><span>${h(patient.city||'City not recorded')}</span></div><div><small>CONSULTATION</small><strong>${v.mode==='video'?'Video consultation':'In-clinic consultation'}</strong><span>${h(v.concern||'General consultation')} · ${v.visitType==='followup'?'Follow-up':'First visit'}</span></div><div><small>DURATION</small><strong>${h(v.duration||'Not recorded')}</strong></div><div><small>HISTORY & CURRENT MEDICINES</small><p>${h(v.history||'Not recorded')}</p></div><div><small>ALLERGIES</small><p>${h(v.allergies||'Not recorded')}</p></div></div>`;}
function visitHTML(patient,v){return `<div class="panel-heading"><div><div class="eyebrow">PATIENT VISIT RECORD</div><h3>${dateLabel(v.date)}</h3></div>${formatStatus(v.status)}</div>${intakeHTML(patient,v)}<div class="record-label">Symptoms</div><p class="record-value">${h(v.symptoms)}</p><form id="prescription-form" data-id="${h(v.id)}"><label>Medicines prescribed<textarea name="medicines" rows="4" maxlength="4000">${h(v.medicines)}</textarea></label><label>Consultation notes<textarea name="notes" rows="3" maxlength="4000">${h(v.notes)}</textarea></label><small class="field-help">Record medicines and notes for this consultation.</small><div class="dialog-actions"><button type="submit" class="button primary">Save record ${icon('check')}</button>${btn('print-visit','Print record',`type="button" data-id="${h(v.id)}"`)}${btn('receipt','Receipt',`type="button" data-id="${h(v.id)}"`)}${v.status==='confirmed'?btn('complete-visit','Complete visit',`type="button" data-id="${h(v.id)}"`):''}</div></form>${v.status==='confirmed'?btn('cancel-visit','Cancel this appointment',`data-id="${h(v.id)}"`,'small-link danger-text'):''}`;}
function renderLetterpad(){
  const id=selectedPatient||'general',p=state.patients.find(p=>p.id===id);padDraft=freshLetterpad(selectedPatient);const note=padDraft;
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">YOUR DIGITAL HOSPITAL LETTERPAD</div><h3>One sheet. Every thought.</h3><p>A fresh sheet each time. Choose a patient and Save to keep a prescription.</p></div><div>${btn('save-note','Save prescription','','button primary')}${btn('print-note','Print letterpad')}${btn('clear-note','Clear letterpad','','button danger-outline')}</div></div><div class="save-patient-row"><label for="save-patient">Save to patient</label><select id="save-patient"><option value="">Choose a patient</option>${state.patients.map(patient=>`<option value="${h(patient.id)}" ${patient.id===selectedPatient?'selected':''}>${h(patient.name)} · ${h(patient.phone)}</option>`).join('')}</select><span>Unsaved work is discarded when you leave this sheet.</span></div><div class="letterpad"><div class="hospital-letterhead"><div class="brand">${icon('lotus')}<span>${h(state.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><div class="hospital-letterhead-details"><strong>CONSULTATION LETTERPAD</strong><span>${h(state.doctor.name)} · ${h(state.doctor.credentials)}</span><span>${h(state.address.text)}</span></div></div><div class="patient-letterline"><span>Patient: <b>${p?h(p.name):'________________________'}</b></span><span>Date: <b>${dateLabel(indiaDate())}</b></span></div><div class="patient-letterline small"><span>Phone: ${p?h(p.phone):'General notes'}</span><span>DOCTOR SIGNATURE REQUIRED</span></div><div class="drawing-toolbar"><div class="writing-mode" role="group" aria-label="Letterpad writing tool">${btn('note-mode','T  Type','data-id="text" aria-pressed="true"','tool-button')}${btn('note-mode','✎  Pen / Stylus','data-id="pen" aria-pressed="false"','tool-button')}${btn('note-mode','⌫  Eraser','data-id="eraser" aria-pressed="false"','tool-button')}${btn('note-mode','▱  Ruler','data-id="ruler" aria-pressed="false"','tool-button')}</div><label>Ink <input id="pen-colour" type="color" value="#244c3a"></label><label>Width <select id="pen-width"><option value="2">Fine</option><option value="4" selected>Medium</option><option value="7">Bold</option></select></label></div><div class="letterpad-writing" data-mode="text"><label for="letterpad-text" class="sr-only">Letterpad text</label><textarea id="letterpad-text" maxlength="8000" placeholder="Start typing here. Select Pen / Stylus to write anywhere on this same sheet…">${h(note.text)}</textarea><canvas id="letterpad-canvas" width="1200" height="900" aria-label="Handwriting on the same letterpad. Choose Pen / Stylus to draw; choose Type for keyboard entry."></canvas></div><div class="letterpad-signature"><span>Care, with a personal touch.</span><span>Doctor’s signature __________________</span></div><div class="note-saved" id="note-saved" role="status">New sheet · Not saved. Click Save prescription to keep it.</div></div>`;
  setupCanvas(id,note);
}
function setupCanvas(id,note){
  const canvas=q('#letterpad-canvas'),ctx=canvas.getContext('2d');let drawing=null,lastPoint=null,frame=0;
  const base=document.createElement('canvas');base.width=canvas.width;base.height=canvas.height;
  const dirty=()=>{note.dirty=true;q('#note-saved').textContent='Unsaved changes · Click Save prescription to keep this sheet.';};
  const point=e=>{const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height};};
  canvas.addEventListener('pointerdown',e=>{
    if(!can(role,'notes'))return;e.preventDefault();canvas.setPointerCapture(e.pointerId);
    const tool=q('.letterpad-writing').dataset.mode,p=point(e);lastPoint=p;
    drawing={tool,colour:q('#pen-colour').value,width:tool==='eraser'?32:Number(q('#pen-width').value),points:[p]};
    if(tool==='ruler'){base.getContext('2d').clearRect(0,0,base.width,base.height);base.getContext('2d').drawImage(canvas,0,0);}else paintStroke(ctx,drawing);
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drawing)return;const p=point(e);
    if(drawing.tool==='ruler'){
      drawing.points=[drawing.points[0],p];
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(!drawing)return;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(base,0,0);paintStroke(ctx,drawing);});
    }else{drawing.points.push(p);paintStroke(ctx,{...drawing,points:[lastPoint,p]});lastPoint=p;}
  });
  const finish=()=>{if(!drawing)return;if(frame){cancelAnimationFrame(frame);frame=0;}if(drawing.tool==='ruler'){ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(base,0,0);paintStroke(ctx,drawing);}note.strokes.push(drawing);drawing=null;dirty();};
  canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);
  q('#letterpad-text').addEventListener('input',e=>{if(can(role,'notes')){note.text=e.target.value;dirty();}});
  q('#save-patient').addEventListener('change',e=>{note.patientId=e.target.value||null;selectedPatient=note.patientId;const p=state.patients.find(p=>p.id===selectedPatient);selectedVisit=null;q('.patient-letterline b').textContent=p?.name||'________________________';q('.patient-letterline.small>span').textContent=`Phone: ${p?.phone||'General notes'}`;dirty();});
}
async function saveLetterpad(){
  if(!can(role,'prescriptions')||!padDraft)return;
  if(!padDraft.dirty&&padDraft.savedId){notify('This version is already saved.');return;}
  try{
    const patientId=q('#save-patient').value;
    const sheet=padDraft;
    const id=await mutate('prescription-save',{patientId,text:sheet.text,strokes:sheet.strokes,visitId:selectedVisit});
    sheet.savedId=id;sheet.dirty=false;
    if(q('#note-saved'))q('#note-saved').textContent='Prescription saved to patient record.';
    notify('Prescription saved.');
  }catch(error){notify(error.message);}
}
function renderPrescriptions(patientId){
  const patient=state.patients.find(p=>p.id===patientId),sheets=state.prescriptions.filter(rx=>rx.patientId===patientId);
  if(!patient)return;
  window.showDetail(`<div class="detail-body"><div class="eyebrow">PATIENT PRESCRIPTIONS</div><h2 id="detail-title">${h(patient.name)}</h2><p>${h(patient.phone)} · ${sheets.length} saved sheet${sheets.length===1?'':'s'}</p><div class="saved-prescriptions">${sheets.map(rx=>`<article class="saved-prescription"><div><strong>${h(new Date(rx.savedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))} IST</strong><small>${h(rx.id)}${rx.visitId?` · ${h(rx.visitId)}`:''}</small><p>${h(rx.text.slice(0,130)||'Handwritten prescription')}${rx.text.length>130?'…':''}</p></div>${btn('view-prescription','Open',`data-id="${h(rx.id)}"`)}</article>`).join('')||'<p class="empty-state">No saved prescriptions yet. Open a new letterpad, choose this patient, and Save.</p>'}</div></div>`);
}
function prescriptionHTML(rx,image){
  return `<article class="print-letter"><div class="hospital-letterhead"><div class="brand">${icon('lotus')}<span>${h(rx.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><div class="hospital-letterhead-details"><strong>CONSULTATION LETTERPAD</strong><span>${h(rx.doctor?.name||'Doctor details not recorded')} · ${h(rx.doctor?.credentials||'')}</span><span>${h(rx.address.text)}</span><span>${dateLabel(rx.date)}</span></div></div><div class="patient-letterline"><span>Patient: <b>${h(rx.patientName)}</b></span><span>${h(rx.patientPhone||'Phone not recorded')}</span></div><div class="print-writing"><img class="print-drawing" src="${image}" alt="Handwritten prescription"><p class="preserve-lines">${h(rx.text)}</p></div><div class="letterpad-signature"><span>Care, with a personal touch.</span><span>Doctor’s signature __________________</span></div><p class="receipt-disclaimer">SWASTHYAM · DOCTOR SIGNATURE REQUIRED</p></article>`;
}
function prescriptionImage(rx){if(prescriptionImages.has(rx.id))return prescriptionImages.get(rx.id);const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=900;paintNote(canvas,rx.strokes);const image=canvas.toDataURL();prescriptionImages.set(rx.id,image);return image;}
function showPrescription(id){
  const rx=state.prescriptions.find(rx=>rx.id===id);if(!rx)return;
  q('#detail-content').innerHTML=`<div class="detail-body"><div class="panel-heading"><h2 id="detail-title">Saved prescription</h2><div>${btn('patient-prescriptions','← All saved',`data-id="${h(rx.patientId)}"`)}${btn('print-prescription','Print',`data-id="${h(id)}"`)}</div></div><div class="saved-sheet">${prescriptionHTML(rx,prescriptionImage(rx))}</div></div>`;
  q('#detail-dialog').scrollTop=0;
}

function renderAppointments(){
  const visits=[...state.appointments].sort((a,b)=>b.date.localeCompare(a.date)||a.time.localeCompare(b.time));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">YOUR APPOINTMENT DESK</div><h3>Every visit, at a glance.</h3><p>Doctor-created bookings share the same patient calendar. Open a patient to review visit tickets and notes.</p></div>${btn('book','Register appointment','','button primary')}</div><div class="appointment-desk">${visits.map(v=>{const p=state.patients.find(p=>p.id===v.patientId);return `<article class="appointment-row"><div class="appointment-date"><strong>${new Date(`${v.date}T12:00:00Z`).getUTCDate()}</strong><span>${new Date(`${v.date}T12:00:00Z`).toLocaleDateString('en-IN',{timeZone:'UTC',month:'short'})}</span></div><div><strong>${h(p?.name||'Patient removed')}</strong><small>${h(p?.phone||'Patient removed')} · ${visitTime(v)} IST · ${dateLabel(v.date)}</small></div>${onLeave(v.date,state.leaves)&&v.status==='confirmed'?'<span class="leave-warning">Doctor on leave · Reschedule</span>':''}${formatStatus(v.status)}<div class="appointment-tools">${btn('patient','View patient',`data-id="${h(v.patientId)}"`,'small-link')}${btn('receipt','Receipt',`data-id="${h(v.id)}"`,'small-link')}${v.status==='confirmed'?btn('cancel-visit','Cancel',`data-id="${h(v.id)}"`,'small-link danger-text'):''}</div></article>`;}).join('')||'<p class="empty-state">No appointments yet.</p>'}</div>`;
}
function adminVisibilityControls(){
  const toggle=(id,label,description)=>`<label class="toggle-card"><span><strong>${h(label)}</strong><small>${h(description)}</small></span><input type="checkbox" data-visibility="${h(id)}" data-control-label="${h(label)}" ${state.visibility[id]!==false?'checked':''}><span class="switch-track" aria-hidden="true"></span></label>`;
  const cards=[...qa('.treatment-card')].map((el,i)=>({id:`treatment-${i}`,title:q('h3',el).textContent})).concat([...qa('#journal-grid>article')].map((el,i)=>({id:`journal-${i}`,title:q('h3',el).textContent})),[...qa('.faq-list>details')].map((el,i)=>({id:`faq-${i}`,title:q('summary',el).textContent.replace('+','')})));
  return `<details class="manager-group"><summary>Navigation visibility · ${state.navigation.length} links</summary><div class="visibility-grid nested-controls">${state.navigation.map(n=>toggle(`nav:${n.id}`,n.label,'Show or hide this website navigation link.')).join('')}</div></details><details class="manager-group"><summary>Individual card & FAQ visibility</summary><div class="visibility-grid nested-controls">${cards.filter(c=>!removed('content',c.id)).map(c=>toggle(`content:${c.id}`,c.title,'Temporarily show or hide this item.')).join('')}${state.cards.map(c=>toggle(c.id,c.title,'Custom content card')).join('')}</div></details>`;
}
function renderSiteControls(){
  q('#workspace-content').innerHTML=`${photoUploadForm()}${role==='admin'?doctorSettingsForm():''}<div class="panel-heading"><div><div class="eyebrow">MAKE YOUR SITE YOUR OWN</div><h3>What visitors can see.</h3><p>Visibility changes apply to the patient website.</p></div></div><div class="visibility-grid">${(role==='admin'?state.sections.map(s=>[s.id,s.title,'Show or hide this section and its website links.']):[['approach','About Us','Also controls the original Our story link.'],['photos','Photos','Temporarily hide the photo gallery and its navigation link.']]).map(([id,title,desc])=>`<label class="toggle-card"><span><strong>${title}</strong><small>${desc}</small>${removed('section',id)?'<small>Section is in deletion log. Restore it first.</small>':''}</span><input type="checkbox" data-visibility="${id}" data-control-label="${h(title)}" ${state.visibility[id]!==false?'checked':''} ${removed('section',id)?'disabled':''}><span class="switch-track" aria-hidden="true"></span></label>`).join('')}</div>${role==='admin'?adminVisibilityControls():''}<div class="panel-heading"><div><h3>Photo library</h3><p>Removing a photo removes its appearances across this site.</p></div></div><div class="manage-photos">${state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<article><img src="${h(photoSrc(p))}" alt="${h(p.title)}"><div><strong>${h(p.title)}</strong>${btn('remove-photo','Remove',`data-id="${p.id}"`,'small-link danger-text')}</div></article>`).join('')||'<p class="empty-state">No photos remain. Admin can restore them from the deletion log.</p>'}</div>${role==='admin'?`<div class="panel-heading"><h3>Hospital identity & address</h3></div><form id="settings-form" class="editor-form"><label>Hospital name<input name="hospital" maxlength="40" value="${h(state.hospital)}" required></label><label>Address heading<input name="title" maxlength="100" value="${h(state.address.title)}" required></label><label>Clinic address<textarea name="address" maxlength="500" required>${h(state.address.text)}</textarea></label><label>Visiting hours<input name="hours" maxlength="120" value="${h(state.address.hours)}" required></label><label>Google reviews link (optional)<input name="reviewsUrl" type="url" maxlength="300" value="${h(state.address.reviewsUrl||'')}" placeholder="https://g.page/r/…"></label><button class="button primary" type="submit">Save details</button></form>`:''}`;
}
function renderContent(){
  const builtins=[...qa('.treatment-card')].map((el,i)=>({id:`treatment-${i}`,title:q('h3',el).textContent})).concat([...qa('#journal-grid>article')].map((el,i)=>({id:`journal-${i}`,title:q('h3',el).textContent})),[...qa('.faq-list>details')].map((el,i)=>({id:`faq-${i}`,title:q('summary',el).textContent.replace('+','')})));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · CONTENT STUDIO</div><h3>A living, editable website.</h3><p>Remove sections, individual cards, reviews, navigation, and photos. All removals enter the deletion log.</p></div></div><div class="content-columns"><div><h4>Add a content card</h4><form id="card-form" class="editor-form"><label>Title<input name="title" maxlength="100" required></label><label>Category<input name="category" maxlength="60" placeholder="e.g. Clinic updates"></label><label>Content<textarea name="text" maxlength="2000" required></textarea></label><button class="button primary" type="submit">Add card</button></form></div><div><h4>Add a navigation link</h4><form id="nav-form" class="editor-form"><label>Link label<input name="label" maxlength="40" required></label><label>Destination<select name="target">${state.sections.filter(s=>!removed('section',s.id)).map(s=>`<option value="${s.id}">${h(s.title)}</option>`).join('')}${state.cards.filter(c=>!removed('card',c.id)).map(c=>`<option value="${h(c.id)}">${h(c.title)}</option>`).join('')}<option value="booking">Book an appointment</option></select></label><p class="field-help">Extra links automatically enter the More menu when the navbar fills.</p><button class="button primary" type="submit">Add navigation link</button></form></div></div><details class="manager-group" open><summary>Page sections</summary>${state.sections.filter(s=>!removed('section',s.id)).map(s=>manageRow(s.title,'remove-section',s.id)).join('')}</details><details class="manager-group"><summary>Existing cards & FAQs</summary>${builtins.filter(c=>!removed('content',c.id)).map(c=>manageRow(c.title,'remove-content',c.id)).join('')}</details><details class="manager-group"><summary>Navigation links</summary>${state.navigation.filter(n=>!removed('nav',n.id)).map(n=>manageRow(n.label,'remove-nav',n.id)).join('')}</details><details class="manager-group"><summary>Added content cards</summary>${state.cards.filter(c=>!removed('card',c.id)).map(c=>`<div class="manage-row"><span>${h(c.title)}</span><div>${btn('edit-card','Edit',`data-id="${h(c.id)}"`,'small-link')}${btn('remove-card','Remove',`data-id="${h(c.id)}"`,'small-link danger-text')}</div></div>`).join('')||'<p>No custom cards yet.</p>'}</details><details class="manager-group"><summary>Review cards</summary>${state.reviews.map(r=>manageRow(r.name,'remove-review',r.id)).join('')}<form id="review-form" class="editor-form"><label>Reviewer name<input name="name" maxlength="70" required></label><label>Review text<textarea name="text" maxlength="1000" required></textarea></label><p class="field-help">Illustrative reviews appear in the public gallery.</p><button class="button primary">Add review</button></form></details>`;
}
function manageRow(label,action,id){return `<div class="manage-row"><span>${h(label)}</span>${btn(action,'Remove',`data-id="${h(id)}"`,'small-link danger-text')}</div>`;}
function renderTrash(){q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · DELETION LOG</div><h3>A second chance for deleted items.</h3><p>Doctor and Admin removals are recorded here with time and role.</p></div></div><div class="trash-list">${state.trash.map(e=>`<article class="trash-row"><div><span class="trash-kind">${h(e.kind)}</span><strong>${h(trashLabel(e))}</strong><small>Removed by ${h(e.actor)} · ${new Date(e.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small></div><div>${btn('restore','Restore',`data-id="${h(e.id)}"`)}<span class="field-help">Retain until ${h(e.retainUntil||'')}</span></div></article>`).join('')||'<div class="empty-state">Nothing in the deletion log. Removed items will appear here.</div>'}</div>`;}
function trashLabel(e){return e.payload.label||e.payload.patient?.name||e.payload.item?.label||e.payload.item?.title||e.payload.item?.name||state.sections.find(s=>s.id===e.target)?.title||state.photos.find(p=>p.id===e.target)?.title||e.target;}

document.addEventListener('change',event=>{
  const el=event.target;if(!el.matches('[data-visibility]'))return;
  perform('visibility',{key:el.dataset.visibility,visible:el.checked},()=>{renderPublic();notify('Visibility updated.');});
});
document.addEventListener('submit',event=>{
  const form=event.target,id=form.id;
  if(id==='prescription-form'){event.preventDefault();perform('visit-save',{id:form.dataset.id,medicines:form.elements.medicines.value,notes:form.elements.notes.value},()=>notify('Visit record saved.'));return;}
  const actions={'settings-form':'settings','card-form':'card-add','nav-form':'nav-add','review-form':'review-add','edit-card-form':'card-edit'};
  if(!actions[id])return;
  event.preventDefault();
  perform(actions[id],{...Object.fromEntries(new FormData(form)),id:form.dataset.id},()=>{if(q('#detail-dialog').open)q('#detail-dialog').close();renderPublic();renderWorkspace();notify('Content updated.');});
});

document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');if(!control)return;
  const action=control.dataset.action,id=control.dataset.id;
  if(action==='keep'){finishConfirm(false);return;}
  if(action==='book'){openBooking();return;}
  if(action==='cancel-booking'){await cancelBooking();return;}
  if(action==='choose-day'){rememberBooking();draft.date=id;clearSlotSelection();q('#slot-error').textContent='';updateBookingChoices();return;}
  if(action==='choose-time'){
    rememberBooking();const slot=publicSlots.find(s=>s.id===id);
    if(!slot)return;
    draft.time=slot.time;draft.slotId=slot.id;draft.durationMinutes=SLOT_MINUTES;q('#slot-error').textContent='';
    updateBookingChoices();return;
  }
  if(action==='booking-back'){rememberBooking();draft.step--;renderBooking();return;}
  if(action==='confirm-booking'&&draft){await completeBooking();return;}

  if(action==='close-receipt'){receipt.close();return;}
  if(action==='print-receipt'){const v=state.appointments.find(v=>v.id===id);if(v)printHTML(receiptHTML(v));return;}
  if(action==='cancel-visit'){
    if(await askDelete('Cancel this appointment?','Type delete to cancel. The slot will become available again if it is still in the future.')){
      await perform('cancel',{id,confirmation:'delete'},()=>{if(receipt.open){receipt.close();showReceipt(id);}if(role!=='patient')renderWorkspace();else if(patientAccount)renderPatientAccount();notify('Appointment cancelled.');});refreshSlots();
    }return;
  }
  if(action==='receipt'){showReceipt(id);return;}

  if(action==='view-photo'){const p=state.photos.find(p=>p.id===id);if(p&&!removed('photo',id))window.showDetail(`<div class="detail-image full-photo"><img src="${h(photoSrc(p))}" alt="${h(p.title)}"></div><div class="detail-body"><h2 id="detail-title">${h(p.title)}</h2></div>`);return;}
  if(role==='patient')return;
  if(action==='note-mode'){q('.letterpad-writing').dataset.mode=id;qa('[data-action="note-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));return;}
  if(action==='panel'){if(['content','trash','exports','review-desk'].includes(id)&&role!=='admin')return;panel=id;renderWorkspace();window.scrollTo({top:0,behavior:'instant'});}
  if(action==='patient'){panel='records';selectedPatient=id;selectedVisit=null;renderWorkspace();}
  if(action==='all-patients'){selectedPatient=null;renderWorkspace();}
  if(action==='visit'){selectedVisit=id;renderRecords();}
  if(action==='complete-visit'&&role!=='patient'){await perform('complete-visit',{id},()=>{renderRecords();notify('Visit completed.');});}
  if(action==='patient-note'){selectedPatient=id;panel='letterpad';renderWorkspace();}
  if(action==='patient-prescriptions'){renderPrescriptions(id);return;}
  if(action==='view-prescription'){showPrescription(id);return;}
  if(action==='print-prescription'){const rx=state.prescriptions.find(rx=>rx.id===id);if(rx)printHTML(prescriptionHTML(rx,prescriptionImage(rx)));return;}
  if(action==='save-note'){saveLetterpad();return;}
  if(action==='receipt')showReceipt(id);
  if(action==='print-visit'){const v=state.appointments.find(a=>a.id===id),p=state.patients.find(p=>p.id===v?.patientId);if(v&&p)printHTML(`<article class="print-letter"><div class="letterhead"><h2>${h(state.hospital)}<small>AYURVEDIC HOSPITAL · VISIT RECORD</small></h2><span>${dateLabel(v.date)} · ${visitTime(v)}</span></div><h3>${h(p.name)}</h3><p>Phone ${h(p.phone)} · Visit ${h(v.id)}</p>${intakeHTML(p,v)}<h4>Symptoms</h4><p>${h(v.symptoms)}</p><h4>Medicines prescribed</h4><p class="preserve-lines">${h(v.medicines)}</p><h4>Notes</h4><p class="preserve-lines">${h(v.notes||'—')}</p><p class="receipt-disclaimer">CLINIC VISIT RECORD · DOCTOR SIGNATURE REQUIRED</p></article>`);}
  if(action==='print-note'){if(!padDraft)return;const p=state.patients.find(p=>p.id===padDraft.patientId);printHTML(prescriptionHTML({hospital:state.hospital,address:state.address,doctor:state.doctor,date:indiaDate(),patientName:p?.name||'General notes',patientId:p?.id||'',patientPhone:p?.phone||'',text:padDraft.text},q('#letterpad-canvas').toDataURL()));}
  if(action==='clear-note'){if(!padDraft||(!padDraft.text&&!padDraft.strokes.length)){notify('The letterpad is already empty.');return;}if(await askDelete('Clear this sheet?','Only this open draft will be cleared. Saved prescriptions will stay in the patient’s record.')){renderLetterpad();}}
  const kinds={'remove-patient':'patient','remove-photo':'photo','remove-section':'section','remove-content':'content','remove-nav':'nav','remove-card':'card','remove-review':'review'};
  if(kinds[action]){
    const kind=kinds[action];if(role!=='admin'||!can(role,({patient:'patients',photo:'photos'})[kind]||'content'))return;
    if(await askDelete(`Remove this ${kind==='nav'?'navigation link':kind}?`)){await perform('remove',{kind,id,confirmation:'delete'},()=>{if(kind==='patient'&&selectedPatient===id)selectedPatient=null;renderPublic();renderWorkspace();notify('Removed. Admin can restore it from the deletion log.');});}
  }
  if(action==='restore'&&role==='admin'){await perform('restore',{id},()=>{renderPublic();renderWorkspace();notify('Item restored.');});}
  if(action==='edit-card'&&role==='admin'){const card=state.cards.find(c=>c.id===id);if(card)window.showDetail(`<div class="detail-body"><h2 id="detail-title">Edit content card</h2><form id="edit-card-form" data-id="${h(id)}" class="editor-form"><label>Title<input name="title" maxlength="100" value="${h(card.title)}" required></label><label>Content<textarea name="text" maxlength="2000" required>${h(card.text)}</textarea></label><button class="button primary">Save card</button></form></div>`);}
});

// Poll availability without resetting the form or taking a temporary reservation.
let slotsRequest=0;
function updateBookingChoices(){
  if(draft?.step!==1||!booking.open)return;
  for(const day of qa('[data-action="choose-day"]',booking)){
    const selected=day.dataset.id===draft.date;
    day.classList.toggle('selected',selected);day.setAttribute('aria-pressed',String(selected));
  }
  const times=q('#live-times',booking);
  const html=slotButtons();
  if(times.dataset.rendered!==html){times.innerHTML=html;times.dataset.rendered=html;}
  // Keep the native slider mounted while dragging or refreshing availability.
  const options=q('#duration-options',booking);
  if(!draft.slotId){options.replaceChildren();return;}
  if(!q('#duration-slider',options))options.innerHTML=durationOptions();
  updateDurationSlider();
}
function sampleSlotsForWeek(){
  return weekFor(indiaDate(),bookingWeek).filter(day=>!day.past).flatMap(day=>SLOTS.map(time=>({
    id:`sample-${day.key}-${time}`,
    date:day.key,
    time,
    end:timeAfter(time,SLOT_MINUTES)
  })));
}
async function refreshSlots(){
  const requestId=++slotsRequest;
  try{
    let usingSample=sampleSlotsActive&&!user;
    let slots;
    if(usingSample)slots=sampleSlotsForWeek();
    else{
      try{slots=(await request('slots',{date:weekFor(indiaDate(),bookingWeek)[0].key})).slots;}
      catch(error){
        if(error.status!==404||user)throw error;
        usingSample=true;
        slots=sampleSlotsForWeek();
      }
    }
    if(requestId!==slotsRequest)return;
    sampleSlotsActive=usingSample;
    publicSlots=slots;
    if(draft?.step===1&&booking.open){
      if(draft.slotId&&!publicSlots.some(s=>s.id===draft.slotId&&s.date===draft.date&&s.time===draft.time)){
        clearSlotSelection();q('#slot-error').textContent='The selected start time is no longer available.';
      }else if(draft.slotId&&draft.durationMinutes&&!selectedSlots().length){
        clearSlotSelection();q('#slot-error').textContent='That duration is no longer available. Choose a start time and duration again.';
      }
      updateBookingChoices();q('#availability-note').textContent=usingSample?'Sample availability':'';
    }
  }catch{
    if(requestId!==slotsRequest)return;
    publicSlots=[];
    if(draft?.step===1&&booking.open){updateBookingChoices();q('#availability-note').textContent='Availability could not be loaded. Retrying…';}
  }
}
function slotButtons(){
  const slots=publicSlots.filter(s=>s.date===draft.date).sort((a,b)=>a.time.localeCompare(b.time));
  const included=new Set(selectedSlots().slice(1).map(s=>s.id));
  return slots.map(s=>`<button type="button" class="time-box ${draft.slotId===s.id?'selected':included.has(s.id)?'included':''}" data-action="choose-time" data-id="${h(s.id)}" aria-pressed="${draft.slotId===s.id}" ${included.has(s.id)?'disabled':''}>${timeLabel(s.time)}${included.has(s.id)?'<small>Included</small>':''}</button>`).join('')||'<p class="empty-state">No available slots on this date.</p>';
}
function durationOptions(){
  if(!draft.slotId)return '';
  const maximum=maxAvailableDuration();
  return `<fieldset class="duration-choice"><legend>Appointment duration</legend>
    <div class="duration-slider-heading"><label for="duration-slider">Choose duration</label><output id="duration-value" for="duration-slider">${durationLabel(draft.durationMinutes)}</output></div>
    <input type="range" id="duration-slider" min="30" max="90" step="15" value="${draft.durationMinutes}" aria-valuetext="${durationLabel(draft.durationMinutes)}" aria-describedby="duration-limit" ${maximum<=30?'disabled':''} style="--duration-progress:${(draft.durationMinutes-30)/60*100}%;--duration-available:${Math.max(0,(maximum-30)/60*100)}%">
    <div class="duration-ticks" aria-hidden="true">${APPOINTMENT_DURATIONS.map(minutes=>`<span data-minutes="${minutes}" class="${minutes>maximum?'unavailable':''}">${durationTick(minutes)}</span>`).join('')}</div>
    <p class="duration-summary" aria-live="polite">${selectedSlots().length?bookingTime()+' IST':'Choose an available duration.'}</p>
    <p id="duration-limit" class="duration-limit">${maximum<90&&maximum?'Maximum available: '+durationLabel(maximum):''}</p></fieldset>`;
}
function maxAvailableDuration(){
  return APPOINTMENT_DURATIONS.reduce((max,minutes)=>consecutiveSlots(publicSlots,draft.slotId,minutes).length?minutes:max,0);
}
function updateDurationSlider(){
  const slider=q('#duration-slider');
  const maximum=maxAvailableDuration();
  const minutes=draft.durationMinutes;
  slider.value=minutes;
  slider.disabled=maximum<=30;
  slider.setAttribute('aria-valuetext',durationLabel(minutes));
  slider.style.setProperty('--duration-progress',`${(minutes-30)/60*100}%`);
  slider.style.setProperty('--duration-available',`${Math.max(0,(maximum-30)/60*100)}%`);
  q('#duration-value').textContent=durationLabel(minutes);
  q('.duration-summary').textContent=selectedSlots().length?bookingTime()+' IST':'Choose an available duration.';
  q('#duration-limit').textContent=maximum<90&&maximum?'Maximum available: '+durationLabel(maximum):'';
  for(const tick of qa('.duration-ticks span'))tick.classList.toggle('unavailable',Number(tick.dataset.minutes)>maximum);
}
setInterval(()=>{if(booking.open&&draft?.step===1&&!document.hidden)refreshSlots();},3000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&booking.open)refreshSlots();});

setInterval(()=>{if(role!=='patient'||document.hidden||q('dialog[open]')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const visible=window.SwasthyamSlides.slides.map((s,i)=>({s,i})).filter(({s})=>!removed('photo',s.image));if(visible.length<2)return;const current=q('#hero-image').getAttribute('src');const index=visible.findIndex(({s})=>current.endsWith(`${s.image}.jpg`));window.SwasthyamSlides.showSlide(visible[(index+1)%visible.length].i);},6500);

function publicCredentials(doctor){return doctor.credentials==='Qualifications & registration to be added'?'Personalised Ayurvedic consultations':doctor.credentials;}
function renderDoctorFront(){
  const doctor=state.doctor,p=state.photos.find(p=>p.id===doctor.photo),image=p&&!removed('photo',p.id)?photoSrc(p):'assets/doctor-man.jpg';
  q('.doctor-introduction h3').textContent=doctor.name;
  const originalPortrait=q('.doctor-photo img');originalPortrait.src=image;originalPortrait.alt=doctor.photo==='doctor-man'?'Illustrative doctor portrait':'Doctor portrait uploaded by clinic staff';
  const awards=(doctor.awardPhotos||[]).map(id=>state.photos.find(p=>p.id===id)).filter(p=>p&&!removed('photo',p.id));
  const items=doctor.achievements.length?doctor.achievements:['Individual consultations','Ayurvedic care','Personalised treatment planning'];
  q('#doctor-front-content').innerHTML=`<div class="front-doctor"><div class="front-portrait"><img src="${h(image)}" alt="${doctor.photo==='doctor-man'?'Illustrative doctor portrait':'Doctor portrait uploaded by clinic staff'}" width="650" height="975" fetchpriority="high">${doctor.photo==='doctor-man'?'<small>Illustrative portrait</small>':''}</div><div><div class="eyebrow">ONE DOCTOR. PERSONAL CARE.</div><h1>${h(doctor.name)}</h1><p class="doctor-credentials">${h(publicCredentials(doctor))}</p><p>A thoughtful consultation that considers your concerns, your medical history and your everyday life.</p><button class="button primary" data-action="book">${icon('calendar')} Book an Appointment</button></div></div><div class="achievements-banner"><span>${(doctor.achievements.length||awards.length)?'QUALIFICATIONS & ACHIEVEMENTS':'CARE AT SWASTHYAM'}</span><div class="achievements-window"><div class="achievements-track">${[false,true].map(duplicate=>`<div ${duplicate?'aria-hidden="true"':''}>${items.map(item=>`<span>${icon('check')}${h(item)}</span>`).join('')}${awards.map(p=>`<span class="award-chip"><img src="${h(photoSrc(p))}" alt="${h(p.title)}" loading="lazy" decoding="async" height="44">${h(p.title)}</span>`).join('')}</div>`).join('')}</div></div><button type="button" data-action="toggle-achievements" aria-pressed="false" aria-label="Pause achievements animation">Pause</button></div>`;
}
function doctorSettingsForm(){return `<details class="manager-group"><summary>Doctor profile & achievements</summary><form id="doctor-profile-form" class="editor-form"><label>Display name<input name="doctorName" maxlength="100" value="${h(state.doctor.name)}" required></label><label>Qualifications & registration<input name="credentials" maxlength="300" value="${h(state.doctor.credentials)}" required></label><label>Approved achievements · One per line<textarea name="achievements" rows="4" maxlength="2000" placeholder="Add only doctor-approved facts">${h(state.doctor.achievements.join('\n'))}</textarea></label><p class="field-help">Enter the doctor’s approved qualifications and achievements.</p><fieldset class="award-picker"><legend>Award & trophy photos in the marquee</legend>${state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<label class="award-option"><input type="checkbox" name="awardPhotos" value="${h(p.id)}" ${(state.doctor.awardPhotos||[]).includes(p.id)?'checked':''}><img src="${h(photoSrc(p))}" alt="" loading="lazy" height="48"><span>${h(p.title)}</span></label>`).join('')||'<p class="empty-state">Upload award photos in the photo library first.</p>'}</fieldset><p class="field-help">Upload award or trophy photos with the photo uploader above, then tick the ones to show beside the achievements. Up to 12.</p><button class="button primary">Save doctor profile</button></form></details>`;}
function photoUploadForm(){return `<details class="manager-group"><summary>Add a photo · Optimised photo upload</summary><form id="photo-upload-form" class="editor-form"><label>Photo title<input name="title" maxlength="100" required placeholder="e.g. Clinic reception"></label><label>Use photo for<select name="target"><option value="gallery">Photo gallery</option><option value="doctor">Doctor’s front-page portrait & gallery</option></select></label><label>Choose image<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required></label><p class="field-help">JPEG, PNG or WebP up to 20 MB. Resized and compressed before saving to the website.</p><button class="button primary" type="submit">Prepare & save photo</button><p id="upload-progress" role="status"></p></form></details>`;}

function renderLeave(){
  const affected=state.appointments.filter(v=>v.status==='confirmed'&&onLeave(v.date,state.leaves));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">DOCTOR AVAILABILITY</div><h3>Plan a little time away.</h3><p>Leave blocks new bookings for the whole date range. Existing visits remain registered and need a separate reschedule or cancellation.</p></div></div><div class="content-columns"><form id="leave-form" class="editor-form"><label>From<input name="start" type="date" min="${indiaDate()}" required></label><label>To<input name="end" type="date" min="${indiaDate()}" required></label><label>Reason · Visible to staff only<input name="reason" maxlength="300" placeholder="Optional"></label><p id="leave-impact" class="field-help" aria-live="polite">Choose dates to preview affected appointments.</p><button class="button primary">Register leave</button></form><div><h4>Scheduled leave</h4><div class="leave-list">${[...state.leaves].sort((a,b)=>a.start.localeCompare(b.start)).map(l=>`<article><strong>${dateLabel(l.start)} – ${dateLabel(l.end)}</strong><p>${h(l.reason||'Unavailable')}</p>${btn('remove-leave','Remove leave',`data-id="${h(l.id)}"`,'small-link danger-text')}</article>`).join('')||'<p class="empty-state">No leave scheduled.</p>'}</div></div></div>${affected.length?`<div class="leave-impact-list"><h4>${affected.length} existing appointment${affected.length===1?'':'s'} during leave</h4><p>Please contact these patients to arrange a new appointment.</p>${affected.map(v=>{const p=state.patients.find(p=>p.id===v.patientId);return `<div class="manage-row"><span>${h(p?.name)} · ${h(p?.phone)} · ${dateLabel(v.date)} ${visitTime(v)}</span>${btn('cancel-visit','Cancel',`data-id="${h(v.id)}"`,'small-link danger-text')}</div>`;}).join('')}</div>`:''}`;
}
function renderNotifications(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">APPOINTMENT MESSAGES</div><h3>A clear follow-up for every patient.</h3><p>Review appointment messages and follow-ups.</p></div></div><div class="provider-status">${CHANNELS.map(c=>`<span>${c==='sms'?'SMS':c==='whatsapp'?'WhatsApp':'Email'}</span>`).join('')}</div><div class="notification-list">${state.notifications.map(n=>`<article><div><strong>${h(n.patientName)}</strong><span class="status">Draft · Not sent${n.dueAt?' · Due '+dateLabel(n.dueAt):''}</span></div><small>${h(n.channel.toUpperCase())} · ${h(n.destination)} · ${new Date(n.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small><p>${h(n.text)}</p></article>`).join('')||'<p class="empty-state">Appointment messages will appear here.</p>'}</div>`;
}
function renderExports(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · EXPORTS & ACTIVITY</div><h3>Your records, with a trail.</h3><p>Every export needs an explicit opt-in and a purpose. Exports are recorded in the clinic activity log.</p></div></div><form id="export-form" class="editor-form export-form"><div class="form-grid"><label>Dataset<select name="dataset"><option value="appointments">Appointments</option><option value="patients">Patient contacts</option><option value="logs">Activity logs</option><option value="deletion-log">Deletion log</option></select></label><label>File format<select name="format"><option value="csv">CSV spreadsheet</option><option value="json">JSON</option></select></label></div><label>Purpose<input name="purpose" minlength="3" maxlength="200" placeholder="e.g. Monthly appointment review" required></label><label class="check-row"><input type="checkbox" name="clinical"><span>Include clinical fields (symptoms, medicines and notes) where applicable.</span></label><label class="check-row"><input type="checkbox" name="consent" required><span>I opt in to downloading these clinic records and understand that the export is recorded in the activity log.</span></label><button class="button primary">Export data & record log</button></form><h4 class="activity-title">Activity log</h4><div class="activity-list">${state.audit.slice(0,100).map(e=>`<article><strong>${h(e.action.replaceAll('-',' '))}</strong><small>${h(e.actor)} · ${new Date(e.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small><p>${h(e.detail)}</p></article>`).join('')||'<p class="empty-state">No activity recorded yet.</p>'}</div>`;
}
function renderReviewDesk(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · REVIEW REPLIES</div><h3>A thoughtful response.</h3><p>Compose and save replies to patient feedback.</p></div></div><div class="provider-status"><span>Google Business Profile · Connection required</span></div><div class="review-replies">${state.reviews.map(r=>`<article><div class="stars">★★★★★</div><strong>${h(r.name)}</strong><blockquote>${h(r.text)}</blockquote><form class="review-reply-form" data-id="${h(r.id)}"><label>Reply draft<textarea name="reply" rows="3" maxlength="2000" required placeholder="Write a warm response without sharing private patient details">${h(r.replyDraft||'')}</textarea></label><div class="dialog-actions"><button class="button secondary">Save reply draft</button><button type="button" class="button primary" disabled>Publish to Google</button></div><small>${r.replySavedAt?'Draft saved · Not published':'Awaiting publication'}</small></form></article>`).join('')}</div>`;
}
document.addEventListener('input',event=>{
  const form=event.target.closest('#leave-form');if(!form)return;
  const {start,end}=form.elements,count=state.appointments.filter(v=>v.status==='confirmed'&&start.value<=v.date&&v.date<=end.value).length;
  q('#leave-impact').textContent=`${count} existing appointment${count===1?'':'s'} in this range. These will need personal follow-up; no automatic cancellation.`;
});
document.addEventListener('submit',async event=>{
  const form=event.target;if(role==='patient')return;
  if(form.id==='leave-form'){
    event.preventDefault();const values=Object.fromEntries(new FormData(form));
    try{const count=state.appointments.filter(v=>v.status==='confirmed'&&values.start<=v.date&&v.date<=values.end).length;if(!await askDelete('Confirm doctor’s leave?',`${count} existing appointments need follow-up. New bookings will be blocked.`))return;
      await perform('leave-add',{...values,confirmation:'delete'},()=>{renderLeave();notify('Leave registered.');});
    }catch(error){notify(error.message);}return;
  }
  if(form.id==='photo-upload-form'){
    event.preventDefault();const progress=q('#upload-progress'),submit=q('button[type="submit"]',form);submit.disabled=true;const title=form.elements.title.value.trim(),target=form.elements.target.value,file=form.elements.photo.files[0];progress.textContent='Preparing your photo…';
    try{const blob=await compressPhoto(file);progress.textContent='Saving optimised photo…';const src=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});await mutate('photo-add',{title,target,src});renderPublic();progress.textContent='Photo saved to the website.';form.reset();}
    catch(error){progress.textContent=error.message;}finally{submit.disabled=false;}return;
  }
  if(form.id==='doctor-profile-form'&&role==='admin'){
    event.preventDefault();await perform('profile',{...Object.fromEntries(new FormData(form)),awardPhotos:new FormData(form).getAll('awardPhotos')},()=>{renderPublic();notify('Doctor profile saved.');});return;
  }
  if(form.id==='export-form'&&role==='admin'){
    event.preventDefault();if(!form.elements.consent.checked)return;const dataset=form.elements.dataset.value,format=form.elements.format.value,clinical=form.elements.clinical.checked,purpose=form.elements.purpose.value.trim();if(purpose.length<3)return;
    try{const rows=await mutate('export',{dataset,clinical,purpose,consent:true});const blob=new Blob([format==='csv'?csvExport(rows):JSON.stringify(rows,null,2)],{type:format==='csv'?'text/csv;charset=utf-8':'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`swasthyam-${dataset}-${indiaDate()}.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);renderExports();notify('Export prepared and opt-in recorded.');}catch(error){notify(error.message);}return;
  }
  if(form.matches('.review-reply-form')&&role==='admin'){
    event.preventDefault();await perform('review-reply',{id:form.dataset.id,reply:form.elements.reply.value},()=>{renderReviewDesk();notify('Reply draft saved.');});
  }
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');if(!button)return;
  if(button.dataset.action==='toggle-achievements'){const paused=button.getAttribute('aria-pressed')!=='true';q('.achievements-track').classList.toggle('paused',paused);button.setAttribute('aria-pressed',String(paused));button.setAttribute('aria-label',paused?'Resume achievements animation':'Pause achievements animation');button.textContent=paused?'Resume':'Pause';}
  if(button.dataset.action==='remove-leave'&&role!=='patient'){
    if(await askDelete('Remove this leave?','New bookings may become available for these dates.'))await perform('remove',{kind:'leave',id:button.dataset.id,confirmation:'delete'},()=>renderLeave());
  }
});

const authDialog=q('#auth-dialog');
authDialog.addEventListener('cancel',()=>{authResume=false;authAppointments=false;});
function renderAccount(){
  const bar=q('#account-bar');
  if(!user){bar.innerHTML='<span>NEON TRIAL · Fictional details only</span><button class="primary" data-action="sign-in">Sign in</button><button data-action="register">Create account</button>';return;}
  bar.innerHTML=`<span class="account-email">${h(user.role)} · ${h(user.email)}</span>${user.role==='patient'?'<button data-action="my-appointments">My appointments</button>':role==='patient'?'<button data-action="staff-dashboard">Staff dashboard</button>':'<button data-action="view-public">View website</button>'}<button data-action="sign-out">Sign out</button>`;
}
function openAuth(mode='login',message=''){
  const activate=mode==='activate',register=mode==='register';
  const google='<button class="button secondary full-width clinic-google-button" data-action="auth-google" type="button"><img src="assets/google-g.png" width="20" height="20" alt="">Continue with Google</button>';
  authDialog.innerHTML=`<button class="dialog-close" aria-label="Close sign in" data-action="close-auth">×</button><div class="eyebrow">SWASTHYAM ACCOUNT</div><h2 id="auth-title">${activate?'Staff access':register?'Create patient account':'Sign in'}</h2><p>${activate?'Sign in using your clinic-approved Google account to claim assigned staff access.':register?'Create your patient account to manage your appointments.':'Use your account email and password or continue with Google.'}</p>${activate?`<p id="auth-error" class="form-error" role="alert">${h(message)}</p>${google}`:`<form id="auth-form" data-mode="${mode}">${register?'<label>Name<input name="name" autocomplete="name" maxlength="80" required></label>':''}<label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label><label>Password<input name="password" type="password" autocomplete="${register?'new-password':'current-password'}" ${register?'minlength="12"':''} maxlength="128" required></label><p id="auth-error" class="form-error" role="alert">${h(message)}</p><button class="button primary full-width" type="submit">${register?'Create account':'Sign in'}</button>${google}</form>`}<div class="auth-options"><button data-action="auth-login">Sign in</button><button data-action="auth-register">Create patient account</button><button data-action="auth-activate">Staff activation</button></div><small>Fictional trial information only.</small>`;
  if(!authDialog.open)modal(authDialog);
}
function clearPrivateView(){padDraft=null;prescriptionImages.clear();selectedPatient=null;selectedVisit=null;q('#workspace').innerHTML='';q('#detail-content').innerHTML='';receipt.innerHTML='';q('#print-root').innerHTML='';for(const dialog of qa('dialog[open]'))dialog.close();draft=null;}
async function openPatientAppointments(){
  if(!user){authAppointments=true;openAuth();return;}
  if(user.role!=='patient'){notify('Sign in with a patient account to view your appointments.');return;}
  try{
    await reloadState();
    if(user?.role==='patient')renderPatientAccount();
    else if(!user){authAppointments=true;openAuth();}
  }catch(error){notify(error.message);}
}
function renderPatientAccount(){
  if(!user||user.role!=='patient')return;
  patientAccount=true;if(q('#faq-bot'))q('#faq-bot').hidden=true;q('#public-page').hidden=true;q('#site-footer').hidden=true;q('#workspace').hidden=false;
  q('#workspace').innerHTML=`<div class="patient-account"><div class="panel-heading"><div><div class="eyebrow">MY ACCOUNT</div><h3>My appointments</h3><p>Manage your upcoming and previous visits.</p></div><button class="button primary" data-action="book">Book appointment</button></div><div class="appointment-desk">${[...state.appointments].sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time)).map(v=>`<article class="appointment-row"><div><strong>${dateLabel(v.date)} · ${visitTime(v)} IST</strong><small>${v.mode==='video'?'Video consultation':'In-clinic consultation'}</small></div>${formatStatus(v.status)}<div class="appointment-tools">${btn('receipt','View confirmation',`data-id="${h(v.id)}"`)}${v.status==='confirmed'?btn('cancel-visit','Cancel',`data-id="${h(v.id)}"`,'button danger-outline'):''}</div></article>`).join('')||'<p class="empty-state">You have no appointments yet.</p>'}</div><button class="text-link" data-action="view-public">Back to website</button></div>`;
  window.scrollTo(0,0);
}
async function signOut(server=true){
  if(server){try{await request('auth/logout',{});}catch(error){notify(error.message);return;}}
  sessionGeneration++;revision=-1n;user=null;clearPrivateView();
  for(const dialog of qa('dialog[open]'))dialog.close();
  draft=null;authResume=false;authAppointments=false;
  Object.assign(state,{patients:[],appointments:[],prescriptions:[],notifications:[],audit:[],trash:[],notes:{},leaves:[],slots:[]});
  q('#workspace').innerHTML='';q('#detail-content').innerHTML='';receipt.innerHTML='';q('#print-root').innerHTML='';
  setRole('patient');renderPublic();
  await reloadState().catch(error=>notify(error.message));
  sessionChannel?.postMessage('changed');
}
function renderSchedule(){q('#workspace-content').innerHTML=scheduleHTML(state,scheduleDate,editingSlot);}
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id==='auth-form'){
    event.preventDefault();const submit=q('button[type="submit"]',form);submit.disabled=true;
    try{
      const resume=authResume;const generation=++sessionGeneration;revision=-1n;
      const result=await request('auth/'+form.dataset.mode,Object.fromEntries(new FormData(form)));
      if(generation!==sessionGeneration)return;
      user=result.user;await reloadState();authDialog.close();authResume=false;
      if(resume&&draft&&booking.open){
        draft.staff=user.role!=='patient';draft.email=user.role==='patient'?user.email:draft.email;
        if(selectedSlots().length){draft.step=2;renderBooking();}
        else{draft.step=1;renderBooking();q('#slot-error').textContent='Availability changed while signing in. Choose a time and duration again.';}
      }
      else if(authAppointments&&user.role==='patient'){setRole('patient');renderPatientAccount();}
      else setRole(user.role);
      authAppointments=false;
      sessionChannel?.postMessage('changed');notify('Signed in.');
    }catch(error){q('#auth-error').textContent=error.message;}finally{submit.disabled=false;}
  }
  if(form.id==='schedule-form'){
    event.preventDefault();
    const data=Object.fromEntries(new FormData(form)),id=form.dataset.id;
    const slot=state.slots.find(s=>s.id===id);
    if(slot?.status==='booked'&&!await askDelete('Reschedule booked appointment?','Type delete to confirm the new appointment date and time.'))return;
    await perform(id?'slot-edit':'slot-add',{...data,id,confirmation:'delete'},()=>{scheduleDate=data.date;editingSlot=null;renderSchedule();notify('Availability updated.');});refreshSlots();
  }
});
document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');if(!control)return;
  const {action,id}=control.dataset;
  if(action==='sign-in'||action==='auth-login')openAuth();
  if(action==='register'||action==='auth-register')openAuth('register');
  if(action==='auth-activate')openAuth('activate');
  if(action==='auth-google'){control.disabled=true;try{await request('auth/google',{next:authResume?'booking':authAppointments?'appointments':''});}catch(error){q('#auth-error').textContent=error.message;control.disabled=false;}}
  if(action==='close-auth'){authDialog.close();authResume=false;authAppointments=false;}
  if(action==='sign-out')await signOut();
  if(action==='staff-dashboard'&&user)setRole(user.role);
  if(action==='view-public')setRole('patient');
  if(action==='my-appointments')await openPatientAppointments();
  if(action==='book-next'||action==='book-prev'){
    rememberBooking();bookingWeek+=action==='book-next'?1:-1;draft.date=weekFor(indiaDate(),bookingWeek).find(d=>!d.past)?.key||indiaDate();clearSlotSelection();renderBooking();refreshSlots();
  }
  if(action==='schedule-next'||action==='schedule-prev'){scheduleDate=weekFor(scheduleDate,action==='schedule-next'?1:-1)[0].key;editingSlot=null;await reloadState().catch(error=>notify(error.message));renderSchedule();}
  if(action==='edit-slot'){editingSlot=id;renderSchedule();q('#schedule-form').scrollIntoView({behavior:'smooth',block:'center'});}
  if(action==='stop-slot-edit'){editingSlot=null;renderSchedule();}
  if(action==='refresh-schedule'){await reloadState().catch(error=>notify(error.message));renderSchedule();}
  if(action==='slot-week'){await perform('slot-week',{date:weekFor(scheduleDate)[0].key},count=>{renderSchedule();notify(count+' slots added.');});refreshSlots();}
  if(action==='remove-slot'&&await askDelete('Remove this time slot?','Type delete to remove this availability from the calendar.')){await perform('slot-remove',{id,confirmation:'delete'},()=>{renderSchedule();notify('Slot removed.');});refreshSlots();}
});
// Existing navigation refreshes from the shared database when entering staff panels.
document.addEventListener('click',async event=>{
  const panelLink=event.target.closest('[data-action="panel"],[data-workspace-target]');
  if(!panelLink||!user||user.role==='patient')return;
  const target=panelLink.dataset.id||panelLink.dataset.workspaceTarget;
  if(!['schedule','appointments','records','notifications','leave','site','content','trash','exports','review-desk'].includes(target))return;
  try{await reloadState();if(role!=='patient'&&panel===target)renderWorkspace();}catch(error){notify(error.message);}
});

const sessionChannel=typeof BroadcastChannel==='function'?new BroadcastChannel('swasthyam-session'):null;
async function checkSession(){
  try{const result=await request('session');if(result.user?.id!==user?.id||result.user?.role!==user?.role){sessionGeneration++;revision=-1n;clearPrivateView();user=null;Object.assign(state,{patients:[],appointments:[],prescriptions:[],notifications:[],audit:[],trash:[],notes:{}});setRole('patient');await reloadState();if(user&&user.role!=='patient')setRole(user.role);}}catch{}
}
if(sessionChannel)sessionChannel.onmessage=checkSession;
setInterval(()=>{if(!document.hidden)checkSession();},30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkSession();});
const callbackUrl=new URL(window.location.href);
const googleResult=callbackUrl.searchParams.get('clinic_google'),googleNext=callbackUrl.searchParams.get('next');
renderPublic();setRole('patient');
reloadState().then(()=>{
  if(user&&user.role!=='patient')setRole(user.role);
  if(googleResult==='success'&&user){
    if(googleNext==='booking')openBooking();
    else if(user.role==='patient')renderPatientAccount();
    notify('Signed in.');
  }else if(googleResult&&!user)openAuth('login','Google sign-in could not be completed. Please try again.');
}).catch(error=>{if(error.status!==404){notify(error.message);if(googleResult)openAuth('login',error.message);}})
.finally(()=>{
  if(googleResult){const url=new URL(window.location.href);url.searchParams.delete('clinic_google');url.searchParams.delete('next');history.replaceState(null,'',url);}
});
