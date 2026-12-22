import {STORAGE_KEY,escapeHTML as h,currentWeek,indiaDate,SLOTS,timeLabel,dateLabel,slotAvailable,can,seedState,uid,softDelete,restoreEntry,STAFF_HORIZON_DAYS,addDays} from './demo-core.mjs';
import {FOLLOWUP_DAYS,followUpDate,CHANNELS,normalizePhone,validPhone,patientsMatching,onLeave,clinicSlotAvailable,validateDetails,addLeave,createAppointment,queueNotification,csvExport,exportRows,migrateClinicState} from './clinic-core.mjs';
import {photoBlob,compressPhoto,validatePhoto} from './photo-store.mjs';
import {freshLetterpad,snapshotPrescription,paintStroke,paintNote} from './letterpad-core.mjs';
import * as clinic from './clinic-client.mjs';
const q=(s,r=document)=>r.querySelector(s), qa=(s,r=document)=>[...r.querySelectorAll(s)];
const connected=await clinic.clinicMode();
let identity=null, loginContinuation=null, loginNext='', sessionGeneration=0;
let slotAvailability=new Map(), availabilityGeneration=0, bookingBusy=false;
let searchGeneration=0;
let siteRevision=null;
let state;
if(connected)state=clinic.emptyClinicState();
else try {const saved=JSON.parse(localStorage.getItem(STORAGE_KEY));state=saved?.version===2?saved:seedState();} catch {state=seedState();}
if(!Array.isArray(state.prescriptions)){
  state.prescriptions=[];
  for(const [id,note] of Object.entries(state.notes||{})){
    const patient=state.patients.find(p=>p.id===id);
    if(patient&&(note.text?.trim()||note.strokes?.length))state.prescriptions.push(snapshotPrescription(note,patient,{hospital:state.hospital,address:state.address}));
  }
}
migrateClinicState(state);
const photoURLs=new Map();
let uploadPreviewURL='';
function clearUploadPreview(){
  const preview=q('#upload-preview');if(preview){preview.removeAttribute('src');preview.hidden=true;}
  if(uploadPreviewURL)URL.revokeObjectURL(uploadPreviewURL);uploadPreviewURL='';
}
const photoSrc=p=>p?.local?(photoURLs.get(p.id)||'assets/nature.jpg'):p?.src;
// Retire the old default booking link in existing browser-local previews too.
state.navigation=state.navigation.filter(n=>n.id!=='consultation');
const defaultNavIds=new Set(['home','about','treatments','faqs','reviews','photos','story','doctor','journal','my-appointments','contact']);
const prescriptionImages=new Map();
let padDraft=null;
let role='patient',panel='records',selectedPatient=null,selectedVisit=null,search='',draft=null,renderedStep=null,otp=null,otpExpires=0,otpAttempts=0,confirmResolve=null,toastTimer;
const booking=q('#booking-dialog'), confirmDialog=q('#confirm-dialog'), receipt=q('#receipt-dialog');
const removed=(kind,id)=>state.removed.includes(`${kind}:${id}`);
function save(){if(connected)throw new Error('Use the clinic API to save this change.');try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));return true;}catch{notify('Browser storage is unavailable or full. Changes remain in this tab only.');return false;}}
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
  const patientLinks=state.navigation.filter(n=>{if(n.id==='consultation')return false;const s=n.target;return !removed('nav',n.id)&&state.visibility[`nav:${n.id}`]!==false&&!removed('section',s)&&state.visibility[s]!==false&&(!s.startsWith('card-')||state.cards.some(c=>c.id===s&&!removed('card',c.id)));});
  const nav=q('#main-nav'),mobile=matchMedia('(max-width:960px)').matches;
  const visible=role==='patient'?patientLinks:[{label:'View website',target:'website'}];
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
  const target=link.dataset.navTarget;
  if(target==='booking'){event.preventDefault();openBooking();}
  else if(target==='my-appointments'){event.preventDefault();openPatientLogin();}
  else if(role!=='patient'){event.preventDefault();setRole('patient');requestAnimationFrame(()=>document.getElementById(target)?.scrollIntoView({behavior:'smooth'}));}
});

function renderPublic(){
  state.sections.forEach(s=>{const el=document.getElementById(s.id);if(el)el.hidden=removed('section',s.id)||state.visibility[s.id]===false;});
  qa('.treatment-card').forEach((el,i)=>{el.dataset.contentKey=`treatment-${i}`;el.hidden=removed('content',`treatment-${i}`)||state.visibility[`content:treatment-${i}`]===false;});
  qa('#journal-grid>article').forEach((el,i)=>el.hidden=removed('content',`journal-${i}`)||state.visibility[`content:journal-${i}`]===false);
  qa('.faq-list>details').forEach((el,i)=>el.hidden=removed('content',`faq-${i}`)||state.visibility[`content:faq-${i}`]===false);
  qa('#public-page img').forEach(img=>{const id=img.getAttribute('src')?.match(/assets\/(.+)\.jpg/)?.[1];if(id)img.hidden=removed('photo',id);});
  q('#photo-gallery').innerHTML=state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<button class="gallery-item" data-action="view-photo" data-id="${p.id}" aria-label="View ${h(p.title)}"><img src="${h(photoSrc(p))}" alt="${h(p.title)} · Placeholder photo" loading="lazy"><span>${h(p.title)} <i>↗</i></span></button>`).join('')||'<p class="empty-state">New photographs will appear here.</p>';
  {const url=String(state.address.reviewsUrl||'').trim(),ok=/^https:\/\//.test(url),a=q('#google-reviews-link');if(a){a.hidden=!ok;if(ok)a.href=url;q('#google-reviews-note').hidden=ok;}}
  q('#review-cards').innerHTML=state.reviews.map(r=>`<article class="review-card"><div class="stars" aria-label="Sample five-star review">★★★★★</div><blockquote>“${h(r.text)}”</blockquote><strong>${h(r.name)}</strong><small>Illustrative Google review · Not a real testimonial</small></article>`).join('')||'<p class="empty-state">Reviews will appear here.</p>';
  q('#address-card').innerHTML=`${icon('pin')}<div class="eyebrow">SAMPLE LOCATION</div><h3>${h(state.address.title)}</h3><p>${h(state.address.text)}</p><p>${h(state.address.hours)}</p><a class="text-link" href="https://maps.google.com/?q=Koregaon+Park+Pune" target="_blank" rel="noopener">Open sample map ↗</a>`;
  q('#custom-sections').innerHTML=state.cards.filter(c=>!removed('card',c.id)&&state.visibility[c.id]!==false).map(c=>`<article class="custom-card" id="${h(c.id)}"><div class="eyebrow">${h(c.category||'FROM SWASTHYAM')}</div><h3>${h(c.title)}</h3><p>${h(c.text)}</p></article>`).join('');
  renderDoctorFront();
  if(role!=='patient')q('#site-footer').hidden=true;
  renderNav();
}

function setRole(next){
  if(!['patient','doctor','admin'].includes(next))return;
  if(connected&&next!=='patient'&&identity?.role!==next)return;
  clearUploadPreview();
  role=next;panel='records';selectedPatient=null;selectedVisit=null;search='';q('#global-search').value='';q('#search-results').innerHTML='';
  qa('[data-role]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.role===role)));
  q('#public-page').hidden=role!=='patient';q('#workspace').hidden=role==='patient';window.scrollTo({top:0,behavior:'instant'});
  document.body.dataset.role=role;q('#site-footer').hidden=role!=='patient'||removed('section','site-footer')||state.visibility['site-footer']===false;renderNav();
  q('.search-hub').hidden=role==='patient';
  q('#global-search').placeholder='Search patient name or phone number';
  q('label[for="global-search"]').textContent=q('#global-search').placeholder;
  q('#search-caption').textContent=role==='patient'?'':`${role==='admin'?'Admin':'Doctor'} workspace · Find a patient, continue their care`;
  if(role!=='patient')renderWorkspace();
  if(connected)renderClinicToolbar();
}
qa('[data-role]').forEach(b=>b.addEventListener('click',()=>setRole(b.dataset.role)));
q('#global-search-form').addEventListener('submit',e=>{e.preventDefault();runSearch();});
q('#global-search').addEventListener('input',runSearch);
async function runSearch(){
  search=q('#global-search').value.trim();
  if(role==='patient')return;
  if(connected){
    const request=++searchGeneration, generation=sessionGeneration;
    selectedPatient=null;
    try{
      const patients=await clinic.paged('search_patients',{query:search});
      if(request!==searchGeneration||generation!==sessionGeneration)return;
      state.patients=patients;
      panel='records';renderWorkspace();
    }catch(error){clinicError(error);}
    return;
  }
  selectedPatient=null;if(panel==='records')renderRecords();else{panel='records';renderWorkspace();}
}

function openBooking(interest,symptoms='',prefill={}){
  if(connected&&!identity){openClinicLogin(()=>openBooking(interest,symptoms,prefill),'','booking');return;}
  if(q('#detail-dialog').open)q('#detail-dialog').close();if(booking.open)return;window.setMenu?.(false);
  draft={date:currentWeek().find(d=>!d.past&&!onLeave(d.key,state.leaves))?.key||currentWeek().find(d=>!d.past)?.key,time:'',phone:'',name:'',symptoms,interest:interest||'Ayurvedic consultation',step:1,mode:'clinic',channel:'sms',email:'',age:'',gender:'',city:'',duration:'',history:'',allergies:'',visitType:'first',consent:false,staff:role!=='patient',...prefill};otp=null;
  if(connected){
    draft.staff=identity.role!=='patient';
    draft.patientId=prefill.patientId||null;
    slotAvailability.clear();
  }
  renderBooking();modal(booking);
  if(connected)refreshClinicAvailability();
}
window.SwasthyamDemo={openBooking,openPatientLogin,connected,isRemoved:removed,doctorProfile:()=>({...state.doctor,image:photoSrc(state.photos.find(p=>p.id===state.doctor.photo))||'assets/doctor-man.jpg'}),isHidden:(kind,id)=>state.visibility[`${kind}:${id}`]===false};
const available=(date,time)=>connected?slotAvailability.get(`${date} ${time}`)===true:clinicSlotAvailable(date,time,state,new Date(),role);
function bookingHead(){return `<button class="dialog-close" data-action="cancel-booking" aria-label="Close booking">×</button><div class="eyebrow">${draft.staff?'DOCTOR’S APPOINTMENT DESK':'YOUR FIRST STEP TO FEELING WELL'}</div><h2 id="flow-title">${draft.staff?'Register an appointment.':'Your care. Your time.'}</h2><div class="booking-steps">${['Time & contact','Patient details',draft.staff||connected?'Confirm booking':'Verify OTP'].map((l,i)=>`<span class="${draft.step===i+1?'current':''}"><i>${i+1}</i>${l}</span>`).join('')}</div><div class="demo-notice">${connected?'Supabase trial · Fictional details only. Messages and payments are disabled.':'Demo · No messages, charges or live appointments. Use sample details.'}</div>`;}
function rememberBooking(){
  const form=q('form',booking);if(!form)return;
  for(const key of ['phone','mode','channel','name','email','age','gender','city','symptoms','duration','history','allergies','visitType'])if(form.elements[key])draft[key]=form.elements[key].value.trim();
  if(form.elements.consent)draft.consent=form.elements.consent.checked;
}
function renderBooking(){
  const preserveScroll=booking.open&&renderedStep===draft.step;
  const scrollTop=preserveScroll?booking.scrollTop:0;
  const active=preserveScroll&&booking.contains(document.activeElement)?document.activeElement:null;
  const focusAction=active?.dataset?.action,focusId=active?.dataset?.id,focusName=active?.name,focusValue=active?.type==='radio'?active.value:undefined;
  let selStart=null,selEnd=null;
  if(active?.tagName==='INPUT'||active?.tagName==='TEXTAREA')try{selStart=active.selectionStart;selEnd=active.selectionEnd;}catch{}
  let html=bookingHead();const week=currentWeek();
  if(draft.step===1){
    html+=`<form id="slot-form"><fieldset class="mode-choice"><legend>Consultation type</legend><label><input type="radio" name="mode" value="clinic" checked> In-clinic <small>₹500 · Pay at clinic</small></label><label class="mode-disabled"><input type="radio" name="mode" value="video" disabled> Video consultation <small>Coming soon · opens together with online advance payment</small></label></fieldset>${draft.staff?`<div class="calendar-top"><strong>Choose the date</strong><span>IST · up to ${STAFF_HORIZON_DAYS} days ahead</span></div><div class="followup-quick" role="group" aria-label="Quick follow-up dates">${btn('followup-in','Today','type="button" data-id="0"','small-link')}${FOLLOWUP_DAYS.map(n=>btn('followup-in',`In ${n} days`,`type="button" data-id="${n}"`,'small-link')).join('')}</div><label>Appointment date<input type="date" name="date" data-staff-date min="${indiaDate()}" max="${addDays(indiaDate(),STAFF_HORIZON_DAYS)}" value="${h(draft.date||'')}" required></label>${onLeave(draft.date,state.leaves)?'<p class="form-error" role="alert">Doctor is on leave on this date. Choose another day.</p>':''}`:`<div class="calendar-top"><strong>Choose your day</strong><span>${dateLabel(week[0].key)} — ${dateLabel(week[6].key)} · IST</span></div><div class="week-grid">${week.map(d=>`<button type="button" class="day-box ${draft.date===d.key?'selected':''}" data-action="choose-day" data-id="${d.key}" ${d.past||onLeave(d.key,state.leaves)?'disabled':''} aria-pressed="${draft.date===d.key}"><span>${d.day}</span><strong>${d.number}</strong>${onLeave(d.key,state.leaves)?'<small>Leave</small>':''}</button>`).join('')}</div>`}<div class="slot-label">Available times <small>IST · Past, booked and doctor-leave slots are unavailable.</small></div><div class="time-grid">${SLOTS.map(t=>`<button type="button" class="time-box ${draft.time===t?'selected':''}" data-action="choose-time" data-id="${t}" ${!available(draft.date,t)?'disabled':''} aria-pressed="${draft.time===t}">${timeLabel(t)}</button>`).join('')}</div><p id="slot-error" class="form-error" role="alert"></p><label for="mobile">Mobile number</label><div class="mobile-input"><span>+91</span><input id="mobile" name="phone" type="tel" inputmode="numeric" pattern="[6-9][0-9]{9}" maxlength="16" autocomplete="tel-national" placeholder="9000000000" value="${h(draft.phone)}" required data-phone></div><small id="mobile-help" class="field-help">10 digits, starting with 6–9. Country code and spaces are handled automatically.</small><label>Preferred ${draft.staff||connected?'notification':'OTP & notification'} channel<select name="channel">${CHANNELS.map(c=>`<option value="${c}" ${draft.channel===c?'selected':''}>${c==='sms'?'SMS':c==='whatsapp'?'WhatsApp':'Email'} · Demo</option>`).join('')}</select></label><button class="button primary full-width" type="submit">Continue to patient details</button></form>`;
  }else if(draft.step===2){
    html+=`<div class="selected-slot">${icon('calendar')} ${dateLabel(draft.date)} · ${timeLabel(draft.time)} · ${draft.mode==='video'?'Video · ₹700':'In-clinic · ₹500'}<span>+91 ${h(draft.phone)}</span></div><form id="patient-form" class="patient-details-form"><div class="form-grid"><label>Patient name<input name="name" autocomplete="name" placeholder="e.g. Alex Demo" minlength="2" maxlength="80" data-name value="${h(draft.name)}" required></label><label>Age in years (optional)<input name="age" type="text" inputmode="numeric" pattern="[0-9]{1,3}" maxlength="3" data-digits value="${h(draft.age)}"></label><label>Gender (optional)<select name="gender"><option value="">Not selected</option>${[['female','Female'],['male','Male'],['other','Other'],['undisclosed','Prefer not to say']].map(([v,l])=>`<option value="${v}" ${draft.gender===v?'selected':''}>${l}</option>`).join('')}</select></label><label>Visit type<select name="visitType"><option value="first">First visit</option><option value="followup" ${draft.visitType==='followup'?'selected':''}>Follow-up</option></select></label><label>Email ${draft.mode==='video'||draft.channel==='email'?'(required)':'(optional)'}<input name="email" type="email" maxlength="160" autocomplete="email" value="${h(draft.email)}" ${draft.mode==='video'||draft.channel==='email'?'required':''} placeholder="patient@example.com"></label><label>City (optional)<input name="city" maxlength="80" data-city value="${h(draft.city)}" placeholder="City / town"></label></div><label>Describe your problem in your own words<textarea name="symptoms" rows="4" minlength="3" maxlength="1500" placeholder="What is troubling you? Include any existing diagnosis, and how it affects you." required>${h(draft.symptoms)}</textarea></label><label>How long have you had this concern? (optional)<input name="duration" maxlength="120" data-duration value="${h(draft.duration)}" placeholder="e.g. Two weeks"></label><div class="form-grid"><label>Current medicines & medical history (optional)<textarea name="history" maxlength="2000" rows="2" placeholder="Existing treatment or relevant conditions">${h(draft.history)}</textarea></label><label>Allergies (optional)<textarea name="allergies" maxlength="1000" rows="2" placeholder="Known medicine / food allergies">${h(draft.allergies)}</textarea></label></div><label class="check-row"><input type="checkbox" name="consent" required ${draft.consent?'checked':''}><span>${draft.staff?'Patient has agreed':'I agree'} to this ${connected?'trial':'demo'} booking and notification previews via ${h(draft.channel)}. Confirmed cancellations require typing <strong>delete</strong>. Fees and refund terms shown here are samples.</span></label><p id="details-error" class="form-error" role="alert"></p><div class="dialog-actions">${btn('booking-back','Back','type="button"')}<button class="button primary" type="submit">${draft.staff||connected?'Review appointment':'Generate demo OTP'}</button></div></form>`;
  }else if(draft.staff||connected){
    html+=`<div class="booking-summary"><h3>${h(draft.name)}</h3><p>+91 ${h(draft.phone)} · ${dateLabel(draft.date)} · ${timeLabel(draft.time)} IST</p><p>In-clinic consultation · ₹500 · Pay at clinic</p><p>${h(draft.symptoms)}</p><p>A notification preview will be added to the Notifications panel. No message will be sent.</p></div><div class="dialog-actions">${btn('booking-back','Edit details')}${btn('staff-confirm-booking',connected?'Confirm trial booking':'Register demo appointment','','button primary')}</div>`;
  }else{
    html+=`<div class="selected-slot">${icon('calendar')} ${dateLabel(draft.date)} · ${timeLabel(draft.time)}</div><p class="otp-intro">${draft.channel==='email'?'Email':draft.channel==='whatsapp'?'WhatsApp':'SMS'} OTP for <strong>${h(draft.channel==='email'?draft.email:'+91 '+draft.phone)}</strong>.</p><div class="demo-code">Demo OTP <strong>${otp}</strong><small>Provider not connected. Code is shown here, not delivered. Valid for 5 minutes.</small></div><form id="otp-form"><label for="otp">6-digit verification code</label><input id="otp" name="otp" class="otp-input" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required data-digits placeholder="••••••"><p id="otp-error" role="alert" class="form-error"></p><button class="button primary full-width" type="submit">Verify & create demo appointment</button></form><div class="dialog-actions">${btn('booking-back','Edit details')}${btn('resend-otp','Generate new demo code')}</div>`;
  }
  booking.innerHTML=html;
  if(connected&&draft.step===1&&state.patients.length){
    const label=q('label[for="mobile"]',booking);
    label.insertAdjacentHTML('beforebegin',`<label>Patient record<select name="patientRecord"><option value="">New patient</option>${state.patients.map(p=>`<option value="${h(p.id)}" ${p.id===draft.patientId?'selected':''}>${h(p.name)} · ${h(p.phone)}</option>`).join('')}</select></label>`);
    q('#mobile',booking).readOnly=Boolean(draft.patientId);
  }
  if(connected&&draft.step===2&&draft.patientId){
    for(const field of ['name','age','email','city'])q(`[name="${field}"]`,booking).readOnly=true;
    q('[name="gender"]',booking).disabled=true;
  }
  if(connected&&draft.step===3&&bookingBusy)q('[data-action="staff-confirm-booking"]',booking).disabled=true;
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
function generateOTP(){const values=new Uint32Array(1);crypto.getRandomValues(values);otp=String(100000+(values[0]%900000));otpExpires=Date.now()+300000;otpAttempts=0;}
function cancelBooking(force=false){if(connected&&bookingBusy&&!force){notify('Please wait while the booking is being saved.');return;}if(connected){availabilityGeneration++;slotAvailability.clear();}booking.close();draft=null;renderedStep=null;otp=null;otpExpires=0;}
booking.addEventListener('cancel',event=>{event.preventDefault();cancelBooking();});
booking.addEventListener('click',event=>{if(event.target===booking){const r=booking.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)cancelBooking();}});
function completeBooking(){
  if(connected){completeClinicBooking();return;}
  try{const visit=createAppointment(state,draft,role);queueNotification(state,visit);logAction('appointment-created',`${draft.staff?'Staff':'Patient'} registration · ${draft.mode}`);save();cancelBooking();showReceipt(visit.id);if(role!=='patient')renderWorkspace();}
  catch(error){const el=q('#otp-error')||q('#details-error')||q('#slot-error');if(el)el.textContent=error.message;notify(error.message);}
}
document.addEventListener('input',event=>{
  const el=event.target;if(el.matches('[data-phone]')){el.value=normalizePhone(el.value);el.setCustomValidity(el.value&&!validPhone(el.value)?'Use 10 digits starting with 6–9.':'');el.setAttribute('aria-invalid',String(el.value.length===10&&!validPhone(el.value)));}
  if(el.matches('[data-digits]'))el.value=el.value.replace(/\D/g,'');
  if(el.matches('[data-city]'))el.setCustomValidity(el.value&&!/^[\p{L}\p{M} .’'\-]*$/u.test(el.value)?'Use letters, spaces, dots, apostrophes or hyphens.':'');
  if(el.matches('[data-duration]'))el.setCustomValidity(el.value&&!/^[\p{L}\p{N} ,.\-\/]*$/u.test(el.value)?'Use letters, numbers and simple punctuation, e.g. 2 weeks.':'');
  if(el.matches('[data-name]')){const valid=/^[\p{L}\p{M} .’'\-]*$/u.test(el.value);el.setCustomValidity(valid?'':'Use letters, spaces, apostrophes or hyphens.');}
});
document.addEventListener('change',event=>{
  const el=event.target;if(el.matches?.('[data-staff-date]')&&draft?.staff){rememberBooking();draft.date=el.value;draft.time='';renderBooking();if(connected)refreshClinicAvailability();}
  if(connected&&draft&&el.matches?.('#slot-form [name="patientRecord"]')){
    rememberBooking();
    const patient=state.patients.find(p=>p.id===el.value);
    draft.patientId=patient?.id||null;
    for(const field of ['name','phone','email','age','gender','city'])draft[field]=patient?.[field]??'';
    renderBooking();
  }
});
document.addEventListener('submit',event=>{
  const form=event.target;
  if(form.id==='slot-form'){event.preventDefault();rememberBooking();draft.phone=normalizePhone(draft.phone);if(!validPhone(draft.phone)){q('#slot-error').textContent='Enter a valid 10-digit Indian mobile number.';return;}if(!available(draft.date,draft.time)){q('#slot-error').textContent='Please choose an available time slot.';return;}draft.step=2;renderBooking();}
  if(form.id==='patient-form'){event.preventDefault();rememberBooking();const error=validateDetails(draft);if(error){q('#details-error').textContent=error;return;}if(!draft.staff&&!connected)generateOTP();draft.step=3;renderBooking();}
  if(form.id==='otp-form'){event.preventDefault();if(Date.now()>otpExpires){q('#otp-error').textContent='This code expired. Generate a new demo code.';return;}if(otpAttempts>=5){q('#otp-error').textContent='Too many attempts. Generate a new demo code.';return;}if(form.elements.otp.value!==otp){otpAttempts++;q('#otp-error').textContent='The code does not match. Try the demo code shown above.';return;}completeBooking();}
});

function receiptHTML(visit){const p=state.patients.find(p=>p.id===visit.patientId);return `<article class="designer-receipt"><div class="receipt-top"><div class="brand">${icon('lotus')}<span>${h(state.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><span>APPOINTMENT RECEIPT</span></div><div class="receipt-heading"><small>YOUR TIME TO FEEL WELL</small><h2 id="receipt-title">${visit.status==='cancelled'?'Appointment cancelled.':'You’re on the calendar.'}</h2><p>Keep this note for your ${visit.mode==='video'?'video consultation':'visit'}.</p></div><div class="receipt-ref"><span>BOOKING ${h(visit.id.slice(0,13))}</span>${formatStatus(visit.status)}</div><div class="receipt-fields"><div><small>PATIENT</small><strong>${h(p?.name||'Patient removed')}</strong></div><div><small>WHEN</small><strong>${dateLabel(visit.date)}</strong><span>${timeLabel(visit.time)} · IST</span></div><div><small>MOBILE</small><strong>+91 ${h(p?.phone||'—')}</strong></div><div><small>VISIT</small><strong>${visit.mode==='video'?'Video consultation':'In-clinic consultation'}</strong></div></div><div class="receipt-total"><span>Sample consultation fee</span><strong>₹${Number(visit.fee).toFixed(2)}</strong></div><p class="receipt-payment">${visit.mode==='video'?(visit.payment==='demo-paid'?'Demo payment simulated · No money collected':'Payment pending · Complete demo checkout'):'Pay at clinic · No advance collected'}</p><p class="receipt-disclaimer">Notification preview available · ${connected?'Delivery providers are disabled.':h(visit.channel||'sms')+' provider not connected.'}<br>Cancel a registered appointment by typing delete. Refund rules are sample terms; no refund transaction is performed.</p><div class="barcode" aria-hidden="true"></div><p class="receipt-disclaimer">${connected?'TRIAL RECEIPT':'DEMO RECEIPT'} · NOT A PAYMENT CONFIRMATION<br>${connected?'Trial appointment is stored in Supabase. No messages, charges or video rooms are created.':'No real appointment, message, charge or video room created.'}</p></article>`;}
function showReceipt(id){const visit=state.appointments.find(v=>v.id===id);if(!visit)return;receipt.innerHTML=`<button class="dialog-close" data-action="close-receipt" aria-label="Close receipt">×</button>${receiptHTML(visit)}<div class="receipt-actions">${btn('print-receipt','Print receipt',`data-id="${h(id)}"`)}${visit.mode==='video'&&visit.status==='confirmed'?btn('demo-payment',visit.payment==='demo-paid'?'View video session':'Demo video checkout',`data-id="${h(id)}"`,'button primary'):''}${(connected?visit.status==='confirmed':visit.status!=='cancelled')?btn('cancel-visit','Cancel appointment',`data-id="${h(id)}"`,'button danger-outline'):''}${btn('close-receipt','Done','','button primary')}</div>`;modal(receipt);}
function showPayment(id){const v=state.appointments.find(v=>v.id===id);if(!v||v.status==='cancelled'||v.mode!=='video')return;window.showDetail(`<div class="detail-body payment-preview"><div class="eyebrow">VIDEO CONSULTATION · DEMO</div><h2 id="detail-title">${v.payment==='demo-paid'?'Your video session':'Complete your demo booking'}</h2><p>${dateLabel(v.date)} · ${timeLabel(v.time)} IST</p><div class="demo-notice">Payment and video providers are not connected. No card or banking information is requested.</div>${v.payment==='demo-paid'?'<div class="video-lobby"><span>◉</span><h3>Demo payment recorded</h3><p>A secure join link will appear here once the video service is connected. No live room exists yet.</p><button class="button secondary" disabled>Join video · Unavailable in demo</button></div>':`<div class="checkout-total"><span>Video consultation · Sample fee</span><strong>₹700</strong></div><p>This button only simulates a successful payment. Closing checkout leaves payment pending. Cancelling the appointment requires the confirmation keyword.</p>${btn('complete-demo-payment','Simulate payment · No money collected',`data-id="${h(id)}"`,'button primary')}`}</div>`);}

function printHTML(html){q('#print-root').innerHTML=html;q('#print-root').setAttribute('aria-hidden','false');window.print();}
window.addEventListener('afterprint',()=>{q('#print-root').innerHTML='';q('#print-root').setAttribute('aria-hidden','true');});

function renderWorkspace(){
  clearUploadPreview();
  const tabs=[['records','Patient records'],['appointments','Appointments'],['letterpad','Letterpad'],['site','Site controls'],['leave','Doctor leave'],['notifications','Notifications'],...(role!=='patient'?[['content','Content studio'],['trash','Deletion log'],['exports','Exports & logs'],['review-desk','Review replies']]:[])].filter(([id])=>!connected||role==='admin'||!['site','content','trash','exports','review-desk'].includes(id));
  q('#workspace').innerHTML=`<div class="workspace-heading"><div><div class="eyebrow">SWASTHYAM · ${role.toUpperCase()} WORKSPACE</div><h2>${role==='admin'?'Everything, in <em>your hands.</em>':'Welcome, Doctor.'}</h2></div><span class="staff-badge">${role==='admin'?(connected?'Admin access':'Full demo access'):'Doctor access'} · ${connected?'Supabase trial':'Browser local'}</span></div><div class="workspace-tabs" role="group" aria-label="Workspace panels">${tabs.map(([id,label])=>`<button data-action="panel" data-id="${id}" aria-pressed="${panel===id}" class="${panel===id?'active':''}">${label}${id==='trash'?` <i>${state.trash.length}</i>`:''}</button>`).join('')}</div><div id="workspace-content"></div>`;
  if(panel==='leave')renderLeave();if(panel==='notifications')renderNotifications();if(panel==='exports'&&role!=='patient')renderExports();if(panel==='review-desk'&&role!=='patient')renderReviewDesk();
  if(panel==='records')renderRecords();if(panel==='appointments')renderAppointments();if(panel==='letterpad')renderLetterpad();if(panel==='site')renderSiteControls();if(panel==='content'&&role!=='patient')renderContent();if(panel==='trash'&&role!=='patient')renderTrash();
}
function renderRecords(){
  const patients=patientsMatching(state.patients,search);
  const p=state.patients.find(p=>p.id===selectedPatient);
  if(!p){q('#workspace-content').innerHTML=`<div class="stat-strip"><div><strong>${state.patients.length}</strong><span>${connected?'Trial patients':'Demo patients'}</span></div><div><strong>${state.appointments.filter(a=>a.status==='confirmed').length}</strong><span>Active appointments</span></div><div><strong>${state.appointments.filter(a=>a.date===indiaDate()&&a.status!=='cancelled').length}</strong><span>Today’s visits</span></div></div><div class="panel-heading"><h3>${search?'Search results':'Your patients'}</h3><span>${patients.length} patient${patients.length===1?'':'s'} · ${connected?'Supabase trial':'Sample records'}</span></div><div class="patient-list">${patients.map(p=>{const visits=state.appointments.filter(a=>a.patientId===p.id);return `<button class="patient-row" data-action="patient" data-id="${h(p.id)}"><span class="avatar">${h(p.name.split(' ').map(n=>n[0]).slice(0,2).join(''))}</span><span><strong>${h(p.name)}</strong><small>+91 ${h(p.phone)} · ${h(p.symptoms)}</small></span><span class="visit-count">${visits.length} visit${visits.length===1?'':'s'} ↗</span></button>`;}).join('')||'<div class="empty-state">No matching patients. Try a name or phone number.</div>'}</div>`;return;}
  const visits=state.appointments.filter(a=>a.patientId===p.id).sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time));
  const visit=visits.find(v=>v.id===selectedVisit)||visits[0];selectedVisit=visit?.id;
  q('#workspace-content').innerHTML=`<div class="patient-heading"><div>${btn('all-patients','← All patients','','small-link')}<h3>${h(p.name)}</h3><p>+91 ${h(p.phone)}</p></div><div class="dialog-actions">${btn('patient-note','New letterpad',`data-id="${h(p.id)}"`)}${FOLLOWUP_DAYS.map(n=>btn('followup',`Follow-up in ${n} days`,`data-id="${h(p.id)}" data-days="${n}"`,'button secondary followup-btn')).join('')}${btn('patient-prescriptions',`Prescriptions (${state.prescriptions.filter(rx=>rx.patientId===p.id).length})`,`data-id="${h(p.id)}"`)}${!connected||role==='admin'?btn('remove-patient','Remove patient',`data-id="${h(p.id)}"`,'button danger-outline'):''}</div></div><div class="tickets-layout"><aside class="ticket-stack">${visits.map((v,i)=>`<button class="visit-ticket ${v.id===visit?.id?'selected':''}" data-action="visit" data-id="${h(v.id)}"><span class="ticket-top"><b>SWASTHYAM</b>${formatStatus(v.status)}</span><small>VISIT ${String(visits.length-i).padStart(2,'0')} · ${h(v.id.slice(0,13))}</small><strong>${dateLabel(v.date)}</strong><span>${timeLabel(v.time)} · IST</span><div class="ticket-tear"></div><span class="ticket-bottom">+91 ${h(p.phone)} <i>↗</i></span></button>`).join('')||'<p class="empty-state">No visits yet.</p>'}</aside><div class="visit-detail">${visit?visitHTML(p,visit):'<p>No visit selected.</p>'}</div></div>`;
}
function intakeHTML(patient,v){return `<div class="intake-summary"><div><small>CONTACT</small><strong>+91 ${h(patient.phone)}</strong><span>${h(patient.email||'Email not recorded')}</span></div><div><small>ABOUT PATIENT</small><strong>${patient.age!=null&&patient.age!==''?h(patient.age)+' years':'Age not recorded'} · ${h(patient.gender||'Gender not recorded')}</strong><span>${h(patient.city||'City not recorded')}</span></div><div><small>CONSULTATION</small><strong>${v.mode==='video'?'Video consultation':'In-clinic consultation'}</strong><span>${v.concern?h(v.concern)+' · ':''}${v.visitType==='followup'?'Follow-up':'First visit'}</span></div><div><small>DURATION</small><strong>${h(v.duration||'Not recorded')}</strong></div><div><small>HISTORY & CURRENT MEDICINES</small><p>${h(v.history||'Not recorded')}</p></div><div><small>ALLERGIES</small><p>${h(v.allergies||'Not recorded')}</p></div></div>`;}
function visitHTML(patient,v){return `<div class="panel-heading"><div><div class="eyebrow">PATIENT VISIT RECORD</div><h3>${dateLabel(v.date)}</h3></div>${formatStatus(v.status)}</div>${intakeHTML(patient,v)}<div class="record-label">Symptoms</div><p class="record-value">${h(v.symptoms)}</p><form id="prescription-form" data-id="${h(v.id)}"><label>Medicines prescribed<textarea name="medicines" rows="4" maxlength="4000">${h(v.medicines)}</textarea></label><label>Consultation notes<textarea name="notes" rows="3" maxlength="4000">${h(v.notes)}</textarea></label><small class="field-help">Demo records only. Sample medication text is not clinical guidance.</small><div class="dialog-actions"><button type="submit" class="button primary">Save record ${icon('check')}</button>${btn('print-visit','Print record',`type="button" data-id="${h(v.id)}"`)}${btn('receipt','Receipt',`type="button" data-id="${h(v.id)}"`)}${connected&&v.status==='confirmed'?btn('complete-visit','Complete visit',`type="button" data-id="${h(v.id)}"`):''}</div></form>${(connected?v.status==='confirmed':v.status!=='cancelled')?btn('cancel-visit','Cancel this appointment',`data-id="${h(v.id)}"`,'small-link danger-text'):''}`;}
function renderLetterpad(){
  const id=selectedPatient||'general',p=state.patients.find(p=>p.id===id);padDraft=freshLetterpad(selectedPatient);const note=padDraft;
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">YOUR DIGITAL HOSPITAL LETTERPAD</div><h3>One sheet. Every thought.</h3><p>A fresh sheet each time. Choose a patient and Save to keep a prescription.</p></div><div>${btn('save-note','Save prescription','','button primary')}${btn('print-note','Print letterpad')}${btn('clear-note','Clear letterpad','','button danger-outline')}</div></div><div class="save-patient-row"><label for="save-patient">Save to patient</label><select id="save-patient"><option value="">Choose a patient</option>${state.patients.map(patient=>`<option value="${h(patient.id)}" ${patient.id===selectedPatient?'selected':''}>${h(patient.name)} · ${h(patient.phone)}</option>`).join('')}</select><span>Unsaved work is discarded when you leave this sheet.</span></div><div class="letterpad"><div class="hospital-letterhead"><div class="brand">${icon('lotus')}<span>${h(state.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><div class="hospital-letterhead-details"><strong>CONSULTATION LETTERPAD</strong><span>${h(state.doctor.name)} · ${h(state.doctor.credentials)}</span><span>${h(state.address.text)} · Sample address</span></div></div><div class="patient-letterline"><span>Patient: <b>${p?h(p.name):'________________________'}</b></span><span>Date: <b>${dateLabel(indiaDate())}</b></span></div><div class="patient-letterline small"><span>Phone: ${p?h(p.phone):'General notes'}</span><span>DEMO · NOT A SIGNED PRESCRIPTION</span></div><div class="drawing-toolbar"><div class="writing-mode" role="group" aria-label="Letterpad writing tool">${btn('note-mode','T  Type','data-id="text" aria-pressed="true"','tool-button')}${btn('note-mode','✎  Pen / Stylus','data-id="pen" aria-pressed="false"','tool-button')}${btn('note-mode','⌫  Eraser','data-id="eraser" aria-pressed="false"','tool-button')}${btn('note-mode','▱  Ruler','data-id="ruler" aria-pressed="false"','tool-button')}</div><label>Ink <input id="pen-colour" type="color" value="#244c3a"></label><label>Width <select id="pen-width"><option value="2">Fine</option><option value="4" selected>Medium</option><option value="7">Bold</option></select></label></div><div class="letterpad-writing" data-mode="text"><label for="letterpad-text" class="sr-only">Letterpad text</label><textarea id="letterpad-text" maxlength="8000" placeholder="Start typing here. Select Pen / Stylus to write anywhere on this same sheet…">${h(note.text)}</textarea><canvas id="letterpad-canvas" width="1200" height="900" aria-label="Handwriting on the same letterpad. Choose Pen / Stylus to draw; choose Type for keyboard entry."></canvas></div><div class="letterpad-signature"><span>Care, with a personal touch.</span><span>Doctor’s signature __________________</span></div><div class="note-saved" id="note-saved" role="status">New sheet · Not saved. Click Save prescription to keep it.</div></div>`;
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
function saveLetterpad(){
  if(connected){saveClinicLetterpad();return;}
  if(!can(role,'prescriptions')||!padDraft)return;
  if(!padDraft.dirty&&padDraft.savedId){notify('This version is already saved.');return;}
  try{
    const patient=state.patients.find(p=>p.id===q('#save-patient').value);
    const rx=snapshotPrescription(padDraft,patient,{hospital:state.hospital,address:state.address,doctor:state.doctor,visitId:state.appointments.some(a=>a.id===selectedVisit&&a.patientId===patient.id)?selectedVisit:null});
    state.prescriptions.unshift(rx);const persisted=save();padDraft.savedId=rx.id;padDraft.dirty=false;
    q('#note-saved').textContent=`Prescription ${persisted?'saved':'kept in this tab only'} for ${patient.name} · ${new Date(rx.savedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST`;
    notify(persisted?'Prescription saved. Find it in the patient’s Prescriptions.':'Prescription is available in this tab only; browser storage could not save it.');
  }catch(error){notify(error.message);}
}
function renderPrescriptions(patientId){
  const patient=state.patients.find(p=>p.id===patientId),sheets=state.prescriptions.filter(rx=>rx.patientId===patientId);
  if(!patient)return;
  window.showDetail(`<div class="detail-body"><div class="eyebrow">PATIENT PRESCRIPTIONS</div><h2 id="detail-title">${h(patient.name)}</h2><p>${h(patient.phone)} · ${sheets.length} saved sheet${sheets.length===1?'':'s'}</p><div class="saved-prescriptions">${sheets.map(rx=>`<article class="saved-prescription"><div><strong>${h(new Date(rx.savedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))} IST</strong><small>${h(rx.id)}${rx.visitId?` · ${h(rx.visitId)}`:''}</small><p>${h(rx.text.slice(0,130)||'Handwritten prescription')}${rx.text.length>130?'…':''}</p></div>${btn('view-prescription','Open',`data-id="${h(rx.id)}"`)}</article>`).join('')||'<p class="empty-state">No saved prescriptions yet. Open a new letterpad, choose this patient, and Save.</p>'}</div></div>`);
}
function prescriptionHTML(rx,image){
  return `<article class="print-letter"><div class="hospital-letterhead"><div class="brand">${icon('lotus')}<span>${h(rx.hospital.toUpperCase())}<small>AYURVEDIC HOSPITAL</small></span></div><div class="hospital-letterhead-details"><strong>CONSULTATION LETTERPAD</strong><span>${h(rx.doctor?.name||'Doctor details not recorded')} · ${h(rx.doctor?.credentials||'')}</span><span>${h(rx.address.text)} · Sample address</span><span>${dateLabel(rx.date)}</span></div></div><div class="patient-letterline"><span>Patient: <b>${h(rx.patientName)}</b></span><span>${h(rx.patientPhone||'Phone not recorded')}</span></div><div class="print-writing"><img class="print-drawing" src="${image}" alt="Handwritten prescription"><p class="preserve-lines">${h(rx.text)}</p></div><div class="letterpad-signature"><span>Care, with a personal touch.</span><span>Doctor’s signature __________________</span></div><p class="receipt-disclaimer">${connected?'SUPABASE TRIAL':'BROWSER-LOCAL DEMO'} · NOT A SIGNED PRESCRIPTION</p></article>`;
}
function prescriptionImage(rx){if(prescriptionImages.has(rx.id))return prescriptionImages.get(rx.id);const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=900;paintNote(canvas,rx.strokes);const image=canvas.toDataURL();prescriptionImages.set(rx.id,image);return image;}
function showPrescription(id){
  const rx=state.prescriptions.find(rx=>rx.id===id);if(!rx)return;
  q('#detail-content').innerHTML=`<div class="detail-body"><div class="panel-heading"><h2 id="detail-title">Saved prescription</h2><div>${btn('patient-prescriptions','← All saved',`data-id="${h(rx.patientId)}"`)}${btn('print-prescription','Print',`data-id="${h(id)}"`)}</div></div><div class="saved-sheet">${prescriptionHTML(rx,prescriptionImage(rx))}</div></div>`;
  q('#detail-dialog').scrollTop=0;
}

function renderAppointments(){
  const visits=[...state.appointments].sort((a,b)=>b.date.localeCompare(a.date)||a.time.localeCompare(b.time));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">YOUR APPOINTMENT DESK</div><h3>Every visit, at a glance.</h3><p>Bookings include notification previews. ${connected?'Supabase trial appointments.':'Browser-local demo appointments.'} Open a patient to review visit tickets and notes.</p></div>${btn('book',connected?'New trial appointment':'New demo appointment','','button primary')}</div><div class="appointment-desk">${visits.map(v=>{const p=state.patients.find(p=>p.id===v.patientId);return `<article class="appointment-row"><div class="appointment-date"><strong>${new Date(`${v.date}T12:00:00Z`).getUTCDate()}</strong><span>${new Date(`${v.date}T12:00:00Z`).toLocaleDateString('en-IN',{timeZone:'UTC',month:'short'})}</span></div><div><strong>${h(p?.name||'Patient removed')}</strong><small>${h(p?.phone||'Patient removed')} · ${timeLabel(v.time)} IST · ${dateLabel(v.date)}</small></div>${onLeave(v.date,state.leaves)&&v.status==='confirmed'?'<span class="leave-warning">Doctor on leave · Reschedule</span>':''}${formatStatus(v.status)}<div class="appointment-tools">${btn('patient','View patient',`data-id="${h(v.patientId)}"`,'small-link')}${btn('receipt','Receipt',`data-id="${h(v.id)}"`,'small-link')}${v.mode==='video'?btn('demo-payment','Video session',`data-id="${h(v.id)}"`,'small-link'):''}${(connected?v.status==='confirmed':v.status!=='cancelled')?btn('cancel-visit','Cancel',`data-id="${h(v.id)}"`,'small-link danger-text'):''}</div></article>`;}).join('')||'<p class="empty-state">No appointments yet.</p>'}</div>`;
}
function adminVisibilityControls(){
  const toggle=(id,label,description)=>`<label class="toggle-card"><span><strong>${h(label)}</strong><small>${h(description)}</small></span><input type="checkbox" data-visibility="${h(id)}" data-control-label="${h(label)}" ${state.visibility[id]!==false?'checked':''}><span class="switch-track" aria-hidden="true"></span></label>`;
  const cards=[...qa('.treatment-card')].map((el,i)=>({id:`treatment-${i}`,title:q('h3',el).textContent})).concat([...qa('#journal-grid>article')].map((el,i)=>({id:`journal-${i}`,title:q('h3',el).textContent})),[...qa('.faq-list>details')].map((el,i)=>({id:`faq-${i}`,title:q('summary',el).textContent.replace('+','')})));
  return `<details class="manager-group"><summary>Navigation visibility · ${state.navigation.length} links</summary><div class="visibility-grid nested-controls">${state.navigation.filter(n=>!removed('nav',n.id)).map(n=>toggle(`nav:${n.id}`,n.label,'Show or hide this website navigation link.')).join('')}</div></details><details class="manager-group"><summary>Individual card & FAQ visibility</summary><div class="visibility-grid nested-controls">${cards.filter(c=>!removed('content',c.id)).map(c=>toggle(`content:${c.id}`,c.title,'Temporarily show or hide this item.')).join('')}${state.cards.filter(c=>!removed('card',c.id)).map(c=>toggle(c.id,c.title,'Custom content card')).join('')}</div></details>`;
}
function renderSiteControls(){
  q('#workspace-content').innerHTML=`${photoUploadForm()}${role!=='patient'?doctorSettingsForm():''}<div class="panel-heading"><div><div class="eyebrow">MAKE YOUR SITE YOUR OWN</div><h3>What visitors can see.</h3><p>${connected?'Visibility changes apply to the public trial website.':'Visibility changes take effect in the Patient view on this browser.'}</p></div></div><div class="visibility-grid">${(role!=='patient'?state.sections.map(s=>[s.id,s.title,'Show or hide this section and its website links.']):[['approach','About Us','Also controls the original Our story link.'],['photos','Photos','Temporarily hide the photo gallery and its navigation link.']]).map(([id,title,desc])=>`<label class="toggle-card"><span><strong>${title}</strong><small>${desc}</small>${removed('section',id)?'<small>Section is in deletion log. Restore it first.</small>':''}</span><input type="checkbox" data-visibility="${id}" data-control-label="${h(title)}" ${state.visibility[id]!==false?'checked':''} ${removed('section',id)?'disabled':''}><span class="switch-track" aria-hidden="true"></span></label>`).join('')}</div>${role!=='patient'?adminVisibilityControls():''}<div class="panel-heading"><div><h3>Photo library</h3><p>Removing a photo removes its appearances across this demo site.</p></div></div><div class="manage-photos">${state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<article><img src="${h(photoSrc(p))}" alt="${h(p.title)}"><div><strong>${h(p.title)}</strong>${btn('remove-photo','Remove',`data-id="${p.id}"`,'small-link danger-text')}</div></article>`).join('')||'<p class="empty-state">No photos remain. Admin can restore them from the deletion log.</p>'}</div>${role!=='patient'?`<div class="panel-heading"><h3>Hospital identity & address</h3></div><form id="settings-form" class="editor-form"><label>Hospital name<input name="hospital" maxlength="40" value="${h(state.hospital)}" required></label><label>Address heading<input name="title" maxlength="100" value="${h(state.address.title)}" required></label><label>Sample address<textarea name="address" maxlength="500" required>${h(state.address.text)}</textarea></label><label>Visiting hours<input name="hours" maxlength="120" value="${h(state.address.hours)}" required></label><label>Google reviews link (optional, https only)<input name="reviewsUrl" type="url" maxlength="300" pattern="https://.*" value="${h(state.address.reviewsUrl||'')}" placeholder="https://g.page/r/…"></label><button class="button primary" type="submit">Save details</button></form>`:''}`;
}
function renderContent(){
  const builtins=[...qa('.treatment-card')].map((el,i)=>({id:`treatment-${i}`,title:q('h3',el).textContent})).concat([...qa('#journal-grid>article')].map((el,i)=>({id:`journal-${i}`,title:q('h3',el).textContent})),[...qa('.faq-list>details')].map((el,i)=>({id:`faq-${i}`,title:q('summary',el).textContent.replace('+','')})));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · CONTENT STUDIO</div><h3>A living, editable website.</h3><p>${connected?'Manage public sections, cards, links, photos and illustrative review cards. Archived items can be restored from the deletion log.':'Remove sections, individual cards, reviews, navigation, and photos. All removals enter the deletion log.'}</p></div></div><div class="content-columns"><div><h4>Add a content card</h4><form id="card-form" class="editor-form"><label>Title<input name="title" maxlength="100" required></label><label>Category<input name="category" maxlength="60" placeholder="e.g. Clinic updates"></label><label>Content<textarea name="text" maxlength="2000" required></textarea></label><button class="button primary" type="submit">Add card</button></form></div><div><h4>Add a navigation link</h4><form id="nav-form" class="editor-form"><label>Link label<input name="label" maxlength="40" required></label><label>Destination<select name="target">${state.sections.filter(s=>!removed('section',s.id)).map(s=>`<option value="${s.id}">${h(s.title)}</option>`).join('')}${state.cards.filter(c=>!removed('card',c.id)).map(c=>`<option value="${h(c.id)}">${h(c.title)}</option>`).join('')}<option value="booking">Book an appointment</option></select></label><p class="field-help">Extra links automatically enter the More menu when the navbar fills.</p><button class="button primary" type="submit">Add navigation link</button></form></div></div><details class="manager-group" open><summary>Page sections</summary>${state.sections.filter(s=>!removed('section',s.id)).map(s=>manageRow(s.title,'remove-section',s.id)).join('')}</details><details class="manager-group"><summary>Existing cards & FAQs</summary>${builtins.filter(c=>!removed('content',c.id)).map(c=>manageRow(c.title,'remove-content',c.id)).join('')}</details><details class="manager-group"><summary>Navigation links</summary>${state.navigation.filter(n=>!removed('nav',n.id)).map(n=>manageRow(n.label,'remove-nav',n.id)).join('')}</details><details class="manager-group"><summary>Added content cards</summary>${state.cards.filter(c=>!removed('card',c.id)).map(c=>`<div class="manage-row"><span>${h(c.title)}</span><div>${btn('edit-card','Edit',`data-id="${h(c.id)}"`,'small-link')}${btn('remove-card','Remove',`data-id="${h(c.id)}"`,'small-link danger-text')}</div></div>`).join('')||'<p>No custom cards yet.</p>'}</details><details class="manager-group"><summary>Review cards</summary>${state.reviews.map(r=>manageRow(r.name,'remove-review',r.id)).join('')}<form id="review-form" class="editor-form"><label>Sample reviewer name<input name="name" maxlength="70" required></label><label>Review text<textarea name="text" maxlength="1000" required></textarea></label><p class="field-help">All cards remain labelled as samples until a Google Reviews integration is connected.</p><button class="button primary">Add sample review</button></form></details>`;
}
function manageRow(label,action,id){return `<div class="manage-row"><span>${h(label)}</span>${btn(action,'Remove',`data-id="${h(id)}"`,'small-link danger-text')}</div>`;}
function renderTrash(){q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">DOCTOR & ADMIN · DELETION LOG</div><h3>A second chance for deleted items.</h3><p>Removals are recorded here with time and role. Medical records are kept for 4 years (OPD visits) up to 7 years overall before permanent deletion.</p></div>${btn('export-trash','Export deletion log (archive)','','button primary')}</div><div class="trash-list">${state.trash.map(e=>`<article class="trash-row"><div><span class="trash-kind">${h(e.kind)}</span><strong>${h(trashLabel(e))}</strong><small>Removed by ${h(e.actor)} · ${new Date(e.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST · Retain until ${h(e.retainUntil||'—')}</small></div><div>${btn('restore','Restore',`data-id="${h(e.id)}"`)}${connected?'':btn('purge','Delete permanently',`data-id="${h(e.id)}"`,'button danger-outline')}</div></article>`).join('')||'<div class="empty-state">Nothing in the deletion log. Removed items will appear here.</div>'}</div>`;}
function trashLabel(e){return e.payload.label||e.payload.patient?.name||e.payload.item?.label||e.payload.item?.title||e.payload.item?.name||state.sections.find(s=>s.id===e.target)?.title||state.photos.find(p=>p.id===e.target)?.title||e.target;}

document.addEventListener('change',event=>{const el=event.target;if(el.matches('[data-visibility]')&&can(role,'visibility')){state.visibility[el.dataset.visibility]=el.checked;save();renderPublic();notify(`${el.dataset.controlLabel||'Content'} ${el.checked?'shown':'hidden'} in Patient view.`);}});
document.addEventListener('submit',event=>{
  const form=event.target,id=form.id;
  if(id==='prescription-form'){event.preventDefault();if(!can(role,'prescriptions'))return;const visit=state.appointments.find(v=>v.id===form.dataset.id);if(!visit)return;visit.medicines=form.elements.medicines.value;visit.notes=form.elements.notes.value;save();notify('Visit record saved in this browser.');}
  if(['settings-form','card-form','nav-form','review-form','edit-card-form'].includes(id)){
    event.preventDefault();if(role==='patient')return;const data=Object.fromEntries(new FormData(form));
    if(Object.values(data).some(v=>typeof v==='string'&&!v.trim()) && !['card-form'].includes(id)){notify('Please complete each field.');return;}
    if(id==='settings-form'){state.hospital=data.hospital.trim();state.address={title:data.title.trim(),text:data.address.trim(),hours:data.hours.trim(),reviewsUrl:(data.reviewsUrl||'').trim()};}
    if(id==='card-form'){if(!data.title.trim()||!data.text.trim())return;state.cards.push({id:uid('card'),title:data.title.trim(),text:data.text.trim(),category:data.category.trim()});}
    if(id==='nav-form')state.navigation.push({id:uid('nav'),label:data.label.trim(),target:data.target,custom:true});
    if(id==='review-form')state.reviews.push({id:uid('review'),name:`${data.name.trim()} · Sample`,text:data.text.trim()});
    if(id==='edit-card-form'){const card=state.cards.find(c=>c.id===form.dataset.id);if(card){card.title=data.title;card.text=data.text;}q('#detail-dialog').close();}
    save();renderPublic();renderWorkspace();notify('Content updated in this browser.');
  }
});


let plogin=null;
function openPatientLogin(){if(connected){if(identity?.role==='patient')showClinicAppointments();else openClinicLogin(()=>{if(identity?.role==='patient')showClinicAppointments();else setRole(identity?.role);},'','appointments');return;}plogin={step:'phone',phone:'',otp:'',expires:0,attempts:0};renderPatientLogin();}
function renderPatientLogin(error=''){
  let body='';
  if(plogin.step==='phone')body=`<p>Enter the mobile number you used when booking. We will send a one-time code.</p><form id="plogin-phone-form" class="editor-form"><label for="plogin-phone">Mobile number</label><div class="mobile-input"><span>+91</span><input id="plogin-phone" name="phone" type="tel" inputmode="numeric" maxlength="16" placeholder="9000000000" required data-phone></div><p class="form-error" role="alert">${h(error)}</p><button class="button primary full-width">Send one-time code</button></form>`;
  else if(plogin.step==='otp')body=`<p>Code for <strong>+91 ${h(plogin.phone)}</strong>.</p><div class="demo-code">Demo OTP <strong>${plogin.otp}</strong><small>Provider not connected. Code is shown here, not delivered. Valid for 5 minutes.</small></div><form id="plogin-otp-form" class="editor-form"><label for="plogin-otp">6-digit code</label><input id="plogin-otp" name="otp" class="otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required data-digits placeholder="••••••"><p class="form-error" role="alert">${h(error)}</p><button class="button primary full-width">View my appointments</button></form>`;
  else{
    const ids=new Map(state.patients.filter(p=>normalizePhone(p.phone)===plogin.phone).map(p=>[p.id,p.name]));
    const visits=state.appointments.filter(v=>ids.has(v.patientId)).sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time));
    body=`<p>Appointments for <strong>+91 ${h(plogin.phone)}</strong>.</p><div class="plogin-list">${visits.map(v=>`<article><div><strong>${dateLabel(v.date)} · ${timeLabel(v.time)} IST</strong><small>${h(ids.get(v.patientId))} · ${v.visitType==='followup'?'Follow-up':'Consultation'}</small></div>${formatStatus(v.status)}${btn('plogin-receipt','View / cancel',`data-id="${h(v.id)}"`,'small-link')}</article>`).join('')||'<p class="empty-state">No appointments found for this number.</p>'}</div>${btn('book','Book a new appointment','','button primary')}`;
  }
  window.showDetail(`<div class="detail-body"><div class="eyebrow">PATIENT LOGIN</div><h2 id="detail-title">My appointments</h2>${body}</div>`);
}
document.addEventListener('submit',event=>{
  const form=event.target;
  if(form.id==='plogin-phone-form'){event.preventDefault();const phone=normalizePhone(form.elements.phone.value);if(!validPhone(phone)){renderPatientLogin('Enter a valid 10-digit Indian mobile number.');return;}const v=new Uint32Array(1);crypto.getRandomValues(v);Object.assign(plogin,{step:'otp',phone,otp:String(100000+(v[0]%900000)),expires:Date.now()+300000,attempts:0});renderPatientLogin();}
  if(form.id==='plogin-otp-form'){event.preventDefault();if(Date.now()>plogin.expires){plogin.step='phone';renderPatientLogin('That code expired. Request a new one.');return;}if(plogin.attempts>=5){plogin.step='phone';renderPatientLogin('Too many attempts. Request a new code.');return;}if(form.elements.otp.value!==plogin.otp){plogin.attempts++;renderPatientLogin('The code does not match. Try the demo code shown above.');return;}plogin.step='list';renderPatientLogin();}
});

document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');if(!control)return;
  const action=control.dataset.action,id=control.dataset.id;
  if(action==='keep'){finishConfirm(false);return;}
  if(action==='book'){openBooking();return;}
  if(action==='cancel-booking'){await cancelBooking();return;}
  if(action==='choose-day'){rememberBooking();draft.date=id;draft.time='';renderBooking();if(connected)refreshClinicAvailability();return;}
  if(action==='plogin-receipt'){q('#detail-dialog').close();showReceipt(id);return;}
  if(action==='choose-time'){rememberBooking();draft.time=id;renderBooking();return;}
  if(action==='followup-in'&&draft?.staff){rememberBooking();const n=Number(id),base=indiaDate();draft.date=n?followUpDate(base,n):base;draft.time='';if(n)draft.visitType='followup';renderBooking();if(connected)refreshClinicAvailability();return;}
  if(action==='followup'&&role!=='patient'){const p=state.patients.find(x=>x.id===id),days=Number(control.dataset.days);if(!p)return;openBooking('Follow-up consultation','Follow-up review',{name:p.name,phone:normalizePhone(p.phone),email:p.email||'',age:p.age??'',gender:p.gender||'',city:p.city||'',patientId:connected?p.id:undefined,visitType:'followup',date:followUpDate(indiaDate(),days),time:''});return;}
  if(action==='export-trash'&&role!=='patient'){try{const rows=exportRows(state,'deletion-log');logAction('data-export',`deletion-log · ${rows.length} rows · JSON · Clinical fields excluded · Opt-in=1 · Purpose: retention archive`);save();const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=`swasthyam-deletion-log-${indiaDate()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);notify('Deletion log exported (clinical fields excluded).');}catch(error){notify(error.message);}return;}
  if(action==='booking-back'){if(connected&&bookingBusy)return;rememberBooking();draft.step--;otp=null;renderBooking();if(connected&&draft.step===1)refreshClinicAvailability();return;}
  if(action==='staff-confirm-booking'&&((role!=='patient'&&draft?.staff)||(connected&&identity&&draft))){completeBooking();return;}
  if(action==='resend-otp'){generateOTP();renderBooking();return;}
  if(action==='close-receipt'){receipt.close();return;}
  if(action==='print-receipt'){const v=state.appointments.find(v=>v.id===id);if(v)printHTML(receiptHTML(v));return;}
  if(action==='cancel-visit'){
    const v=state.appointments.find(v=>v.id===id);if(!v)return;
    if(await askDelete('Cancel this appointment?',role==='patient'?'Type delete to cancel your appointment. Please contact the clinic if you need to rebook.':'Type delete to cancel this appointment. Doctor or Admin can restore it from the deletion log.')){softDelete(state,'appointment',id,role);v.cancellationConfirmed=1;queueNotification(state,v,'appointment-cancelled');logAction('appointment-cancelled','Keyword confirmation flag=1');save();if(receipt.open){receipt.close();showReceipt(id);}if(role!=='patient')renderWorkspace();notify(role==='patient'?'Your appointment is cancelled.':'Appointment cancelled. A record is in the deletion log.');}return;
  }
  if(action==='demo-payment'){showPayment(id);return;}
  if(action==='complete-demo-payment'){const v=state.appointments.find(v=>v.id===id);if(v?.status==='confirmed'&&v.mode==='video'){v.payment='demo-paid';logAction('demo-payment','Video fee simulated; no money collected');save();q('#detail-dialog').close();receipt.close();showReceipt(id);}return;}
  if(action==='view-photo'){const p=state.photos.find(p=>p.id===id);if(p&&!removed('photo',id))window.showDetail(`<div class="detail-image full-photo"><img src="${h(photoSrc(p))}" alt="${h(p.title)}"></div><div class="detail-body"><h2 id="detail-title">${h(p.title)}</h2><p>Placeholder photo for the Swasthyam website.</p></div>`);return;}
  if(role==='patient')return;
  if(action==='note-mode'){q('.letterpad-writing').dataset.mode=id;qa('[data-action="note-mode"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id===id)));return;}
  if(action==='panel'){if(['content','trash','exports','review-desk'].includes(id)&&role==='patient')return;panel=id;renderWorkspace();window.scrollTo({top:0,behavior:'instant'});}
  if(action==='patient'){panel='records';selectedPatient=id;selectedVisit=null;renderWorkspace();}
  if(action==='all-patients'){selectedPatient=null;renderWorkspace();}
  if(action==='visit'){selectedVisit=id;renderRecords();}
  if(action==='patient-note'){selectedPatient=id;panel='letterpad';renderWorkspace();}
  if(action==='patient-prescriptions'){renderPrescriptions(id);return;}
  if(action==='view-prescription'){showPrescription(id);return;}
  if(action==='print-prescription'){const rx=state.prescriptions.find(rx=>rx.id===id);if(rx)printHTML(prescriptionHTML(rx,prescriptionImage(rx)));return;}
  if(action==='save-note'){saveLetterpad();return;}
  if(action==='receipt')showReceipt(id);
  if(action==='print-visit'){const v=state.appointments.find(a=>a.id===id),p=state.patients.find(p=>p.id===v?.patientId);if(v&&p)printHTML(`<article class="print-letter"><div class="letterhead"><h2>${h(state.hospital)}<small>AYURVEDIC HOSPITAL · DEMO VISIT RECORD</small></h2><span>${dateLabel(v.date)} · ${timeLabel(v.time)}</span></div><h3>${h(p.name)}</h3><p>Phone ${h(p.phone)} · Visit ${h(v.id)}</p>${intakeHTML(p,v)}<h4>Symptoms</h4><p>${h(v.symptoms)}</p><h4>Medicines prescribed</h4><p class="preserve-lines">${h(v.medicines)}</p><h4>Notes</h4><p class="preserve-lines">${h(v.notes||'—')}</p><p class="receipt-disclaimer">DEMO RECORD · NOT A VALID MEDICAL PRESCRIPTION</p></article>`);}
  if(action==='print-note'){if(!padDraft)return;const p=state.patients.find(p=>p.id===padDraft.patientId);printHTML(prescriptionHTML({hospital:state.hospital,address:state.address,doctor:state.doctor,date:indiaDate(),patientName:p?.name||'General notes',patientId:p?.id||'',patientPhone:p?.phone||'',text:padDraft.text},q('#letterpad-canvas').toDataURL()));}
  if(action==='clear-note'){if(!padDraft||(!padDraft.text&&!padDraft.strokes.length)){notify('The letterpad is already empty.');return;}if(await askDelete('Clear this sheet?','Only this open draft will be cleared. Saved prescriptions will stay in the patient’s record.')){renderLetterpad();}}
  const kinds={'remove-patient':'patient','remove-photo':'photo','remove-section':'section','remove-content':'content','remove-nav':'nav','remove-card':'card','remove-review':'review'};
  if(kinds[action]){
    const kind=kinds[action];if(!can(role,({patient:'patients',photo:'photos'})[kind]||'content'))return;
    if(await askDelete(`Remove this ${kind==='nav'?'navigation link':kind}?`)){softDelete(state,kind,id,role);logAction('item-removed',`${kind} · Confirmation flag=1`);if(kind==='patient'&&selectedPatient===id)selectedPatient=null;save();renderPublic();renderWorkspace();notify('Removed. Admin can restore it from the deletion log.');}
  }
  if(action==='restore'&&role!=='patient'){try{restoreEntry(state,id);logAction('item-restored','Archived item restored');save();renderPublic();renderWorkspace();notify('Item restored.');}catch(error){notify(error.message);}}
  if(action==='purge'&&role!=='patient'){const entry=state.trash.find(e=>e.id===id);const early=entry?.retainUntil&&entry.retainUntil>indiaDate();if(await askDelete('Delete permanently?',(early?`Retention period runs until ${entry.retainUntil}. Export the deletion log first if you need an archive. `:'')+'This removes the archived copy from this browser. It cannot be restored afterwards. Type delete to continue.')){state.trash=state.trash.filter(e=>e.id!==id);logAction('item-purged','Archived copy permanently removed · Confirmation flag=1');save();renderWorkspace();notify('Archived item permanently deleted.');}}
  if(action==='edit-card'&&role!=='patient'){const card=state.cards.find(c=>c.id===id);if(card)window.showDetail(`<div class="detail-body"><h2 id="detail-title">Edit content card</h2><form id="edit-card-form" data-id="${h(id)}" class="editor-form"><label>Title<input name="title" maxlength="100" value="${h(card.title)}" required></label><label>Content<textarea name="text" maxlength="2000" required>${h(card.text)}</textarea></label><button class="button primary">Save card</button></form></div>`);}
});

// Refresh the calendar across midnight/week boundaries, including a tab left open.
let renderedWeek=currentWeek()[0].key;
function refreshCalendar(){const key=currentWeek()[0].key;if(draft&&draft.step===1){rememberBooking();if(key!==renderedWeek){draft.date=currentWeek().find(d=>!d.past)?.key;draft.time='';}renderBooking();if(connected)refreshClinicAvailability();}renderedWeek=key;}
setInterval(refreshCalendar,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCalendar();});
setInterval(()=>{if(role!=='patient'||document.hidden||q('dialog[open]')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const visible=window.SwasthyamSlides.slides.map((s,i)=>({s,i})).filter(({s})=>!removed('photo',s.image));if(visible.length<2)return;const current=q('#hero-image').getAttribute('src');const index=visible.findIndex(({s})=>current.endsWith(`${s.image}.jpg`));window.SwasthyamSlides.showSlide(visible[(index+1)%visible.length].i);},6500);
function logAction(action,detail){state.audit.unshift({id:uid('LOG'),at:new Date().toISOString(),actor:role,action,detail});}
function renderDoctorFront(){
  const doctor=state.doctor,p=state.photos.find(p=>p.id===doctor.photo),image=p&&!removed('photo',p.id)?photoSrc(p):'assets/doctor-man.jpg';
  q('.doctor-introduction h3').textContent=doctor.name;
  const originalPortrait=q('.doctor-photo img');originalPortrait.src=image;originalPortrait.alt=doctor.photo==='doctor-man'?'Stock portrait placeholder for the doctor':'Doctor portrait uploaded in this demo';
  const items=doctor.achievements.length?doctor.achievements:['Qualifications · Awaiting doctor’s details','Achievements · To be supplied','Registration · To be verified'];
  const awards=(doctor.awardPhotos||[]).map(id=>state.photos.find(p=>p.id===id)).filter(p=>p&&!removed('photo',p.id));
  q('#doctor-front-content').innerHTML=`<div class="front-doctor"><div class="front-portrait"><img src="${h(image)}" alt="${doctor.photo==='doctor-man'?'Stock portrait placeholder for the doctor':'Doctor portrait uploaded in this demo'}" width="650" height="975" fetchpriority="high"><small>${doctor.photo==='doctor-man'?'PLACEHOLDER PORTRAIT':connected?'CLINIC PORTRAIT':'BROWSER-LOCAL PORTRAIT'}</small></div><div><div class="eyebrow">ONE DOCTOR. PERSONAL CARE.</div><h1>${h(doctor.name)}</h1><p class="doctor-credentials">${h(doctor.credentials)}</p><p>A thoughtful consultation that considers your concerns, your medical history and your everyday life.</p><button class="button primary" data-action="book">${icon('calendar')} Book an Appointment</button></div></div><div class="achievements-banner"><span>QUALIFICATIONS & ACHIEVEMENTS</span><div class="achievements-window"><div class="achievements-track">${[false,true].map(duplicate=>`<div ${duplicate?'aria-hidden="true"':''}>${items.map(item=>`<span>${icon('check')}${h(item)}</span>`).join('')}${awards.map(p=>`<span class="award-chip"><img src="${h(photoSrc(p))}" alt="${h(p.title)}" loading="lazy" decoding="async" height="44">${h(p.title)}</span>`).join('')}</div>`).join('')}</div></div><button type="button" data-action="toggle-achievements" aria-pressed="false" aria-label="Pause achievements animation">Pause</button></div>`;
}
function doctorSettingsForm(){return `<details class="manager-group"><summary>Doctor profile & achievements</summary><form id="doctor-profile-form" class="editor-form"><label>Display name<input name="doctorName" maxlength="100" value="${h(state.doctor.name)}" required></label><label>Qualifications & registration<input name="credentials" maxlength="300" value="${h(state.doctor.credentials)}" required></label><label>Approved achievements · One per line<textarea name="achievements" rows="4" maxlength="2000" placeholder="Add only doctor-approved facts">${h(state.doctor.achievements.join('\n'))}</textarea></label><p class="field-help">Until real details are supplied, the marquee shows clear placeholders.</p><fieldset class="award-picker"><legend>Award & trophy photos in the marquee</legend>${state.photos.filter(p=>!removed('photo',p.id)).map(p=>`<label class="award-option"><input type="checkbox" name="awardPhotos" value="${h(p.id)}" ${(state.doctor.awardPhotos||[]).includes(p.id)?'checked':''}><img src="${h(photoSrc(p))}" alt="" loading="lazy" height="48"><span>${h(p.title)}</span></label>`).join('')||'<p class="empty-state">Upload award photos in the photo library first.</p>'}</fieldset><p class="field-help">Upload award or trophy photos with the photo uploader above, then tick the ones to show beside the achievements. Up to 12.</p><button class="button primary">Save doctor profile</button></form></details>`;}
function photoUploadForm(){clearUploadPreview();return `<details class="manager-group"><summary>Add a photo · Optimised local upload</summary><form id="photo-upload-form" class="editor-form"><label>Photo title<input name="title" maxlength="100" required placeholder="e.g. Clinic reception"></label><label>Use photo for<select name="target"><option value="gallery">Photo gallery</option><option value="doctor">Doctor’s front-page portrait & gallery</option></select></label><label>Choose image<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required></label><img id="upload-preview" alt="Selected photo preview" decoding="async" hidden><p class="field-help">JPEG, PNG or WebP up to 20 MB. Resized to a maximum 1280 px edge and compressed before saving in this browser. ${connected?'Approved public photos are stored in Supabase.':'No cloud upload is connected.'}</p><button class="button primary" type="submit">Prepare & save photo</button><p id="upload-progress" role="status"></p></form></details>`;}
document.addEventListener('change',event=>{
  if(!event.target.matches('#photo-upload-form input[name="photo"]'))return;
  clearUploadPreview();const file=event.target.files[0],progress=q('#upload-progress');progress.textContent='';
  if(!file)return;
  try{validatePhoto(file);uploadPreviewURL=URL.createObjectURL(file);const preview=q('#upload-preview'),url=uploadPreviewURL;preview.src=url;
    // Decode asynchronously before display so the first paint never forces JPEG decoding.
    preview.decode().then(()=>{if(preview.isConnected&&uploadPreviewURL===url)preview.hidden=false;}).catch(()=>{if(preview.isConnected&&uploadPreviewURL===url){clearUploadPreview();progress.textContent='Could not preview this image. Choose another photo.';}});
  }
  catch(error){progress.textContent=error.message;event.target.value='';}
});
async function hydratePhotos(){
  await Promise.allSettled(state.photos.filter(p=>p.local).map(async p=>{try{const blob=await photoBlob(p.id);if(blob)photoURLs.set(p.id,URL.createObjectURL(blob));}catch{}}));renderPublic();
}
function renderLeave(){
  const affected=state.appointments.filter(v=>v.status==='confirmed'&&onLeave(v.date,state.leaves));
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">DOCTOR AVAILABILITY</div><h3>Plan a little time away.</h3><p>Leave blocks new bookings for the whole date range. Existing visits remain registered and need a separate reschedule or cancellation.</p></div></div><div class="content-columns"><form id="leave-form" class="editor-form"><label>From<input name="start" type="date" min="${indiaDate()}" required></label><label>To<input name="end" type="date" min="${indiaDate()}" required></label><label>Reason · Visible to staff only<input name="reason" maxlength="300" placeholder="Optional"></label><p id="leave-impact" class="field-help" aria-live="polite">Choose dates to preview affected appointments.</p><button class="button primary">Register leave</button></form><div><h4>Scheduled leave</h4><div class="leave-list">${[...state.leaves].sort((a,b)=>a.start.localeCompare(b.start)).map(l=>`<article><strong>${dateLabel(l.start)} – ${dateLabel(l.end)}</strong><p>${h(l.reason||'Unavailable')}</p>${btn('remove-leave','Remove leave',`data-id="${h(l.id)}"`,'small-link danger-text')}</article>`).join('')||'<p class="empty-state">No leave scheduled.</p>'}</div></div></div>${affected.length?`<div class="leave-impact-list"><h4>${affected.length} existing appointment${affected.length===1?'':'s'} during leave</h4><p>Notification previews have been queued. Please contact these patients; messages have not been sent.</p>${affected.map(v=>{const p=state.patients.find(p=>p.id===v.patientId);return `<div class="manage-row"><span>${h(p?.name)} · ${h(p?.phone)} · ${dateLabel(v.date)} ${timeLabel(v.time)}</span>${btn('cancel-visit','Cancel',`data-id="${h(v.id)}"`,'small-link danger-text')}</div>`;}).join('')}</div>`:''}`;
}
function renderNotifications(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">APPOINTMENT MESSAGES</div><h3>A clear follow-up for every patient.</h3><p>SMS, WhatsApp and email previews. Providers are not connected; nothing here has been delivered.</p></div></div><div class="provider-status">${CHANNELS.map(c=>`<span>${c==='sms'?'SMS':c==='whatsapp'?'WhatsApp':'Email'} · Not connected</span>`).join('')}</div><div class="notification-list">${state.notifications.map(n=>`<article><div><strong>${h(n.patientName)}</strong><span class="status">${connected&&n.status==='void'?'Cancelled preview':n.kind==='followup-reminder'?`Reminder scheduled for ${h(n.dueAt)} · Preview only`:'Preview only · Not sent'}</span></div><small>${h(n.channel.toUpperCase())} · ${h(n.destination)} · ${new Date(n.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small><p>${h(n.text)}</p></article>`).join('')||'<p class="empty-state">Register an appointment to preview its notification here.</p>'}</div>`;
}
function renderExports(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · EXPORTS & ACTIVITY</div><h3>Your records, with a trail.</h3><p>Every export needs an explicit opt-in and a purpose. ${connected?'Activity logs are stored in Supabase.':'Activity logs are browser-local and can be cleared through browser storage.'}</p></div></div><form id="export-form" class="editor-form export-form"><div class="form-grid"><label>Dataset<select name="dataset"><option value="appointments">Appointments</option><option value="patients">Patient contacts</option><option value="logs">Activity logs</option><option value="deletion-log">Deletion log (retention archive)</option></select></label><label>File format<select name="format"><option value="csv">CSV spreadsheet</option><option value="json">JSON</option></select></label></div><label>Purpose<input name="purpose" minlength="3" maxlength="200" placeholder="e.g. Monthly appointment review" required></label><label class="check-row"><input type="checkbox" name="clinical"><span>Include clinical fields (symptoms, medicines and notes) where applicable.</span></label><label class="check-row"><input type="checkbox" name="consent" required><span>I opt in to downloading these ${connected?'trial':'browser-local demo'} records and understand that the export is recorded in the activity log.</span></label><button class="button primary">Export data & record log</button></form><h4 class="activity-title">Activity log</h4><div class="activity-list">${state.audit.slice(0,100).map(e=>`<article><strong>${h(e.action.replaceAll('-',' '))}</strong><small>${h(e.actor)} · ${new Date(e.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small><p>${h(e.detail)}</p></article>`).join('')||'<p class="empty-state">No activity recorded yet.</p>'}</div>`;
}
function renderReviewDesk(){
  q('#workspace-content').innerHTML=`<div class="panel-heading"><div><div class="eyebrow">ADMIN · REVIEW REPLIES</div><h3>A thoughtful response.</h3><p>Compose and save replies here. ${connected?'Reply drafts are stored in Supabase; sample reviews remain illustrative.':'Sample reviews and drafts stay in this browser;'} publishing requires the clinic’s verified Google Business Profile and server-side OAuth connection.</p></div></div><div class="provider-status"><span>Google Business Profile · Not connected</span></div><div class="review-replies">${state.reviews.map(r=>`<article><div class="stars">★★★★★</div><strong>${h(r.name)}</strong><blockquote>${h(r.text)}</blockquote><form class="review-reply-form" data-id="${h(r.id)}"><label>Reply draft<textarea name="reply" rows="3" maxlength="2000" required placeholder="Write a warm response without sharing private patient details">${h(r.replyDraft||'')}</textarea></label><div class="dialog-actions"><button class="button secondary">Save reply draft</button><button type="button" class="button primary" disabled>Publish to Google · Not connected</button></div><small>${r.replySavedAt?'Draft saved · Not published':'Nothing published to Google'}</small></form></article>`).join('')}</div>`;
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
    try{const probe=structuredClone(state);const preview=addLeave(probe,values,role);if(!await askDelete('Confirm doctor’s leave?',`${preview.affected.length} existing appointments need follow-up. This blocks new bookings; it does not cancel registered appointments. Type delete to confirm.`))return;
      const {affected}=addLeave(state,values,role);affected.forEach(v=>queueNotification(state,v,'doctor-leave'));logAction('leave-added',`${values.start} to ${values.end} · ${affected.length} affected visits · Confirmation flag=1`);save();renderLeave();notify('Leave registered. Affected appointment messages are previews only.');
    }catch(error){notify(error.message);}return;
  }
  if(form.id==='photo-upload-form'){
    event.preventDefault();const progress=q('#upload-progress'),submit=q('button[type="submit"]',form),input=form.elements.photo;submit.disabled=true;input.disabled=true;const title=form.elements.title.value.trim(),target=form.elements.target.value,file=input.files[0];progress.textContent='Preparing your photo…';
    try{const blob=await compressPhoto(file);progress.textContent='Saving optimised photo…';const id=uid('PHOTO');await photoBlob(id,blob);photoURLs.set(id,URL.createObjectURL(blob));state.photos.unshift({id,title,src:'',local:true,bytes:blob.size});if(target==='doctor')state.doctor.photo=id;logAction('photo-added',`${Math.round(file.size/1024)} KB reduced to ${Math.round(blob.size/1024)} KB · Stored locally`);const persisted=save();renderPublic();progress.textContent=`${persisted?'Saved in this browser':'Photo saved; metadata only in this tab'} · ${Math.round(blob.size/1024)} KB (original ${Math.round(file.size/1024)} KB).`;form.reset();}
    catch(error){progress.textContent=error.message;}finally{submit.disabled=false;input.disabled=false;}return;
  }
  if(form.id==='doctor-profile-form'&&role!=='patient'){
    event.preventDefault();state.doctor.name=form.elements.doctorName.value.trim();state.doctor.credentials=form.elements.credentials.value.trim();state.doctor.achievements=form.elements.achievements.value.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,12);state.doctor.awardPhotos=[...form.querySelectorAll('input[name="awardPhotos"]:checked')].map(i=>i.value).filter(id=>state.photos.some(p=>p.id===id)).slice(0,12);logAction('doctor-profile-updated','Public profile and achievements updated');save();renderPublic();notify('Doctor profile saved in this browser.');return;
  }
  if(form.id==='export-form'&&role!=='patient'){
    event.preventDefault();if(!form.elements.consent.checked)return;const dataset=form.elements.dataset.value,format=form.elements.format.value,clinical=form.elements.clinical.checked,purpose=form.elements.purpose.value.trim();if(purpose.length<3)return;
    try{const rows=exportRows(state,dataset,clinical);logAction('data-export',`${dataset} · ${rows.length} rows · ${format.toUpperCase()} · Clinical fields ${clinical?'included':'excluded'} · Opt-in=1 · Purpose: ${purpose}`);save();const blob=new Blob([format==='csv'?csvExport(rows):JSON.stringify(rows,null,2)],{type:format==='csv'?'text/csv;charset=utf-8':'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`swasthyam-${dataset}-${indiaDate()}.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);renderExports();notify('Export prepared and opt-in recorded in the activity log.');}catch(error){notify(error.message);}return;
  }
  if(form.matches('.review-reply-form')&&role!=='patient'){
    event.preventDefault();const review=state.reviews.find(r=>r.id===form.dataset.id);if(!review)return;review.replyDraft=form.elements.reply.value.trim();review.replySavedAt=new Date().toISOString();logAction('review-reply-draft','Saved local reply draft; not published to Google');save();renderReviewDesk();notify('Reply draft saved. Google is not connected.');
  }
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');if(!button)return;
  if(button.dataset.action==='toggle-achievements'){const paused=button.getAttribute('aria-pressed')!=='true';q('.achievements-track').classList.toggle('paused',paused);button.setAttribute('aria-pressed',String(paused));button.setAttribute('aria-label',paused?'Resume achievements animation':'Pause achievements animation');button.textContent=paused?'Resume':'Pause';}
  if(button.dataset.action==='remove-leave'&&role!=='patient'){
    if(await askDelete('Remove this leave?','New bookings may become available for these dates. Existing appointments are unchanged.')){const id=button.dataset.id,leave=state.leaves.find(l=>l.id===id);if(!leave)return;state.trash.unshift({id:uid('DEL'),kind:'leave',target:id,payload:{item:leave},actor:role,at:new Date().toISOString()});state.leaves=state.leaves.filter(l=>l.id!==id);logAction('leave-removed',`${leave.start} to ${leave.end} · Confirmation flag=1`);save();renderLeave();}
  }
});

function clearClinicRecords(){
  sessionGeneration++;searchGeneration++;availabilityGeneration++;
  identity=null;clinic.setExpectedUser(null);slotAvailability.clear();
  for(const key of ['patients','appointments','prescriptions','trash','notifications','leaves','audit'])state[key]=[];
  state.notes={};state.reviews.forEach(r=>{delete r.replyDraft;delete r.replySavedAt;});
  selectedPatient=null;selectedVisit=null;padDraft=null;prescriptionImages.clear();loginContinuation=null;loginNext='';
  if(draft)cancelBooking(true);
  for(const id of ['receipt-dialog','detail-dialog','confirm-dialog']){const dialog=q('#'+id);if(dialog.open)dialog.close();}
  q('#detail-content').innerHTML='';q('#receipt-dialog').innerHTML='';q('#print-root').innerHTML='';q('#workspace').innerHTML='';
  setRole('patient');
}

function clinicError(error){
  if(error.sessionGeneration!==undefined&&error.sessionGeneration!==sessionGeneration)return;
  if(error.status===401){clearClinicRecords();notify('Your clinic session expired or changed. Sign in again.');}
  else notify(error.message||'Clinic request failed.');
}

async function clinicRequest(action,data={}){
  const generation=sessionGeneration;
  try{return await clinic.rpc(action,data);}
  catch(error){error.sessionGeneration=generation;throw error;}
}

function renderClinicToolbar(){
  const toolbar=q('.demo-toolbar');
  q('b',toolbar).textContent='SUPABASE TRIAL';
  q('span',toolbar.firstElementChild).textContent='Fictional records only · Messaging and payments disabled';
  const controls=q('.role-switch',toolbar);
  controls.setAttribute('aria-label','Clinic account');
  controls.innerHTML=identity
    ? `<span>${h(identity.role==='patient'?'Patient':identity.role==='doctor'?'Doctor':'Admin')}</span><button data-role="patient" data-action="clinic-website" aria-pressed="${role==='patient'}">Website</button><button data-role="${h(identity.role)}" data-action="clinic-account" aria-pressed="${role!=='patient'}">${identity.role==='patient'?'My appointments':'Workspace'}</button><button data-action="clinic-sign-out">Sign out</button>`
    : '<span>Clinic account</span><button data-action="clinic-sign-in">Sign in</button>';
}

function openClinicLogin(after=null,error='',next=''){
  loginContinuation=after;
  loginNext=next;
  window.showDetail(`<div class="detail-body"><div class="eyebrow">CLINIC ACCOUNT</div><h2 id="detail-title">Sign in to Swasthyam.</h2><p>Use your approved trial account. Supabase determines whether you have Patient, Doctor or Admin access.</p><form id="clinic-login-form" class="editor-form"><label>Email<input name="email" type="email" autocomplete="username" maxlength="160" required></label><label>Password<input name="password" type="password" autocomplete="current-password" maxlength="1024" required></label><p class="form-error" role="alert">${h(error)}</p><button class="button primary full-width" type="submit">Sign in</button><button class="button secondary full-width clinic-google-button" data-action="clinic-google-sign-in" type="button"><img src="assets/google-g.png" width="20" height="20" alt="">Continue with Google</button></form><small>Use fictional trial information only.</small></div>`);
}

async function authenticateClinic(form){
  const button=q('button[type="submit"]',form), error=q('.form-error',form);
  button.disabled=true;error.textContent='';
  const continuation=loginContinuation,next=loginNext;
  try{
    const user=await clinic.login(form.elements.email.value.trim(),form.elements.password.value);
    clearClinicRecords();identity=user;clinic.setExpectedUser(user.user_id);
    await loadClinicRecords();
    renderClinicToolbar();
    if(!identity)return;
    if(continuation)continuation();
    else if(identity?.role==='patient')showClinicAppointments();
    else if(identity)setRole(identity.role);
  }catch(err){
    if(err.status===401&&identity)clearClinicRecords();
    if(identity)renderClinicToolbar();
    if(form.isConnected){error.textContent=err.message;button.disabled=false;}
    else{openClinicLogin(continuation,err.message,next);}
  }finally{if(form.isConnected)form.elements.password.value='';}
}

async function loadClinicRecords(){
  if(!identity)return;
  const generation=sessionGeneration;
  if(identity.role==='patient'){
    const [patients,appointments]=await Promise.all([clinicRequest('my_patients'),clinicRequest('my_appointments')]);
    if(generation!==sessionGeneration)return;
    state.patients=patients;state.appointments=appointments.map(clinic.appointment);
  }else{
    const [patients,appointments,leaves,notifications]=await Promise.all([
      clinic.paged('search_patients'),clinic.paged('staff_appointments'),clinicRequest('leaves'),clinicRequest('notifications')
    ]);
    if(generation!==sessionGeneration)return;
    state.patients=patients;state.appointments=appointments.map(clinic.appointment);
    state.leaves=leaves.map(clinic.leave);state.notifications=notifications.map(clinic.notification);
    if(identity.role==='admin'){
      const [archives,logs,drafts]=await Promise.all([clinicRequest('deletion_log'),clinicRequest('audit'),clinicRequest('review_drafts')]);
      if(generation!==sessionGeneration)return;
      state.trash=archives.filter(a=>!a.restored_at).map(clinic.archive);state.audit=logs.map(clinic.audit);
      for(const review of state.reviews){const saved=drafts.find(r=>r.review_id===review.id);review.replyDraft=saved?.reply||'';review.replySavedAt=saved?.updated_at;}
    }
  }
}

async function loadPatientRecord(id){
  const generation=sessionGeneration;
  const result=await clinicRequest('patient_record',{id});
  if(generation!==sessionGeneration)return false;
  state.patients=state.patients.filter(p=>p.id!==id);state.patients.push(result.patient);
  state.appointments=state.appointments.filter(v=>v.patientId!==id).concat(result.appointments.map(clinic.appointment));
  state.prescriptions=state.prescriptions.filter(p=>p.patientId!==id).concat(result.prescriptions.map(clinic.prescription));
  return true;
}

async function loadPublicClinic(){
  const site=await clinic.rpc('public_site');
  const defaults=clinic.emptyClinicState();
  siteRevision=site.updated_at;
  state.hospital=site.hospital||defaults.hospital;
  state.doctor={...defaults.doctor,name:site.doctor_name||defaults.doctor.name,credentials:site.credentials||defaults.doctor.credentials,achievements:site.achievements||[],awardPhotos:site.award_photos||[]};
  state.address={...defaults.address,title:site.address_title||defaults.address.title,text:site.address||defaults.address.text,hours:site.hours||defaults.address.hours,reviewsUrl:site.reviews_url||''};
  state.cards=site.cards||[];state.navigation=Array.isArray(site.navigation)?site.navigation:defaults.navigation;
  state.reviews=(site.reviews||[]).map(review=>({...review,replyDraft:state.reviews.find(r=>r.id===review.id)?.replyDraft,replySavedAt:state.reviews.find(r=>r.id===review.id)?.replySavedAt}));
  state.visibility={...defaults.visibility,...site.visibility};
  state.removed=Object.entries(state.visibility).filter(([key,value])=>key.startsWith('removed:')&&value===true).map(([key])=>key.slice(8));
  const publicPhotos=(site.photos||[]).map(p=>({id:p.id,title:p.title,target:p.target,local:false,src:'assets/nature.jpg',remote:true}));
  state.photos=publicPhotos.concat(defaults.photos);
  state.doctor.photo=publicPhotos.find(p=>p.target==='doctor')?.id||defaults.doctor.photo;
  renderPublic();
  await Promise.all(publicPhotos.map(async p=>{
    try{
      const result=await clinic.rpc('photo',{id:p.id});
      if(typeof result.data==='string'&&/^[A-Za-z0-9+/=\r\n]+$/.test(result.data)){
        p.src='data:image/webp;base64,'+result.data.replace(/\s/g,'');
      }
    }catch{}
  }));
  renderPublic();
}

async function initializeClinic(){
  const generation=sessionGeneration;
  const url=new URL(window.location.href);
  const googleOutcome=url.searchParams.get('clinic_google'),next=url.searchParams.get('next');
  if(googleOutcome){url.searchParams.delete('clinic_google');url.searchParams.delete('next');history.replaceState(null,'',url);}
  renderClinicToolbar();
  try{await loadPublicClinic();}catch(error){clinicError(error);}
  if(generation!==sessionGeneration||identity)return;
  try{
    const user=await clinic.rpc('me');
    if(generation!==sessionGeneration||identity)return;
    identity=user;clinic.setExpectedUser(user.user_id);
    await loadClinicRecords();renderClinicToolbar();
    if(googleOutcome==='success'&&next==='booking'&&identity)openBooking();
    else if(identity?.role!=='patient'&&identity)setRole(identity.role);
    else if(googleOutcome==='success'&&identity)showClinicAppointments();
  }catch(error){
    if(identity&&(error.status===401||error.status===403))clearClinicRecords();
    else if(error.status!==401&&error.status!==403)clinicError(error);
  }
  if(googleOutcome==='error')openClinicLogin(null,'Google sign-in could not be completed. Please try again.');
  else if(googleOutcome==='success'&&!identity)openClinicLogin(null,'Your Google sign-in session is no longer available. Please sign in again.');
}

async function showClinicAppointments(){
  try{
    await loadClinicRecords();
    if(identity?.role!=='patient')return;
    const names=new Map(state.patients.map(p=>[p.id,p.name]));
    const visits=[...state.appointments].sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time));
    window.showDetail(`<div class="detail-body"><div class="eyebrow">PATIENT ACCOUNT</div><h2 id="detail-title">My appointments</h2><p>Appointments associated with your authenticated account.</p><div class="plogin-list">${visits.map(v=>`<article><div><strong>${dateLabel(v.date)} · ${timeLabel(v.time)} IST</strong><small>${h(names.get(v.patientId)||v.patient_name)} · ${v.visitType==='followup'?'Follow-up':'Consultation'}</small></div>${formatStatus(v.status)}${btn('plogin-receipt','View / cancel',`data-id="${h(v.id)}"`,'small-link')}</article>`).join('')||'<p class="empty-state">No appointments yet.</p>'}</div>${btn('book','Book a new appointment','','button primary')}</div>`);
  }catch(error){clinicError(error);}
}

async function refreshClinicAvailability(){
  if(!draft||draft.step!==1)return;
  const generation=++availabilityGeneration, bookingDraft=draft;
  slotAvailability.clear();
  const error=q('#slot-error');
  if(error)error.textContent='Checking available times…';
  qa('[data-action="choose-time"]',booking).forEach(b=>b.disabled=true);
  try{
    const slots=await clinic.availabilityFor(draft.date,draft.staff);
    if(generation!==availabilityGeneration||draft!==bookingDraft||draft.step!==1)return;
    slotAvailability=new Map(slots.map(s=>[`${s.date} ${String(s.time).slice(0,5)}`,s.available===true]));
    rememberBooking();
    if(draft.time&&!available(draft.date,draft.time))draft.time='';
    renderBooking();
  }catch(err){if(generation===availabilityGeneration&&draft===bookingDraft){
    if(err.status===401)clinicError(err);
    else{const output=q('#slot-error');if(output)output.textContent=err.message;}
  }}
}

async function completeClinicBooking(){
  if(!identity||!draft||bookingBusy)return;
  const bookingDraft=draft, generation=sessionGeneration;
  bookingBusy=true;
  const button=q('[data-action="staff-confirm-booking"]',booking);if(button)button.disabled=true;
  try{
    const signature=JSON.stringify(clinic.bookingPayload(draft,''));
    if(draft.requestSignature!==signature){draft.requestSignature=signature;draft.requestId=crypto.randomUUID();}
    const saved=clinic.appointment(await clinicRequest('book',clinic.bookingPayload(draft,draft.requestId)));
    if(generation!==sessionGeneration||draft!==bookingDraft)return;
    if(!state.patients.some(p=>p.id===saved.patientId))state.patients.push({id:saved.patientId,name:draft.name,phone:draft.phone,email:draft.email,age:draft.age,gender:draft.gender,city:draft.city});
    state.appointments=state.appointments.filter(v=>v.id!==saved.id);state.appointments.push(saved);
    cancelBooking(true);showReceipt(saved.id);
    if(role!=='patient')renderWorkspace();
    try{await loadClinicRecords();if(role!=='patient')renderWorkspace();}catch(error){if(error.status===401)clinicError(error);else notify('Booking was saved. Refresh the clinic to reload records.');}
  }catch(error){
    if(error.status===401){clinicError(error);return;}
    if(draft===bookingDraft){
      if(error.status===409){draft.step=1;draft.time='';renderBooking();refreshClinicAvailability();}
      notify(error.message);
    }else clinicError(error);
  }finally{bookingBusy=false;if(button?.isConnected)button.disabled=false;}
}

async function saveClinicLetterpad(){
  if(!identity||identity.role==='patient'||!padDraft)return;
  if(!padDraft.dirty&&padDraft.savedId){notify('This version is already saved.');return;}
  const note=padDraft, patient=state.patients.find(p=>p.id===q('#save-patient').value);
  if(!patient){notify('Choose a patient first.');return;}
  if(!note.text.trim()&&!note.strokes.length){notify('Write something before saving.');return;}
  const generation=sessionGeneration;
  const data={patient_id:patient.id,visit_id:state.appointments.some(a=>a.id===selectedVisit&&a.patientId===patient.id)?selectedVisit:null,text:note.text,strokes:note.strokes};
  const signature=JSON.stringify(data);
  if(note.requestSignature!==signature){note.requestSignature=signature;note.requestId=crypto.randomUUID();}
  try{
    const rx=clinic.prescription(await clinicRequest('save_prescription',{...data,request_id:note.requestId}));
    if(generation!==sessionGeneration||padDraft!==note)return;
    state.prescriptions=state.prescriptions.filter(p=>p.id!==rx.id);state.prescriptions.unshift(rx);
    note.savedId=rx.id;note.dirty=JSON.stringify({patient_id:patient.id,visit_id:data.visit_id,text:note.text,strokes:note.strokes})!==signature;
    q('#note-saved').textContent='Prescription saved to Supabase.';
    notify('Prescription saved.');
  }catch(error){clinicError(error);}
}

function downloadClinicExport(rows,dataset,format,clinical){
  const csv=format==='csv';
  // The server omits clinical fields when clinical is false.
  const blob=new Blob([csv?csvExport(rows):JSON.stringify(rows,null,2)],{type:csv?'text/csv;charset=utf-8':'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=`swasthyam-${dataset}-${indiaDate()}.${csv?'csv':'json'}`;
  link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  notify(`Exported ${rows.length} rows${clinical?' including clinical fields':''}. The audit entry was recorded in Supabase.`);
}

async function refreshClinicWorkspace(){
  await loadClinicRecords();
  if(identity&&role!=='patient')renderWorkspace();
}

async function saveClinicSite(data){
  try{await clinicRequest('save_site',{...data,expected_updated_at:siteRevision});}
  catch(error){if(error.status===409){await loadPublicClinic();if(role!=='patient')renderWorkspace();}throw error;}
  await loadPublicClinic();
  if(role!=='patient')renderWorkspace();
  notify('Website settings saved to Supabase.');
}

async function handleClinicForm(form){
  const id=form.id;
  if(id==='clinic-login-form'){await authenticateClinic(form);return;}
  if(!identity||role==='patient')return;
  const values=Object.fromEntries(new FormData(form)), generation=sessionGeneration;
  try{
    if(id==='prescription-form'){
      const saved=clinic.appointment(await clinicRequest('set_visit_notes',{id:form.dataset.id,medicines:values.medicines,notes:values.notes}));
      if(generation!==sessionGeneration)return;
      state.appointments=state.appointments.map(v=>v.id===saved.id?saved:v);notify('Visit record saved to Supabase.');
    }else if(id==='leave-form'){
      if(!await askDelete('Confirm doctor’s leave?','This blocks the selected dates and queues previews for affected appointments.'))return;
      if(generation!==sessionGeneration)return;
      await clinicRequest('add_leave',{...values,confirmation:'delete'});await refreshClinicWorkspace();notify('Leave registered. Notification previews only.');
    }else if(id==='export-form'){
      const clinical=form.elements.clinical.checked,consent=form.elements.consent.checked;
      const rows=await clinicRequest('export',{dataset:values.dataset,purpose:values.purpose,consent,clinical});
      if(generation!==sessionGeneration)return;
      downloadClinicExport(rows,values.dataset,values.format,clinical);await refreshClinicWorkspace();
    }else if(id==='photo-upload-form'){
      const progress=q('#upload-progress',form), file=form.elements.photo.files[0];
      if(!file)return;
      progress.textContent='Preparing approved public WebP photo…';
      const data=await clinic.asBase64(await compressPhoto(file));
      if(generation!==sessionGeneration)return;
      await clinicRequest('add_photo',{title:values.title.trim(),target:values.target,data});
      await loadPublicClinic();renderWorkspace();notify('Public photo saved to Supabase.');
    }else if(id==='doctor-profile-form'){
      await saveClinicSite({doctor_name:values.doctorName.trim(),credentials:values.credentials.trim(),achievements:values.achievements.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,12),award_photos:[...form.querySelectorAll('input[name="awardPhotos"]:checked')].map(input=>input.value).slice(0,12)});
    }else if(id==='settings-form'){
      await saveClinicSite({hospital:values.hospital,address_title:values.title,address:values.address,hours:values.hours,reviews_url:values.reviewsUrl||''});
    }else if(id==='card-form'){
      await saveClinicSite({cards:[...state.cards,{id:uid('card'),title:values.title.trim(),text:values.text.trim(),category:values.category.trim()}]});
    }else if(id==='nav-form'){
      await saveClinicSite({navigation:[...state.navigation,{id:uid('nav'),label:values.label.trim(),target:values.target,custom:true}]});
    }else if(id==='edit-card-form'){
      await saveClinicSite({cards:state.cards.map(c=>c.id===form.dataset.id?{...c,title:values.title,text:values.text}:c)});
      q('#detail-dialog').close();
    }else if(id==='review-form'){
      await clinicRequest('add_review',{name:values.name.trim(),text:values.text.trim()});
      await loadPublicClinic();renderWorkspace();notify('Illustrative review card saved.');
    }else if(form.matches('.review-reply-form')){
      await clinicRequest('save_review',{review_id:form.dataset.id,reply:values.reply});
      await refreshClinicWorkspace();notify('Reply draft saved to Supabase. No message published.');
    }
  }catch(error){clinicError(error);}
}

const clinicFormIds=new Set(['clinic-login-form','prescription-form','leave-form','export-form','photo-upload-form','doctor-profile-form','settings-form','card-form','nav-form','edit-card-form','review-form']);
if(connected)document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!clinicFormIds.has(form.id)&&!form.matches('.review-reply-form'))return;
  event.preventDefault();event.stopImmediatePropagation();
  if(form.dataset.clinicBusy)return;
  form.dataset.clinicBusy='true';
  const submit=q('button[type="submit"],button:not([type])',form);
  if(submit)submit.disabled=true;
  try{await handleClinicForm(form);}finally{delete form.dataset.clinicBusy;if(submit?.isConnected)submit.disabled=false;}
},true);

const clinicActions=new Set(['clinic-sign-in','clinic-google-sign-in','clinic-sign-out','clinic-website','clinic-account','panel','patient','all-patients','cancel-visit','remove-leave','remove-patient','restore','purge','export-trash','remove-photo','remove-section','remove-content','remove-nav','remove-card','remove-review','demo-payment','complete-demo-payment','complete-visit']);
if(connected)document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');
  if(!control||!clinicActions.has(control.dataset.action))return;
  event.preventDefault();event.stopImmediatePropagation();
  const action=control.dataset.action,id=control.dataset.id,generation=sessionGeneration;
  if(control.dataset.clinicBusy)return;
  control.dataset.clinicBusy='true';
  try{
    if(action==='clinic-sign-in'){openClinicLogin();return;}
    if(action==='clinic-google-sign-in'){
      const form=control.closest('form');
      if(!form||form.dataset.clinicBusy)return;
      form.dataset.clinicBusy='true';
      const buttons=qa('button',form);buttons.forEach(b=>b.disabled=true);
      const error=q('.form-error',form);error.textContent='';
      try{await clinic.startGoogle(loginNext);}
      catch(err){error.textContent=err.message;delete form.dataset.clinicBusy;buttons.forEach(b=>b.disabled=false);}
      return;
    }
    if(action==='clinic-sign-out'){
      try{await clinic.logout();}finally{clearClinicRecords();}
      notify('Signed out.');return;
    }
    if(action==='clinic-website'){setRole('patient');return;}
    if(action==='clinic-account'){
      if(identity?.role==='patient')await showClinicAppointments();
      else if(identity){await loadClinicRecords();setRole(identity.role);}
      return;
    }
    if(!identity)return;
    if(action==='panel'){
      if(identity.role==='patient')return;
      if(identity.role!=='admin'&&['site','content','trash','exports','review-desk'].includes(id))return;
      await loadClinicRecords();
      if(generation!==sessionGeneration)return;
      panel=id;selectedPatient=null;selectedVisit=null;renderWorkspace();window.scrollTo({top:0,behavior:'instant'});return;
    }
    if(action==='patient'){
      if(identity.role==='patient')return;
      if(await loadPatientRecord(id)){panel='records';selectedPatient=id;selectedVisit=null;renderWorkspace();}
      return;
    }
    if(action==='all-patients'){search='';q('#global-search').value='';await loadClinicRecords();if(generation===sessionGeneration){selectedPatient=null;renderWorkspace();}return;}
    if(action==='cancel-visit'){
      if(!await askDelete('Cancel this appointment?','The cancellation is recorded in the clinic database. Type delete to confirm.'))return;
      if(generation!==sessionGeneration)return;
      await clinicRequest('cancel',{id,confirmation:'delete'});
      const visit=state.appointments.find(v=>v.id===id);if(visit)visit.status='cancelled';
      if(receipt.open){receipt.close();showReceipt(id);}
      if(role!=='patient'&&selectedPatient)await loadPatientRecord(selectedPatient);
      else await loadClinicRecords();
      if(role!=='patient')renderWorkspace();notify('Appointment cancelled.');return;
    }
    if(action==='remove-leave'||action==='remove-patient'){
      const title=action==='remove-leave'?'Remove doctor leave?':'Archive this patient?';
      if(!await askDelete(title))return;
      if(generation!==sessionGeneration)return;
      await clinicRequest(action==='remove-leave'?'remove_leave':'archive_patient',{id,confirmation:'delete'});
      selectedPatient=null;await refreshClinicWorkspace();notify('Record archived in Supabase.');return;
    }
    if(action==='restore'){
      const archive=state.trash.find(item=>item.id===id);
      await clinicRequest('restore',{id});
      if(archive&&['section','content','nav','card','review','photo'].includes(archive.kind))await loadPublicClinic();
      await refreshClinicWorkspace();notify('Record restored.');return;
    }
    if(action==='complete-visit'){
      await clinicRequest('complete_visit',{id});
      if(selectedPatient)await loadPatientRecord(selectedPatient);
      renderWorkspace();notify('Visit completed.');return;
    }
    if(action==='purge'){notify('Permanent deletion is disabled in the trial backend.');return;}
    if(action==='export-trash'){
      panel='exports';renderWorkspace();q('#export-form [name="dataset"]').value='deletion-log';return;
    }
    if(action==='demo-payment'||action==='complete-demo-payment'){notify('Payments are disabled for the clinic trial.');return;}
    if(action.startsWith('remove-')){
      if(!await askDelete('Remove this website item?','This changes the public website content for the clinic trial.'))return;
      if(generation!==sessionGeneration)return;
      const kind=action.slice('remove-'.length);
      await clinicRequest('archive_site',{kind,id,confirmation:'delete'});
      await loadPublicClinic();await refreshClinicWorkspace();notify('Website item archived in Supabase.');return;
    }
  }catch(error){clinicError(error);}
  finally{delete control.dataset.clinicBusy;}
},true);

if(connected)document.addEventListener('change',async event=>{
  const input=event.target;
  if(!input.matches('[data-visibility]'))return;
  event.stopImmediatePropagation();
  if(identity?.role!=='admin'){input.checked=!input.checked;return;}
  const previous=!input.checked;
  input.disabled=true;
  try{await clinicRequest('set_visibility',{key:input.dataset.visibility,visible:input.checked});await loadPublicClinic();renderWorkspace();notify('Visibility saved to Supabase.');}
  catch(error){input.checked=previous;clinicError(error);}
  finally{if(input.isConnected)input.disabled=false;}
},true);

async function checkClinicSession(){
  if(document.hidden||!identity)return;
  const generation=sessionGeneration;
  try{
    const current=await clinic.rpc('me');
    if(generation===sessionGeneration&&(current.user_id!==identity?.user_id||current.role!==identity?.role)){clearClinicRecords();notify('Your clinic session changed. Sign in again.');}
  }catch(error){if(generation===sessionGeneration&&(error.status===401||error.status===403)){clearClinicRecords();notify('Your clinic session is no longer active.');}}
}
if(connected){
  document.addEventListener('visibilitychange',checkClinicSession);
  setInterval(checkClinicSession,30000);
}

if(connected){renderPublic();setRole('patient');initializeClinic();}else{renderPublic();setRole('patient');hydratePhotos();}
