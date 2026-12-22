import { initialize, readClinic, readAvailability, changeClinic } from './db.mjs';
import { authenticate, authAction } from './auth.mjs';
import { applyAction, projectClinic, publicAvailability, fail } from './clinic.mjs';

function send(res,status,data){
  res.statusCode=status;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.end(JSON.stringify(data));
}
async function body(req){
  if(!String(req.headers['content-type']).startsWith('application/json'))fail('JSON content required.',415);
  if(req.body!==undefined){
    const parsed=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(JSON.stringify(parsed).length>3000000)fail('Request too large.',413);
    return parsed;
  }
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>3000000)fail('Request too large.',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail('Invalid JSON.');}
}
export default async function handler(req,res){
  try{
    const url=new URL(req.url,'http://localhost');
    const route=url.searchParams.get('route');
    const path=url.pathname==='/api/index'&&route?'/api/'+route:url.pathname;
    if(!['GET','POST'].includes(req.method))fail('Method not allowed.',405);
    if(req.method==='POST'){
      const origin=req.headers.origin;
      const expected=(process.env.VERCEL||process.env.NODE_ENV==='production'?'https:':'http:')+'//'+req.headers.host;
      if(origin!==expected)fail('Request origin is invalid.',403);
    }
    await initialize();
    if(req.method==='POST'&&path.startsWith('/api/auth/')){
      const user=await authAction(path.split('/').at(-1),await body(req),req,res);
      return send(res,200,{user});
    }
    const user=await authenticate(req);
    if(req.method==='GET'&&path==='/api/session') return send(res,200,{user});
    if(req.method==='GET'&&path==='/api/state'){
      const row=await readClinic();
      return send(res,200,{user,state:projectClinic(row.data,user),revision:row.revision});
    }
    if(req.method==='GET'&&path==='/api/slots'){
      return send(res,200,{slots:publicAvailability(await readAvailability())});
    }
    if(req.method==='POST'&&path==='/api/action'){
      if(!user)fail('Sign in to continue.',401);
      const payload=await body(req);
      if(!payload||typeof payload.action!=='string'||typeof payload.data!=='object'||payload.data===null)fail('Invalid action.');
      const updated=await changeClinic(state=>applyAction(state,user,payload.action,payload.data));
      return send(res,200,{result:updated.result,state:projectClinic(updated.data,user),revision:updated.revision,user});
    }
    fail('Endpoint not found.',404);
  }catch(error){
    const status=Number.isInteger(error.status)?error.status:500;
    if(status>=500)console.error('Clinic API error',error.code||error.name);
    return send(res,status,{error:status===500?'Clinic service could not complete the request.':error.message});
  }
}
