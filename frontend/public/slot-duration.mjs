export const SLOT_MINUTES = 30;
export const APPOINTMENT_DURATIONS = [30, 45, 60, 75, 90];

export function clockMinutes(time) {
  if (typeof time !== 'string' || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(time)) return NaN;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function timeAfter(time, minutes) {
  const value = clockMinutes(time) + minutes;
  if (!Number.isFinite(value) || value < 0 || value > 1440) return null;
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
}

export function isHalfHour(slot) {
  return clockMinutes(slot.end) - clockMinutes(slot.time) === SLOT_MINUTES;
}

// The supplied collection must contain only slots this caller may reserve.
export function consecutiveSlots(slots, startId, minutes) {
  if (!APPOINTMENT_DURATIONS.includes(minutes)) return [];
  const first = slots.find(slot => slot.id === startId);
  if (!first || !isHalfHour(first)) return [];
  const result = [];
  for (let offset = 0; offset < minutes; offset += SLOT_MINUTES) {
    const time = timeAfter(first.time, offset);
    const slot = slots.find(item => item.date === first.date && item.time === time && isHalfHour(item));
    if (!slot) return [];
    result.push(slot);
  }
  return result;
}

export function visitEnd(visit) {
  return visit.end || timeAfter(visit.time, SLOT_MINUTES);
}

export function overlapsVisit(slot, visit) {
  return visit.status === 'confirmed' && slot.date === visit.date &&
    slot.time < (visit.reservedUntil || visitEnd(visit)) && slot.end > visit.time;
}
