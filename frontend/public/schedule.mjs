import {escapeHTML as h,indiaDate,dateLabel,timeLabel,currentWeek} from './demo-core.mjs';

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
  const week=weekFor(date),today=indiaDate();
  const slots=state.slots.filter(s=>s.date>=week[0].key&&s.date<=week[6].key).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  return `<div class="panel-heading"><div><div class="eyebrow">APPOINTMENT AVAILABILITY</div><h3>Manage consultation slots</h3><p>Changes appear on the patient booking calendar automatically. Booked slots show the patient’s appointment.</p></div><button class="button secondary" data-action="refresh-schedule">Refresh</button></div>
  <form id="schedule-form" class="editor-form schedule-form" data-id="${h(slot?.id||'')}">
    <h4>${slot?'Edit or reschedule slot':'Add a consultation slot'}</h4>
    <div class="form-grid"><label>Date<input name="date" type="date" min="${today}" value="${h(slot?.date||date)}" required></label><label>Start time<input name="time" type="time" value="${h(slot?.time||'09:00')}" required></label><label>End time<input name="end" type="time" value="${h(slot?.end||'09:30')}" required></label></div>
    ${slot?.status==='booked'?'<p class="leave-warning">Editing this slot reschedules its existing appointment. Confirmation is required.</p>':''}
    <div class="dialog-actions"><button class="button primary" type="submit">${slot?'Save changes':'Add slot'}</button>${slot?'<button type="button" class="button secondary" data-action="stop-slot-edit">Cancel edit</button>':''}</div>
  </form>
  <div class="schedule-filters"><div class="week-controls"><button data-action="schedule-prev">Previous week</button><strong>${dateLabel(week[0].key)} – ${dateLabel(week[6].key)}</strong><button data-action="schedule-next">Next week</button></div><button data-action="slot-week" class="button secondary">Add standard hours for this week</button></div>
  <div class="schedule-state">${slots.filter(s=>s.status==='available').length} available · ${slots.filter(s=>s.status==='booked').length} booked · India Standard Time</div>
  <div class="schedule-list">${slots.map(s=>{
    const visit=state.appointments.find(v=>v.slotId===s.id&&v.status==='confirmed');
    const patient=state.patients.find(p=>p.id===visit?.patientId);
    return `<article class="schedule-row"><div><strong>${dateLabel(s.date)} · ${timeLabel(s.time)} – ${timeLabel(s.end)}</strong><small>${patient?h(patient.name)+' · '+h(patient.phone):'Consultation slot'}</small></div><span class="status ${h(s.status)}">${h(s.status)}</span><button class="button secondary" data-action="edit-slot" data-id="${h(s.id)}">${visit?'Reschedule':'Edit'}</button>${visit?'<button class="button secondary" data-action="cancel-visit" data-id="'+h(visit.id)+'">Cancel booking</button>':'<button class="button danger-outline" data-action="remove-slot" data-id="'+h(s.id)+'">Remove</button>'}</article>`;
  }).join('')||'<p class="empty-state">No slots in this week. Add individual slots or standard hours above.</p>'}</div>`;
}
