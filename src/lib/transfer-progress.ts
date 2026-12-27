import type {UploadTask,SavedUpload} from '../types/discloud';
export type PartPhase='preparing'|'sending'|'confirming';
export function transferStage(phases:Iterable<PartPhase>, retrying:boolean, explicit?:UploadTask['stage']):UploadTask['stage']{
  if(explicit==='verifying'||explicit==='confirmed')return explicit;
  const all=Array.from(phases);
  if(all.includes('sending'))return 'sending';
  if(all.includes('preparing'))return 'preparing';
  if(all.includes('confirming'))return 'confirming';
  if(retrying)return 'retrying';
  return explicit||'preparing';
}
export function restoredTask(saved:SavedUpload):UploadTask{
  const confirmedIndices=[...new Set(saved.parts.map(p=>p.part_index))];
  const uploadedBytes=Math.min(saved.total_size,saved.parts.reduce((sum,p)=>sum+p.size_bytes,0));
  return {localId:'resume:'+saved.id,uploadId:saved.id,file:null,filename:saved.filename,sizeBytes:saved.total_size,parentFolderId:saved.parent_folder_id,
    visibility:saved.visibility,encrypt:!!saved.encrypt_at_rest,status:'needs_file',uploadedParts:confirmedIndices.length,totalParts:saved.total_parts,
    confirmedIndices,uploadedBytes,sentBytes:uploadedBytes,progressPct:saved.total_size?Math.min(99,Math.floor(uploadedBytes/saved.total_size*100)):0,
    transport:saved.transport,speedBps:0,etaSeconds:0};
}
export function normalizeFileName(name:string):string{
  const n=name.replace(/[\r\n\t\0]/g,'').replace(/[\\/]+/g,'_').trim();
  return !n||n==='.'||n==='..'?'untitled':n.slice(0,255);
}
export function markerBuckets(total:number,confirmed:readonly number[],sending:readonly number[],confirming:readonly number[],preparing:readonly number[],max=108){
  const count=Math.min(max,Math.max(0,Math.floor(total)));
  if(count===0)return [];
  const buckets=Array.from({length:count},(_,i)=>({
    count:Math.ceil((i+1)*total/count)-Math.ceil(i*total/count),confirmed:0,sending:0,confirming:0,preparing:0
  }));
  const seen=new Set<number>();
  const add=(indices:readonly number[],phase:'confirmed'|'sending'|'confirming'|'preparing')=>{
    for(const i of indices)if(Number.isInteger(i)&&i>=0&&i<total&&!seen.has(i)){seen.add(i);buckets[Math.floor(i*count/total)][phase]++;}
  };
  add(confirmed,'confirmed');add(confirming,'confirming');add(sending,'sending');add(preparing,'preparing');
  return buckets;
}

/** Re-selected local file must agree with each already persisted plaintext chunk. */
export async function verifyReselectedParts(file:Blob,chunkSize:number,parts:Array<{part_index:number;size_bytes:number;sha256:string}>,stopped:()=>boolean=()=>false){
  for(const part of parts){
    if(stopped())throw new DOMException('Aborted','AbortError');
    const bytes=await file.slice(part.part_index*chunkSize,(part.part_index+1)*chunkSize).arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const sha=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
    if(bytes.byteLength!==part.size_bytes||sha!==part.sha256)throw new Error('Dữ liệu phân đoạn không khớp tệp gốc.');
  }
  if(stopped())throw new DOMException('Aborted','AbortError');
}
