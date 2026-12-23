const MAX_EDGE=1280;
const MAX_BYTES=300000;
export function validatePhoto(file){
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Choose a JPEG, PNG or WebP photo.');
  if(file.size>20*1024*1024)throw new Error('Please choose a photo smaller than 20 MB.');
}

// Runs in the worker on supported browsers; DOM canvas is a compatibility fallback.
export async function preparePhoto(file){
  validatePhoto(file);
  let bitmap,url;
  try{
    try{bitmap=await createImageBitmap(file);}catch{
      if(typeof document==='undefined')throw new Error('Could not decode this image. Choose another photo.');
      url=URL.createObjectURL(file);const img=new Image();img.src=url;await img.decode();
      bitmap={width:img.naturalWidth,height:img.naturalHeight,image:img,close(){}};
    }
    const scale=Math.min(1,MAX_EDGE/Math.max(bitmap.width,bitmap.height));
    const w=Math.max(1,Math.round(bitmap.width*scale)),h=Math.max(1,Math.round(bitmap.height*scale));
    if(scale<1&&!bitmap.image){
      const resized=await createImageBitmap(bitmap,{resizeWidth:w,resizeHeight:h,resizeQuality:'high'});
      bitmap.close();bitmap=resized;
    }
    const offscreen=typeof OffscreenCanvas==='function';
    const canvas=offscreen?new OffscreenCanvas(w,h):document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const context=canvas.getContext('2d');
    // Filter all source pixels during reduction, avoiding noisy aliased thumbnails.
    context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
    context.drawImage(bitmap.image||bitmap,0,0,w,h);
    for(;;){
      const blob=offscreen?await canvas.convertToBlob({type:'image/webp',quality:.75}):await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.75));
      if(!blob||blob.type!=='image/webp')throw new Error('Could not prepare a WebP image in this browser.');
      if(blob.size<=MAX_BYTES)return blob;
      // Keep quality fixed; unusually detailed/noisy photos get a smaller thumbnail.
      const reduction=Math.min(.9,Math.sqrt(MAX_BYTES/blob.size)*.9);
      canvas.width=Math.max(1,Math.floor(canvas.width*reduction));
      canvas.height=Math.max(1,Math.round(canvas.width*h/w));
      context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
      context.drawImage(bitmap.image||bitmap,0,0,canvas.width,canvas.height);
    }
  }finally{bitmap?.close();if(url)URL.revokeObjectURL(url);}
}
