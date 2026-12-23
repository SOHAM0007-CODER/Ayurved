import {preparePhoto,validatePhoto} from './photo-compression.mjs';
export {validatePhoto};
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
