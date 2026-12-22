import {preparePhoto} from './photo-compression.mjs';
self.onmessage=async({data:file})=>{
  try{self.postMessage({blob:await preparePhoto(file)});}
  catch(error){self.postMessage({error:error.message||'Could not prepare this image.'});}
};
