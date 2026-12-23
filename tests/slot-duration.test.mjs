import test from 'node:test';
import assert from 'node:assert/strict';
import { consecutiveSlots, timeAfter, overlapsVisit } from '../frontend/public/slot-duration.mjs';

const slots=[
  {id:'a',date:'2027-01-01',time:'09:00',end:'09:30'},
  {id:'b',date:'2027-01-01',time:'09:30',end:'10:00'},
  {id:'c',date:'2027-01-01',time:'10:00',end:'10:30'},
  {id:'later',date:'2027-01-01',time:'14:00',end:'14:30'}
];
test('15 minute duration increments reserve whole half-hour slots',()=>{
  assert.deepEqual(consecutiveSlots(slots,'a',45).map(s=>s.id),['a','b']);
  assert.deepEqual(consecutiveSlots(slots,'a',75).map(s=>s.id),['a','b','c']);
  assert.deepEqual(consecutiveSlots(slots,'a',90).map(s=>s.id),['a','b','c']);
  assert.equal(timeAfter('09:00',75),'10:15');
});
test('a duration cannot bridge a gap and reserves the final partial slot',()=>{
  assert.deepEqual(consecutiveSlots(slots,'c',45),[]);
  const visit={date:'2027-01-01',time:'09:00',end:'09:45',reservedUntil:'10:00',status:'confirmed'};
  assert.equal(overlapsVisit(slots[1],visit),true);
  assert.equal(overlapsVisit(slots[2],visit),false);
});
