import test from 'node:test';
import assert from 'node:assert/strict';
import {seedState,restoreEntry} from '../frontend/public/demo-core.mjs';
import {normalizePhone,validPhone,validName,patientsMatching,validateDetails,migrateClinicState,clinicSlotAvailable,addLeave,createAppointment,queueNotification,exportRows,csvExport} from '../frontend/public/clinic-core.mjs';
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
  const d=sample();assert.equal(validateDetails(d),'');for(const change of [{phone:'1234'},{age:'121'},{age:'-1'},{email:'bad-email'},{consent:false},{symptoms:'x'},{concern:'made up'},{visitType:'fake'}])assert.notEqual(validateDetails({...d,...change}),'');
  assert.notEqual(validateDetails({...d,mode:'video',email:''}),'');assert.notEqual(validateDetails({...d,channel:'email',email:''}),'');
});
test('leave blocks both consultation types, validates ranges and preserves existing visits',()=>{
  const state=fresh(),before=state.appointments.length;assert.equal(clinicSlotAvailable('2026-12-02','10:30',state,now),true);
  const result=addLeave(state,{start:'2026-12-01',end:'2026-12-02',reason:'Conference'},'doctor',now);
  assert.equal(result.affected.length,2);assert.equal(state.appointments.length,before);assert.equal(state.appointments[0].status,'confirmed');assert.equal(clinicSlotAvailable('2026-12-02','10:30',state,now),false);
  assert.throws(()=>createAppointment(state,{...sample(),mode:'video'},'doctor',now),/slot/);
  for(const range of [{start:'2026-11-30',end:'2026-12-03'},{start:'2026-12-03',end:'2026-12-02'},{start:'2026-12-01',end:'2026-12-04'},{start:'2026-02-30',end:'2026-03-02'}])assert.throws(()=>addLeave(state,{...range,reason:''},'doctor',now));
  assert.throws(()=>addLeave(state,{start:'2026-12-03',end:'2026-12-03',reason:''},'patient',now));
});
test('staff registrations retain intake and create honest notification previews, not sends',()=>{
  const state=fresh(),d={...sample(),mode:'video',channel:'email'},v=createAppointment(state,d,'doctor',now);assert.equal(v.createdBy,'doctor');assert.equal(v.fee,700);assert.equal(v.payment,'pending-demo-payment');assert.equal(v.history,d.history);assert.equal(v.allergies,d.allergies);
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
