import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import handler from '../backend/handler.mjs';
import {initialize,database,closeDatabase} from '../backend/db.mjs';
import {indiaDate} from '../frontend/public/demo-core.mjs';

test('PostgreSQL authentication, role enforcement, shared availability and concurrent booking',async()=>{
  assert.ok(process.env.DATABASE_URL,'Set DATABASE_URL in .env.test');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,'/swasthyam_test','Use a dedicated integration-test database.');
  // Fresh test state; only the explicitly named test database may be cleared.
  await initialize();
  await database().query('TRUNCATE swasthyam.sessions, swasthyam.accounts, swasthyam.auth_limits, swasthyam.clinic');
  const server=http.createServer(handler);
  // Initialize a fresh clinic document using the normal schema state.
  const {seedState}=await import('../frontend/public/demo-core.mjs');
  const {migrateClinicState}=await import('../frontend/public/clinic-core.mjs');
  const fresh=migrateClinicState(seedState());
  Object.assign(fresh,{slots:[],patients:[],appointments:[],prescriptions:[],notifications:[],audit:[],trash:[],notes:{}});
  await database().query('INSERT INTO swasthyam.clinic(id,data) VALUES (1,$1)',[JSON.stringify(fresh)]);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  async function call(path,data,cookie,foreignOrigin){
    const response=await fetch(origin+'/api/'+path,{headers:{...(cookie?{cookie}:{}),...(data?{'Content-Type':'application/json',Origin:foreignOrigin||origin}:{})},...(data?{method:'POST',body:JSON.stringify(data)}:{})});
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  const act=(action,data,cookie)=>call('action',{action,data},cookie);
  const password=randomUUID()+'-test';
  const docEmail=process.env.DOCTOR_EMAILS.split(',')[0];
  const adminEmail=process.env.ADMIN_EMAILS.split(',')[0];
  try{
    assert.equal((await call('auth/register',{email:docEmail,password,role:'doctor'})).status,403);
    assert.equal((await call('auth/activate',{email:docEmail,password,invitation:'wrong'})).status,403);
    const doctor=await call('auth/activate',{email:docEmail,password,invitation:process.env.DOCTOR_ACTIVATION_TOKEN});
    assert.equal(doctor.body.user.role,'doctor');
    const admin=await call('auth/activate',{email:adminEmail,password,invitation:process.env.ADMIN_ACTIVATION_TOKEN});
    assert.equal(admin.body.user.role,'admin');
    const a=await call('auth/register',{email:'first@example.com',password,role:'admin'});
    const b=await call('auth/register',{email:'second@example.com',password});
    assert.equal(a.body.user.role,'patient');assert.equal(b.body.user.role,'patient');
    const date=indiaDate(new Date(Date.now()+86400000));
    const data={date,time:'10:00',end:'10:30'};
    assert.equal((await act('slot-add',data,a.cookie)).status,403);
    assert.equal((await act('slot-add',data)).status,401);
    assert.equal((await call('action',{action:'slot-add',data},doctor.cookie,'https://other.example')).status,403);
    const slot=await act('slot-add',data,doctor.cookie);assert.equal(slot.status,200);
    const id=slot.body.result;
    assert.equal((await act('slot-add',{date,time:'10:15',end:'10:45'},doctor.cookie)).status,409);
    const publicSlots=await call('slots');assert.deepEqual(publicSlots.body.slots.map(s=>s.id),[id]);
    const details={slotId:id,date,time:'10:00',durationMinutes:30,name:'Test Patient',phone:'9876543210',age:'30',gender:'undisclosed',email:'first@example.com',city:'Pune',concern:'General consultation',symptoms:'Test-only concern',mode:'clinic',channel:'sms',visitType:'first',consent:true};
    const bookings=await Promise.all([act('book',details,a.cookie),act('book',details,b.cookie)]);
    assert.deepEqual(bookings.map(r=>r.status).sort(),[200,409]);
    const winner=bookings[0].status===200?a:b,loser=winner===a?b:a;
    const visitId=bookings.find(r=>r.status===200).body.result;
    assert.equal((await call('slots')).body.slots.length,0);
    assert.equal((await call('state')).body.state.patients.length,0);
    assert.equal((await call('state',undefined,loser.cookie)).body.state.appointments.length,0);
    assert.equal((await call('state',undefined,winner.cookie)).body.state.appointments[0].id,visitId);
    assert.equal((await call('state',undefined,winner.cookie)).body.state.appointments[0].symptoms,undefined);
    assert.equal((await call('state',undefined,doctor.cookie)).body.state.appointments[0].symptoms,details.symptoms);
    assert.equal((await act('cancel',{id:visitId,confirmation:'delete'},loser.cookie)).status,404);
    assert.equal((await act('slot-remove',{id,confirmation:'delete'},doctor.cookie)).status,409);
    assert.equal((await act('slot-edit',{id,date,time:'11:00',end:'11:30'},doctor.cookie)).status,400);
    const rescheduled=await act('slot-edit',{id,date,time:'11:00',end:'11:30',confirmation:'delete'},doctor.cookie);
    assert.equal(rescheduled.status,200);
    assert.equal((await call('state',undefined,winner.cookie)).body.state.appointments[0].time,'11:00');
    assert.equal((await act('cancel',{id:visitId,confirmation:'delete'},winner.cookie)).status,200);
    const reopened=(await call('slots')).body.slots;
    assert.deepEqual(reopened.map(s=>s.time).sort(),['10:00','11:00']);
    assert.equal((await act('slot-remove',{id,confirmation:'delete'},doctor.cookie)).status,200);
    assert.equal((await act('slot-remove',{id:reopened.find(s=>s.time==='11:00').id,confirmation:'delete'},doctor.cookie)).status,200);
    assert.equal((await call('slots')).body.slots.length,0);
    // All consecutive half-hour blocks must be reserved atomically, even when
    // a competing patient chooses a different start time within the range.
    const times=['10:30','11:00','11:30','12:00'];
    const ends=['11:00','11:30','12:00','12:30'];
    const blockIds=[];
    for(let i=0;i<times.length;i++){
      const added=await act('slot-add',{date,time:times[i],end:ends[i]},doctor.cookie);
      assert.equal(added.status,200);blockIds.push(added.body.result);
    }
    assert.equal((await act('slot-add',{date,time:'14:00',end:'15:00'},doctor.cookie)).status,400);
    assert.equal((await act('book',{...details,slotId:blockIds[0],time:times[0],durationMinutes:120},a.cookie)).status,400);
    assert.equal((await act('book',{...details,slotId:blockIds[3],time:times[3],durationMinutes:60},a.cookie)).status,409);
    assert.equal((await act('book',{...details,slotId:blockIds[0],time:'09:00',durationMinutes:30},a.cookie)).status,409);
    const overlapRace=await Promise.all([
      act('book',{...details,slotId:blockIds[0],time:times[0],durationMinutes:60},a.cookie),
      act('book',{...details,slotId:blockIds[1],time:times[1],durationMinutes:30},b.cookie)
    ]);
    assert.deepEqual(overlapRace.map(r=>r.status).sort(),[200,409]);
    const raceWinner=overlapRace[0].status===200?a:b;
    const raceVisit=overlapRace.find(r=>r.status===200).body.result;
    assert.equal((await act('cancel',{id:raceVisit,confirmation:'delete'},raceWinner.cookie)).status,200);
    const fortyFive=await act('book',{...details,slotId:blockIds[0],time:times[0],durationMinutes:45},a.cookie);
    assert.equal(fortyFive.status,200);
    const fortyFiveVisit=fortyFive.body.state.appointments.find(v=>v.id===fortyFive.body.result);
    assert.equal(fortyFiveVisit.end,'11:15');
    assert.deepEqual((await call('slots')).body.slots.map(s=>s.time),['11:30','12:00']);
    assert.equal((await act('book',{...details,slotId:blockIds[1],time:times[1],durationMinutes:30},b.cookie)).status,409);
    assert.equal((await act('cancel',{id:fortyFiveVisit.id,confirmation:'delete'},a.cookie)).status,200);
    const seventyFive=await act('book',{...details,slotId:blockIds[0],time:times[0],durationMinutes:75},a.cookie);
    assert.equal(seventyFive.status,200);
    const seventyFiveVisit=seventyFive.body.state.appointments.find(v=>v.id===seventyFive.body.result);
    assert.equal(seventyFiveVisit.end,'11:45');
    assert.deepEqual((await call('slots')).body.slots.map(s=>s.time),['12:00']);
    assert.equal((await act('cancel',{id:seventyFiveVisit.id,confirmation:'delete'},a.cookie)).status,200);
    const long=await act('book',{...details,slotId:blockIds[0],time:times[0],durationMinutes:90},a.cookie);
    assert.equal(long.status,200);
    assert.deepEqual((await call('slots')).body.slots.map(s=>s.time),['12:00']);
    const staffState=(await call('state',undefined,doctor.cookie)).body.state;
    assert.deepEqual(staffState.slots.filter(s=>s.status==='booked').map(s=>s.time).sort(),['10:30','11:00','11:30']);
    const longerVisit=staffState.appointments.find(v=>v.id===long.body.result);
    assert.equal(longerVisit.durationMinutes,90);assert.equal(longerVisit.end,'12:00');
    assert.equal((await act('slot-remove',{id:blockIds[1],confirmation:'delete'},doctor.cookie)).status,409);
    const moved=await act('slot-edit',{id:blockIds[0],date,time:'14:00',confirmation:'delete'},doctor.cookie);
    assert.equal(moved.status,200);
    const movedVisit=moved.body.state.appointments.find(v=>v.id===long.body.result);
    assert.equal(movedVisit.end,'15:30');assert.equal(movedVisit.durationMinutes,90);
    assert.deepEqual((await call('slots')).body.slots.map(s=>s.time).sort(),times);
    assert.equal((await act('cancel',{id:long.body.result,confirmation:'delete'},a.cookie)).status,200);
    const free=(await call('slots')).body.slots;
    assert.deepEqual(free.map(s=>s.time).sort(),[...times,'14:00','14:30','15:00'].sort());
    const another=await act('slot-add',{date,time:'13:00',end:'13:30'},doctor.cookie);
    assert.equal(another.status,200);
    assert.equal((await act('leave-add',{start:date,end:date,reason:'Test leave',confirmation:'delete'},doctor.cookie)).status,200);
    assert.equal((await call('slots')).body.slots.length,0);
    assert.equal((await act('export',{dataset:'appointments',consent:true,purpose:'Test'},doctor.cookie)).status,403);
    assert.equal((await act('export',{dataset:'appointments',consent:true,purpose:'Test'},admin.cookie)).status,200);
    assert.equal((await call('auth/logout',{},doctor.cookie)).status,200);
    assert.equal((await act('slot-add',data,doctor.cookie)).status,401);
    const login=await call('auth/login',{email:docEmail,password});assert.equal(login.body.user.role,'doctor');
  }finally{
    await new Promise(resolve=>server.close(resolve));await closeDatabase();
  }
});
