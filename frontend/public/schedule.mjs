import {escapeHTML as h,indiaDate,dateLabel,timeLabel} from './demo-core.mjs';
import {clockMinutes,overlapsVisit,visitEnd} from './slot-duration.mjs';

export function weekFor(date,offset=0){
  const start=new Date(date+'T12:00:00Z');
  start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7+offset*7);
  const today=indiaDate();
  return Array.from({length:7},(_,i)=>{
    const day=new Date(start);day.setUTCDate(day.getUTCDate()+i);
    const key=day.toISOString().slice(0,10);
    return {key,day:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i],number:day.getUTCDate(),past:key<today};
  });
}
export function scheduleHTML(state,date,editingId){
  const slot=state.slots.find(s=>s.id===editingId);
  const booking=slot&&state.appointments.find(v=>overlapsVisit(slot,v));
  const week=weekFor(date),today=indiaDate();
  const slots=state.slots.filter(s=>s.date>=week[0].key&&s.date<=week[6].key).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  return `<div class="panel-heading"><div><div class="eyebrow">APPOINTMENT AVAILABILITY</div><h3>Manage consultation slots</h3><p>Changes appear on the patient booking calendar automatically. Booked slots show the patient’s appointment.</p></div><button class="button secondary" data-action="refresh-schedule">Refresh</button></div>
  <form id="schedule-form" class="editor-form schedule-form" data-id="${h(slot?.id||'')}">
    <h4>${slot?'Edit or reschedule slot':'Add a consultation slot'}</h4>
    <div class="form-grid"><label>Date<input name="date" type="date" min="${today}" value="${h(booking?.date||slot?.date||date)}" required></label><label>Start time<input name="time" type="time" value="${h(booking?.time||slot?.time||'09:00')}" required></label><div class="schedule-duration"><small>Duration</small><strong>${booking?clockMinutes(visitEnd(booking))-clockMinutes(booking.time):30} minutes</strong></div></div>
    ${booking?'<p class="leave-warning">This moves the entire appointment. The original times become available again unless blocked by leave.</p>':'<p class="field-help">Availability always uses 30-minute slots. Patients can combine up to three consecutive slots.</p>'}
    <div class="dialog-actions"><button class="button primary" type="submit">${slot?'Save changes':'Add slot'}</button>${slot?'<button type="button" class="button secondary" data-action="stop-slot-edit">Cancel edit</button>':''}</div>
  </form>
  <div class="schedule-filters"><div class="week-controls"><button data-action="schedule-prev">Previous week</button><strong>${dateLabel(week[0].key)} – ${dateLabel(week[6].key)}</strong><button data-action="schedule-next">Next week</button></div><button data-action="slot-week" class="button secondary">Add standard hours for this week</button></div>
  <div class="schedule-state">${slots.filter(s=>s.status==='available').length} available · ${slots.filter(s=>s.status==='booked').length} booked · India Standard Time</div>
  <div class="schedule-list">${slots.map(s=>{
    const visit=state.appointments.find(v=>overlapsVisit(s,v));
    const patient=state.patients.find(p=>p.id===visit?.patientId);
    const continuation=visit&&s.time!==visit.time;
    return `<article class="schedule-row"><div><strong>${dateLabel(s.date)} · ${timeLabel(s.time)} – ${timeLabel(s.end)}</strong><small>${patient?h(patient.name)+' · '+h(patient.phone)+' · '+timeLabel(visit.time)+' – '+timeLabel(visitEnd(visit)):s.status==='needs-edit'?'Older partial slot · edit to 30 minutes':'Consultation slot'}</small></div><span class="status ${h(s.status)}">${h(continuation?'booked · continued':s.status==='needs-edit'?'Needs edit':s.status)}</span>${continuation?'':`<button class="button secondary" data-action="edit-slot" data-id="${h(s.id)}">${visit?'Reschedule':'Edit'}</button>${visit?'<button class="button secondary" data-action="cancel-visit" data-id="'+h(visit.id)+'">Cancel booking</button>':'<button class="button danger-outline" data-action="remove-slot" data-id="'+h(s.id)+'">Remove</button>'}`}</article>`;
  }).join('')||'<p class="empty-state">No slots in this week. Add individual slots or standard hours above.</p>'}</div>`;
}
