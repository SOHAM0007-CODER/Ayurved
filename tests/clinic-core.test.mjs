import test from 'node:test';
import assert from 'node:assert/strict';
import {seedState,restoreEntry,softDelete} from '../frontend/public/demo-core.mjs';
import {normalizePhone,validPhone,validName,patientsMatching,validateDetails,migrateClinicState,clinicSlotAvailable,addLeave,createAppointment,queueNotification,queueFollowUpReminder,exportRows,csvExport,followUpDate} from '../frontend/public/clinic-core.mjs';
const now=new Date('2026-12-01T04:00:00Z');
const sample=()=>({date:'2026-12-02',time:'10:30',phone:'9876543210',name:'Alex Demo',age:'25',gender:'undisclosed',email:'demo@example.com',city:'Pune',concern:'General consultation',symptoms:'Demo concern only',duration:'Two weeks',history:'Sample history',allergies:'None recorded',mode:'clinic',channel:'sms',consent:true,visitType:'first'});
const fresh=()=>migrateClinicState(seedState(now));
test('phone matching supports formatting and shared family phones without exposing IDs',()=>{
  assert.equal(normalizePhone('+91 98765 43210'),'9876543210');assert.equal(normalizePhone('09876543210'),'9876543210');assert.equal(validPhone('1234567890'),false);assert.equal(validPhone('9876543210'),true);assert.equal(validPhone(normalizePhone('98765432100')),false);
  const rows=[{id:'SWA-1001',name:'Alex Demo',phone:'9876543210'},{id:'SWA-1002',name:'Child Demo',phone:'9876543210'}];
  assert.equal(patientsMatching(rows,'+91 98765 43210').length,2);assert.equal(patientsMatching(rows,'demo').length,2);assert.equal(patientsMatching(rows,'SWA-1001').length,0);
});
test('validation accepts Unicode names and rejects malformed contact, age and missing consent',()=>{
  assert.equal(validName('आरव देशमुख'),true);assert.equal(validName("Anne-Marie O’Neill"),true);assert.equal(validName('Alex123'),false);
  const d=sample();assert.equal(validateDetails(d),'');for(const change of [{phone:'1234'},{age:'121'},{age:'-1'},{email:'bad-email'},{consent:false},{symptoms:'x'},{visitType:'fake'},{gender:'robot'}])assert.notEqual(validateDetails({...d,...change}),'');
  assert.equal(validateDetails({...d,mode:'video'}),'');assert.equal(validateDetails({...d,age:'',gender:''}),'');assert.notEqual(validateDetails({...d,channel:'email',email:''}),'');
});
test('leave blocks both consultation types, validates ranges and preserves existing visits',()=>{
  const state=fresh(),before=state.appointments.length;assert.equal(clinicSlotAvailable('2026-12-02','10:30',state,now),true);
  const result=addLeave(state,{start:'2026-12-01',end:'2026-12-02',reason:'Conference'},'doctor',now);
  assert.equal(result.affected.length,2);assert.equal(state.appointments.length,before);assert.equal(state.appointments[0].status,'confirmed');assert.equal(clinicSlotAvailable('2026-12-02','10:30',state,now),false);
  assert.throws(()=>createAppointment(state,sample(),'doctor',now),/slot/);
  for(const range of [{start:'2026-11-30',end:'2026-12-03'},{start:'2026-12-03',end:'2026-12-02'},{start:'2026-12-01',end:'2026-12-04'},{start:'2026-02-30',end:'2026-03-02'}])assert.throws(()=>addLeave(state,{...range,reason:''},'doctor',now));
  assert.throws(()=>addLeave(state,{start:'2026-12-03',end:'2026-12-03',reason:''},'patient',now));
});
test('staff registrations retain intake and create honest notification previews, not sends',()=>{
  const state=fresh(),d={...sample(),channel:'email'},v=createAppointment(state,d,'doctor',now);assert.equal(v.createdBy,'doctor');assert.equal(v.fee,500);assert.equal(v.payment,'pay-at-clinic');assert.equal(v.history,d.history);assert.equal(v.allergies,d.allergies);
  const message=queueNotification(state,v,undefined,now);assert.equal(message.destination,d.email);assert.equal(message.status,'demo-preview');assert.ok(message.text.includes(d.date));
  assert.throws(()=>createAppointment(state,d,'patient',now),/slot/);
  const next={...d,time:'11:00'};createAppointment(state,next,'patient',now);assert.equal(state.patients.filter(p=>p.phone===d.phone).length,1);
  createAppointment(state,{...d,time:'11:30',name:'Another Demo'},'patient',now);assert.equal(state.patients.filter(p=>p.phone===d.phone).length,2);
});
test('exports exclude clinical content until selected and neutralise spreadsheet formulas',()=>{
  const state=fresh();const plain=exportRows(state,'appointments'),clinical=exportRows(state,'appointments',true);assert.equal('symptoms' in plain[0],false);assert.ok(clinical[0].symptoms);assert.equal('id' in exportRows(state,'patients')[0],false);
  const csv=csvExport([{name:'=IMPORTXML("x")',value:'hello, world\nnext'},{name:'+cmd',value:'"quoted"'}]);assert.ok(csv.includes("\"'=IMPORTXML"));assert.ok(csv.includes("\"'+cmd\""));assert.ok(csv.includes('"hello, world\nnext"'));assert.ok(csv.includes('""quoted""'));assert.throws(()=>exportRows(state,'unknown'));
});
test('migration is repeatable and leave can be restored from the deletion log',()=>{
  const state=fresh();migrateClinicState(state);assert.equal(state.sections.filter(s=>s.id==='doctor-front').length,1);assert.equal(state.policy.confirmationFlag,1);
  state.trash.push({id:'DEL-TEST',kind:'leave',target:'L1',payload:{item:{id:'L1',start:'2026-12-03',end:'2026-12-03'}}});restoreEntry(state,'DEL-TEST');restoreEntry(state,'DEL-TEST');assert.equal(state.leaves.length,1);
});
test('search combines name and phone fragments and never matches internal IDs',()=>{
  const rows=[{id:'SWA-1',name:'Bhavesh Mehta',phone:'9811111111'},{id:'SWA-2',name:'Bhavesh Mehta',phone:'9722222222'}];
  assert.equal(patientsMatching(rows,'bhavesh').length,2);assert.equal(patientsMatching(rows,'bhav 98').length,1);assert.equal(patientsMatching(rows,'bhavesh 9722').length,1);assert.equal(patientsMatching(rows,'2222').length,1);assert.equal(patientsMatching(rows,'').length,2);assert.equal(patientsMatching(rows,'SWA-1').length,0);
});
test('staff can book follow-ups beyond this week, patients cannot; follow-ups queue a reminder',()=>{
  const state=fresh(),date=followUpDate('2026-12-02',30);assert.equal(date,'2027-01-01');
  assert.equal(clinicSlotAvailable(date,'10:30',state,now,'patient'),false);assert.equal(clinicSlotAvailable(date,'10:30',state,now,'doctor'),true);
  assert.throws(()=>followUpDate('2026-12-02',10));
  const v=createAppointment(state,{...sample(),date,visitType:'followup'},'doctor',now),m=state.notifications.find(n=>n.visitId===v.id&&n.kind==='followup-reminder');
  assert.equal(m.dueAt,'2026-12-30');assert.equal(m.status,'scheduled-demo-preview');
  assert.throws(()=>createAppointment(state,{...sample(),date:'2027-01-02',visitType:'followup'},'patient',now),/slot/);
});
test('deletion log export carries retention dates; migration orders nav and backfills them',()=>{
  const state=fresh();state.navigation.unshift(state.navigation.pop());state.navigation.unshift(state.navigation.splice(state.navigation.findIndex(n=>n.id==='about'),1)[0]);
  state.trash.push({id:'D1',kind:'appointment',target:'V1',payload:{date:'2026-12-02',time:'10:30'},actor:'admin',at:'2026-12-01T00:00:00.000Z'});migrateClinicState(state);
  assert.deepEqual(state.navigation.slice(-2).map(n=>n.id),['about','contact']);assert.equal(state.trash[0].retainUntil,'2030-12-01');
  const rows=exportRows(state,'deletion-log');assert.equal(rows[0].retain_until,'2030-12-01');assert.equal('payload' in rows[0],false);assert.ok('payload' in exportRows(state,'deletion-log',true)[0]);
  assert.ok(state.sections.some(s=>s.id==='faq-bot'));
});
test('city, duration and email have strict optional regex validation',()=>{
  const d=sample();for(const change of [{city:'Pune123'},{city:'<b>'},{duration:'<script>'},{email:'a@b..com'},{email:'a@b'}])assert.notEqual(validateDetails({...d,...change}),'');
  for(const change of [{city:''},{duration:''},{city:'Navi Mumbai'},{city:'St. John’s'},{duration:'2 weeks, on/off'},{email:'first.last@mail.example.co.in'}])assert.equal(validateDetails({...d,...change}),'');
});
test('migration adds an empty award-photo list and keeps chosen photos',()=>{
  const state=fresh();assert.deepEqual(state.doctor.awardPhotos,[]);state.doctor.awardPhotos=['therapy'];migrateClinicState(state);assert.deepEqual(state.doctor.awardPhotos,['therapy']);
});
test('returning patients keep stored optional details when a later booking leaves them blank',()=>{
  const state=fresh(),full={...sample(),age:'30',gender:'female',email:'keep@example.com',city:'Pune'};
  createAppointment(state,full,'doctor',now);
  const blank={...sample(),time:'11:00',age:'',gender:'',email:'',city:''};createAppointment(state,blank,'doctor',now);
  const same=state.patients.filter(p=>p.phone===full.phone&&p.name===full.name);assert.equal(same.length,1);
  assert.deepEqual([same[0].age,same[0].gender,same[0].email,same[0].city],[30,'female','keep@example.com','Pune']);
  createAppointment(state,{...blank,time:'11:30',age:'31',city:'Mumbai'},'doctor',now);
  assert.deepEqual([same[0].age,same[0].gender,same[0].email,same[0].city],[31,'female','keep@example.com','Mumbai']);
  createAppointment(state,{...blank,time:'14:00',age:'0'},'doctor',now);assert.equal(same[0].age,0);
  createAppointment(state,{...blank,time:'14:30'},'doctor',now);assert.equal(same[0].age,0);
  const fresh1=createAppointment(state,{...blank,time:'15:00',name:'No Extras Demo'},'doctor',now),p=state.patients.find(x=>x.id===fresh1.patientId);
  assert.deepEqual([p.age,p.gender],[null,'']);
});
test('short-notice follow-ups get no reminder that would already be due; later ones are due in the future',()=>{
  const state=fresh(),today='2026-12-01',book=(date,time)=>createAppointment(state,{...sample(),date,time,visitType:'followup'},'doctor',now);
  const reminders=visit=>state.notifications.filter(n=>n.visitId===visit.id&&n.kind==='followup-reminder');
  const sameDay=book(today,'11:30'),nextDay=book('2026-12-02','11:30'),twoDays=book('2026-12-03','11:30'),threeDays=book('2026-12-04','11:30');
  for(const v of [sameDay,nextDay,twoDays]){assert.equal(reminders(v).length,0);assert.equal(queueFollowUpReminder(state,v,now),null);}
  const [r]=reminders(threeDays);assert.equal(reminders(threeDays).length,1);assert.equal(r.dueAt,'2026-12-02');assert.ok(r.dueAt>today);
  assert.equal(queueFollowUpReminder(state,{id:'x',patientId:'missing',date:'2026-12-20',time:'10:00'},now),null);
});

test('one-time appointments link migration respects later administrator deletions',()=>{
  const state=seedState(now);
  state.navigation=state.navigation.filter(n=>n.id!=='my-appointments');
  migrateClinicState(state);
  assert.ok(state.navigation.some(n=>n.id==='my-appointments'));
  const entry=softDelete(state,'nav','my-appointments','admin');
  migrateClinicState(state);
  assert.equal(state.navigation.some(n=>n.id==='my-appointments'),false);
  restoreEntry(state,entry.id);
  assert.ok(state.navigation.some(n=>n.id==='my-appointments'));
  softDelete(state,'nav','my-appointments','admin');
  state.trash=[];
  migrateClinicState(state);
  assert.equal(state.navigation.some(n=>n.id==='my-appointments'),false);
});
