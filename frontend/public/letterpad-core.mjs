import {uid,indiaDate} from './demo-core.mjs';
export function freshLetterpad(patientId=null){return {patientId,text:'',strokes:[],dirty:false,savedId:null};}
export function snapshotPrescription(note,patient,{hospital,address,doctor=null,visitId=null},now=new Date()){
  if(!patient)throw new Error('Choose a patient before saving.');
  if(!note.text.trim()&&!note.strokes.some(s=>s.tool!=='eraser'))throw new Error('Add text or handwriting before saving.');
  return {id:uid('RX'),patientId:patient.id,patientName:patient.name,patientPhone:patient.phone,doctor:doctor?{name:doctor.name,credentials:doctor.credentials}:null,visitId,date:indiaDate(now),savedAt:now.toISOString(),hospital,address:structuredClone(address),text:note.text,strokes:structuredClone(note.strokes)};
}
export function paintStroke(ctx,stroke){
  if(!stroke.points.length)return;
  ctx.save();ctx.globalCompositeOperation=stroke.tool==='eraser'?'destination-out':'source-over';ctx.strokeStyle=stroke.colour;ctx.fillStyle=stroke.colour;ctx.lineWidth=stroke.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();
  const [first,...rest]=stroke.points;ctx.moveTo(first.x,first.y);
  if(!rest.length){ctx.arc(first.x,first.y,stroke.width/2,0,Math.PI*2);ctx.fill();}else{rest.forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke();}ctx.restore();
}
export function paintNote(canvas,strokes){const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);strokes.forEach(s=>paintStroke(ctx,s));}
