import {preparePhoto,validatePhoto} from './photo-compression.mjs';
export {validatePhoto};
const openDB=()=>new Promise((resolve,reject)=>{const request=indexedDB.open('swasthyam-photos',1);request.onupgradeneeded=()=>request.result.createObjectStore('photos');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
export async function photoBlob(id,blob){
  const db=await openDB();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('photos',blob?'readwrite':'readonly');const req=blob?tx.objectStore('photos').put(blob,id):tx.objectStore('photos').get(id);let result;req.onsuccess=()=>result=req.result;tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Photo storage failed.'));});}finally{db.close();}
}
export async function compressPhoto(file){
  validatePhoto(file);
  if(typeof Worker!=='function'||typeof OffscreenCanvas!=='function'||typeof createImageBitmap!=='function')return preparePhoto(file);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./photo-worker.mjs',import.meta.url),{type:'module',name:'photo-compression'});
    const finish=(error,blob)=>{clearTimeout(timeout);worker.terminate();error?reject(error):resolve(blob);};
    const timeout=setTimeout(()=>finish(new Error('Photo preparation timed out. Please try again.')),30000);
    worker.onmessage=({data})=>finish(data.error?new Error(data.error):null,data.blob);
    worker.onerror=event=>{event.preventDefault();finish(new Error('Could not prepare this image. Please try again.'));};
    worker.onmessageerror=()=>finish(new Error('Could not read the prepared image.'));
    try{worker.postMessage(file);}catch(error){finish(error);}
  });
}
