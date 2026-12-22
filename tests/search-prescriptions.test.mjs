import test from 'node:test';
import assert from 'node:assert/strict';
import {matchSymptoms,hasUrgentTerms} from '../frontend/public/symptoms.mjs';
import {freshLetterpad,snapshotPrescription,paintStroke} from '../frontend/public/letterpad-core.mjs';
import {seedState,softDelete,restoreEntry} from '../frontend/public/demo-core.mjs';
test('symptom matches return distinct sourced options, with no diagnosis probabilities',()=>{
  const options=matchSymptoms('sneezing and runny nose');
  assert.ok(options.some(x=>x.id==='common-cold'));
  assert.ok(options.some(x=>x.id==='hay-fever'));
  assert.ok(matchSymptoms('headache and nausea').some(x=>x.id==='migraine'));
  assert.ok(matchSymptoms('knee pain').some(x=>x.id==='osteoarthritis'));
  assert.equal(matchSymptoms('unrecognised concern').length,0);
  assert.equal(matchSymptoms('').length,0);
  assert.ok(options.every(x=>x.source.startsWith('https://www.nhs.uk/')&&!('probability' in x)));
  assert.equal(hasUrgentTerms('chest pain and difficulty breathing'),true);
});
test('opening a new sheet never reuses the last unsaved draft',()=>{
  const first=freshLetterpad('SWA-1001');first.text='unsaved';first.strokes.push({points:[{x:1,y:2}]});
  const second=freshLetterpad('SWA-1001');
  assert.equal(second.text,'');assert.deepEqual(second.strokes,[]);assert.equal(second.dirty,false);
});
test('saving makes an immutable patient-linked snapshot and rejects empty or unassigned sheets',()=>{
  const state=seedState(),patient=state.patients[0],note=freshLetterpad(patient.id);
  const details={hospital:state.hospital,address:state.address};
  assert.throws(()=>snapshotPrescription(note,patient,details));
  note.text='Sample notes';note.strokes=[{tool:'ruler',colour:'#244c3a',width:4,points:[{x:1,y:2},{x:70,y:2}]}];
  assert.throws(()=>snapshotPrescription(note,null,details));
  const rx=snapshotPrescription(note,patient,details,new Date('2026-11-03T20:00:00Z'));
  note.text='Changed';note.strokes[0].points[0].x=100;
  assert.equal(rx.text,'Sample notes');assert.equal(rx.strokes[0].points[0].x,1);
  assert.equal(rx.patientId,patient.id);assert.equal(rx.date,'2026-11-04');
});
test('patient removal and restore preserve all saved prescription versions',()=>{
  const state=seedState(),patient=state.patients[0];
  const note=freshLetterpad(patient.id);note.text='Sample prescription';
  state.prescriptions.push(snapshotPrescription(note,patient,{hospital:state.hospital,address:state.address}));
  const entry=softDelete(state,'patient',patient.id,'doctor');
  assert.equal(state.prescriptions.length,0);restoreEntry(state,entry.id);restoreEntry(state,entry.id);
  assert.equal(state.prescriptions.length,1);assert.equal(state.prescriptions[0].text,note.text);
});
test('eraser removes ink using compositing while pen and ruler draw normal strokes',()=>{
  const modes=[];const ctx={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},stroke(){modes.push(this.globalCompositeOperation);}};
  for(const tool of ['pen','eraser','ruler'])paintStroke(ctx,{tool,width:4,colour:'#244c3a',points:[{x:1,y:1},{x:10,y:10}]});
  assert.deepEqual(modes,['source-over','destination-out','source-over']);
});
