import test from 'node:test';
import assert from 'node:assert/strict';
import {currentWeek,indiaDate,slotAvailable,seedState,softDelete,restoreEntry,can,escapeHTML} from '../frontend/public/demo-core.mjs';
const now=new Date('2026-11-03T05:00:00Z');
test('calendar uses Monday–Sunday in India and crosses month/year boundaries',()=>{
  assert.deepEqual(currentWeek(now).map(d=>d.key),['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-07','2026-11-08']);
  assert.equal(currentWeek(new Date('2026-11-08T18:29:59Z'))[0].key,'2026-11-02');
  assert.equal(currentWeek(new Date('2026-11-08T18:30:00Z'))[0].key,'2026-11-09');
  assert.equal(currentWeek(new Date('2027-01-01T00:00:00Z'))[0].key,'2026-12-28');
  assert.equal(indiaDate(new Date('2026-11-03T20:00:00Z')),'2026-11-04');
});
test('past, invalid, occupied and out-of-week slots cannot be booked',()=>{
  assert.equal(slotAvailable('2026-11-03','11:00',[],now),true);
  assert.equal(slotAvailable('2026-11-03','09:00',[],now),false);
  assert.equal(slotAvailable('2026-11-09','11:00',[],now),false);
  assert.equal(slotAvailable('2026-11-02','11:00',[],now),false);
  assert.equal(slotAvailable('2026-11-03','22:00',[],now),false);
  const occupied=[{date:'2026-11-03',time:'11:00',status:'confirmed'}];
  assert.equal(slotAvailable('2026-11-03','11:00',occupied,now),false);
  occupied[0].status='cancelled';assert.equal(slotAvailable('2026-11-03','11:00',occupied,now),true);
});
test('doctor retains clinical permissions while admin controls content and deletion',()=>{
  assert.equal(can('doctor','content'),false);assert.equal(can('doctor','patients'),true);
  assert.equal(can('doctor','purge'),false);assert.equal(can('admin','purge'),true);
  assert.equal(can('patient','patients'),false);assert.equal(can('patient','cancel'),true);
  const state=seedState(now);assert.throws(()=>softDelete(state,'section','home','patient'));
  assert.equal(state.trash.length,0);assert.ok(softDelete(state,'section','home','admin').retainUntil);
});
test('removing and restoring a patient preserves visits and letterpad without duplication',()=>{
  const state=seedState(now);state.notes['SWA-1001']={text:'Test note',strokes:[]};
  const before=state.appointments.length;const e=softDelete(state,'patient','SWA-1001','doctor');
  assert.equal(state.patients.some(p=>p.id==='SWA-1001'),false);
  assert.equal(state.appointments.some(a=>a.patientId==='SWA-1001'),false);
  assert.equal(state.notes['SWA-1001'],undefined);assert.equal(e.actor,'doctor');
  restoreEntry(state,e.id);restoreEntry(state,e.id);
  assert.equal(state.appointments.length,before);assert.equal(state.notes['SWA-1001'].text,'Test note');
  assert.equal(state.patients.filter(p=>p.id==='SWA-1001').length,1);assert.equal(state.trash.length,0);
});
test('cancelled appointments and removed photos/navigation restore correctly',()=>{
  const state=seedState(now),visit=state.appointments[0];
  const e=softDelete(state,'appointment',visit.id,'patient');assert.equal(visit.status,'cancelled');assert.equal(e.actor,'patient');
  restoreEntry(state,e.id);assert.equal(state.appointments[0].status,'confirmed');
  const photo=softDelete(state,'photo','therapy','doctor');assert.ok(state.removed.includes('photo:therapy'));
  restoreEntry(state,photo.id);assert.ok(!state.removed.includes('photo:therapy'));
  const nav=state.navigation[1],deleted=softDelete(state,'nav',nav.id,'admin');restoreEntry(state,deleted.id);
  assert.equal(state.navigation[1].id,nav.id);
});
test('user-provided content is escaped before insertion into HTML',()=>{
  assert.equal(escapeHTML('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});
