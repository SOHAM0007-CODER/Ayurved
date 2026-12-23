export async function request(path, data) {
  const response=await fetch('/api/'+path,{
    credentials:'same-origin',cache:'no-store',
    ...(data!==undefined?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
  });
  let payload;
  try{payload=await response.json();}catch{throw Object.assign(new Error('The clinic service is temporarily unavailable.'),{status:response.status});}
  if(!response.ok)throw Object.assign(new Error(payload.error||'Could not complete the request.'),{status:response.status});
  return payload;
}
