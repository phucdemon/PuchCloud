import type { UploadTask,DownloadTask } from '../types/discloud';
import { normalizeFileName,transferStage,verifyReselectedParts,type PartPhase } from './transfer-progress';
import { getDirectCredential, setDirectCredential, cryptoWorker, sendDirectPart, DirectHttpError, type DirectCredential } from './direct-upload';
import { deviceBlockSizeBytes, clampToServerConcurrency } from './device-prefs';

// Hold Bearer access token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  // A renewed token for the same signed-in user keeps the direct credential; signing out drops it.
  if(token===null)setDirectCredential(null);
  inMemoryToken = token;
}

/** Load the signed-in owner's direct-upload webhook (kept only in this tab's memory). */
export async function loadDirectCredential(): Promise<DirectCredential | null> {
  try {
    const res = await apiRequest<{ enabled: boolean; webhook_db_id?: string; url?: string }>('/api/v1/user/direct-upload/credential', { method: 'POST', body: '{}' });
    const value = res.enabled && res.webhook_db_id && res.url ? { id: res.webhook_db_id, url: res.url } : null;
    setDirectCredential(value);
    return value;
  } catch {
    return getDirectCredential();
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

type RestoredSession = { access_token: string; user: import('../types/discloud').UserProfile };
let refreshInFlight: Promise<RestoredSession | null> | null = null;

/** Re-issue the in-memory Bearer token from the HttpOnly session cookie (survives page reloads). */
export function restoreSession(): Promise<RestoredSession | null> {
  if (!refreshInFlight) {
    refreshInFlight = fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-PuchCloud-Session': '1' },
    })
      .then(async (r) => (r.ok ? ((await r.json()) as RestoredSession) : null))
      .catch(() => null)
      .then((session) => {
        if (session?.access_token) setAuthToken(session.access_token);
        return session;
      })
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { rawBody?: boolean } = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!options.rawBody && options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let resp = await fetch(path, {
    ...options,
    headers,
  });

  // An expired access token is renewed once from the session cookie, then the request is retried.
  if (resp.status === 401 && inMemoryToken && headers.get('Authorization') === `Bearer ${inMemoryToken}` && !path.startsWith('/api/v1/auth/')) {
    const restored = await restoreSession();
    if (restored?.access_token) {
      headers.set('Authorization', `Bearer ${restored.access_token}`);
      resp = await fetch(path, { ...options, headers });
    }
  }

  if (!resp.ok) {
    let message = `HTTP ${resp.status}`;
    try {
      const errBody = (await resp.json()) as { error?: string; detail?: string };
      message = errBody.error || errBody.detail || message;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  const ct = resp.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as unknown as T;
}

export async function downloadWithAuth(url: string, filename: string, postBody?: unknown, options?:{signal:AbortSignal;onProgress:(patch:Partial<DownloadTask>)=>void}): Promise<void> {
  const target=new URL(url,window.location.href);
  if(target.origin!==window.location.origin)throw new Error('Không thể gửi xác thực sang domain khác.');
  const blob=await new Promise<Blob>((resolve,reject)=>{
    if(options?.signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
    const xhr=new XMLHttpRequest();xhr.open(postBody!==undefined?'POST':'GET',target.href);xhr.responseType='blob';
    if(inMemoryToken)xhr.setRequestHeader('Authorization',`Bearer ${inMemoryToken}`);
    if(postBody!==undefined)xhr.setRequestHeader('Content-Type','application/json');
    const abort=()=>xhr.abort();options?.signal.addEventListener('abort',abort,{once:true});
    xhr.onloadend=()=>options?.signal.removeEventListener('abort',abort);
    const start=performance.now();let last=0;
    xhr.onprogress=e=>{
      const now=performance.now();if(now-last<160&&e.loaded!==e.total)return;last=now;
      const speed=e.loaded/Math.max(.1,(now-start)/1000);
      const total=e.lengthComputable?e.total:null;
      options?.onProgress({status:'downloading',receivedBytes:e.loaded,totalBytes:total,speedBps:speed,etaSeconds:total!==null&&speed>0?Math.max(0,total-e.loaded)/speed:0});
    };
    xhr.onload=async()=>{
      if(xhr.status>=200&&xhr.status<300&&xhr.response instanceof Blob){resolve(xhr.response);return;}
      let msg=`Download failed (HTTP ${xhr.status})`;try{msg=JSON.parse(await xhr.response.text()).error||msg;}catch{}
      reject(new Error(msg));
    };
    xhr.onerror=()=>reject(new Error('Mất kết nối khi tải xuống.'));
    xhr.onabort=()=>reject(new DOMException('Aborted','AbortError'));
    xhr.send(postBody===undefined?null:JSON.stringify(postBody));
  });
  if(options?.signal.aborted)throw new DOMException('Aborted','AbortError');
  const objUrl=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=objUrl;a.download=filename;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(objUrl),30000);
  options?.onProgress({status:'completed',receivedBytes:blob.size,totalBytes:blob.size,speedBps:0,etaSeconds:0});
}

/** Use browser-native upload progress without copying chunks into ArrayBuffers. */
class PartHttpError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter = 0) { super(message); }
}

function sendPart(url: string, blob: Blob, signal: AbortSignal, report: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('PUT',url);
    // Include both browser transfer and server-side upstream wait. Native timeout is not a per-chunk send budget.
    xhr.timeout = 300_000;
    xhr.setRequestHeader('Content-Type','application/octet-stream');
    if (inMemoryToken) xhr.setRequestHeader('Authorization',`Bearer ${inMemoryToken}`);
    const abort = () => xhr.abort();
    signal.addEventListener('abort',abort,{once:true});
    xhr.onloadend = () => signal.removeEventListener('abort',abort);
    xhr.upload.onprogress = e => report(Math.min(blob.size,e.loaded));
    xhr.upload.onload = () => report(blob.size);
    xhr.onload = () => {
      if (xhr.status>=200 && xhr.status<300) {resolve();return;}
      let message = `HTTP ${xhr.status}`;
      try {message=JSON.parse(xhr.responseText).error || message;} catch { /* Proxy responses may not be JSON. */ }
      const retry = xhr.getResponseHeader('Retry-After');
      const sec = retry ? Number(retry) : 0;
      reject(new PartHttpError(message,xhr.status,Number.isFinite(sec)?Math.max(0,sec):0));
    };
    xhr.onerror = () => reject(new PartHttpError('Mất kết nối. Tiếp tục phiên upload để kiểm tra các phần đã lưu.',0));
    xhr.ontimeout = () => reject(new PartHttpError('Quá thời gian chờ. Tiếp tục phiên upload để kiểm tra các phần đã lưu.',504));
    xhr.onabort = () => reject(new DOMException('Aborted','AbortError'));
    xhr.send(blob);
  });
}

// A shared slot pool allows multi-webhook parallel uploads without overloading the browser.
let slots = 0;
const slotWaiters: Array<() => void> = [];
async function takeSlot(maxSlots = 8): Promise<() => void> {
  if (slots >= maxSlots) await new Promise<void>(resolve=>slotWaiters.push(resolve)); else slots++;
  return () => {const next=slotWaiters.shift();if(next)next();else slots--;};
}

async function confirmPart(url:string,messageId:string,sha256:string,signal:AbortSignal,webhookDbId?:string){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(inMemoryToken?{Authorization:`Bearer ${inMemoryToken}`}:{})},body:JSON.stringify({message_id:messageId,sha256,...(webhookDbId?{webhook_db_id:webhookDbId}:{})}),signal});
  if(response.ok)return;
  let msg='Chưa xác nhận metadata Discord.';try{msg=(await response.json()).error||msg;}catch{}
  const retry=Number(response.headers.get('Retry-After')||2);
  throw new PartHttpError(msg,response.status,Number.isFinite(retry)?retry:2);
}

/** Adaptive resumable uploader. A chunk is durable only after a successful server response. */
export class ResumableUploader {
  private paused=false;
  private aborted=false;
  private running=false;
  private receipts=new Map<number,{messageId:string;sha256:string;webhookDbId?:string}>();
  private wholeSha:string|null=null;
  private validatedFile:File|null=null;
  private activeControllers=new Set<AbortController>();
  private cancelActive(): void {for(const ctrl of this.activeControllers)ctrl.abort();this.activeControllers.clear();}
  public pause(): void {this.paused=true;this.cancelActive();}
  public abort(): void {this.aborted=true;this.cancelActive();}
  public resume(): void {this.paused=false;}

  public async run(task: UploadTask,onUpdate:(patch:Partial<UploadTask>)=>void):Promise<void> {
    if(this.running)return;
    const file=task.file;
    if(!file){onUpdate({status:"needs_file"});return;}
    this.running=true;this.paused=false;this.aborted=false;
    if(this.validatedFile&&this.validatedFile!==file){this.wholeSha=null;this.receipts.clear();}
    let uploadId=task.uploadId;
    let directTargets:DirectCredential[]=[];
    let directTransport:'direct-personal'|'direct-pool'|null=null;
    let directKey:string|undefined;
    let maxConcurrency=4;
    let pacingMs=0;
    const available=getDirectCredential();
    const browserSupportsDirect=window.isSecureContext && typeof Worker!=='undefined';
    try {
      let chunkSize=8*1024*1024;
      let totalParts=Math.max(1,Math.ceil(file.size/chunkSize));
      const completed=new Set<number>();
      onUpdate({status:'uploading',stage:'preparing',error:undefined,speedBps:0,etaSeconds:0,sentBytes:task.uploadedBytes,sendingIndices:[],confirmingIndices:[],preparingIndices:[]});
      if(!uploadId){
        const init=await apiRequest<{upload_id:string;chunk_size:number;total_parts:number;uploaded_parts:number[];transport?:string;direct_key?:string;direct_webhook_id?:string;direct_targets?:DirectCredential[];max_concurrency?:number;pacing_ms?:number}>('/api/v1/uploads',{method:'POST',body:JSON.stringify({filename:file.name,total_size:file.size,mime_type:file.type||'application/octet-stream',parent_folder_id:task.parentFolderId,visibility:task.visibility,...(task.encrypt?{encrypt:true}:{}),conflict_strategy:'rename',prefer_direct:browserSupportsDirect,...(browserSupportsDirect?{chunk_size:deviceBlockSizeBytes()}:{}),...(available&&browserSupportsDirect?{direct_webhook_id:available.id}:{})})});
        uploadId=init.upload_id;chunkSize=init.chunk_size;totalParts=init.total_parts;this.validatedFile=file;
        onUpdate({uploadId});
        if(this.aborted)throw new DOMException("Aborted","AbortError");
        if((init.transport==='direct-personal'||init.transport==='direct-pool') && init.direct_key){
          let targets = Array.isArray(init.direct_targets) && init.direct_targets.length > 0
            ? init.direct_targets
            : [];
          if(targets.length === 0){
            const cfg=await apiRequest<{transport?:'direct-personal'|'direct-pool';direct_key:string;direct_webhook_id:string;direct_targets?:DirectCredential[];max_concurrency?:number;pacing_ms?:number}>(`/api/v1/uploads/${uploadId}/direct-config`,{method:'POST',body:'{}'});
            targets = Array.isArray(cfg.direct_targets) && cfg.direct_targets.length > 0
              ? cfg.direct_targets
              : (available ? [available] : []);
            if(cfg.max_concurrency) init.max_concurrency = cfg.max_concurrency;
            if(cfg.pacing_ms !== undefined) init.pacing_ms = cfg.pacing_ms;
          }
          if(targets.length === 0) throw new Error('Không tìm thấy Discord Webhook khả dụng để tải trực tiếp.');
          directTargets=targets;
          directTransport=init.transport;
          directKey=init.direct_key;
          maxConcurrency=clampToServerConcurrency(Math.min(12, Math.max(1, Number(init.max_concurrency) || 6)));
          pacingMs=Math.max(0, Number(init.pacing_ms) || 0);
        }
        for(const i of init.uploaded_parts)completed.add(i);
      }else{
        const state=await apiRequest<{session:{chunk_size:number;total_parts:number;status:string;filename:string;total_size:number;expires_at:string};uploaded_parts:Array<{part_index:number;sha256:string;size_bytes:number}>;transport?:string;direct_webhook_id?:string}>(`/api/v1/uploads/${uploadId}`);
        if(state.session.status==='completed'){onUpdate({status:'completed',progressPct:100,uploadedBytes:file.size,sentBytes:file.size,uploadedParts:state.session.total_parts,totalParts:state.session.total_parts,stage:'confirmed',etaSeconds:0,confirmedIndices:Array.from({length:state.session.total_parts},(_,i)=>i),sendingIndices:[],confirmingIndices:[],preparingIndices:[]});return;}
        chunkSize=state.session.chunk_size;totalParts=state.session.total_parts;
        if(state.session.status!=='active'||new Date(state.session.expires_at).getTime()<=Date.now())throw new Error('Phiên upload đã hết hạn hoặc bị hủy. Hãy tải lên từ đầu.');
        if(file.size!==state.session.total_size||normalizeFileName(file.name)!==state.session.filename){onUpdate({status:'needs_file',file:null,error:'Tên hoặc kích thước không khớp tệp gốc.'});return;}
        if(this.validatedFile!==file){
          // A resumed file is not trusted just because the name/size match.
          onUpdate({stage:'verifying'});
          try{
            await verifyReselectedParts(file,chunkSize,state.uploaded_parts,()=>this.paused||this.aborted);
          }catch(e){
            if(this.paused||this.aborted)throw e;
            onUpdate({status:'needs_file',file:null,error:e instanceof Error?e.message:'Không thể kiểm tra tệp.'});return;
          }
          this.validatedFile=file;
        }
        if(state.transport==='direct-personal'||state.transport==='direct-pool'){
          const cfg=await apiRequest<{transport?:'direct-personal'|'direct-pool';direct_key:string;direct_webhook_id:string;direct_targets?:DirectCredential[];max_concurrency?:number;pacing_ms?:number}>(`/api/v1/uploads/${uploadId}/direct-config`,{method:'POST',body:'{}'});
          const targets = Array.isArray(cfg.direct_targets) && cfg.direct_targets.length > 0
            ? cfg.direct_targets
            : (available ? [available] : []);
          if(targets.length === 0) throw new Error('Không tìm thấy Discord Webhook để tiếp tục phiên tải trực tiếp.');
          directTargets=targets;
          directTransport=cfg.transport || state.transport;
          directKey=cfg.direct_key;
          maxConcurrency=clampToServerConcurrency(Math.min(12, Math.max(1, Number(cfg.max_concurrency) || 6)));
          pacingMs=Math.max(0, Number(cfg.pacing_ms) || 0);
        }
        for(const p of state.uploaded_parts)completed.add(p.part_index);
      }
      const isDirect = directTargets.length > 0 && Boolean(directKey);
      onUpdate({uploadId,totalParts,uploadedParts:completed.size,transport:isDirect?(directTransport||'direct-personal'):'relay'});
      let wholeHashTask:Promise<string|null>|null=null;
      if(isDirect&&!this.wholeSha){
        const ctrl=new AbortController();this.activeControllers.add(ctrl);
        wholeHashTask=cryptoWorker<{sha256:string}>({type:'hash',file:file},ctrl.signal).then(r=>{this.wholeSha=r.sha256;return r.sha256;}).catch(()=>null).finally(()=>this.activeControllers.delete(ctrl));
      }
      const sizeOf=(i:number)=>Math.max(0,Math.min(chunkSize,file.size-i*chunkSize));
      let confirmed=[...completed].reduce((n,i)=>n+sizeOf(i),0);
      const originalConfirmed=confirmed;
      const inFlight=new Map<number,number>();
      const phases=new Map<number,PartPhase>();
      const pending=Array.from({length:totalParts},(_,i)=>i).filter(i=>!completed.has(i));
      const start=performance.now();let lastReport=0;let limit=isDirect?maxConcurrency:2;let successCount=0;let rateLimited=false;let waitUntil=0;let fatal:Error|null=null;
      const report=(force=false,stage?:UploadTask['stage'])=>{
        const now=performance.now();if(!force && now-lastReport<180)return;lastReport=now;
        const sent=Math.min(file.size,confirmed+[...inFlight.values()].reduce((n,b)=>n+b,0));
        const speed=(sent-originalConfirmed)/Math.max(.1,(now-start)/1000);
        const phaseIndices=(phase:PartPhase)=>[...phases.entries()].filter(([,p])=>p===phase).map(([i])=>i);
        onUpdate({uploadedParts:completed.size,uploadedBytes:confirmed,sentBytes:sent,progressPct:file.size===0?99:Math.min(99,Math.floor(sent/file.size*100)),speedBps:Math.max(0,speed),etaSeconds:speed>0?Math.max(0,file.size-sent)/speed:0,confirmedIndices:[...completed],sendingIndices:phaseIndices('sending'),confirmingIndices:phaseIndices('confirming'),preparingIndices:phaseIndices('preparing'),stage:transferStage(phases.values(),waitUntil>Date.now(),stage)});
      };
      const running=new Map<number,Promise<void>>();
      const confirmingTasks=new Set<Promise<void>>();
      const waitUntilAllowed=async()=>{while(Date.now()<waitUntil&&!this.paused&&!this.aborted)await new Promise(r=>setTimeout(r,Math.min(250,waitUntil-Date.now())));};
      const confirmInBackground=(i:number,plainSize:number,receipt:{messageId:string;sha256:string;webhookDbId?:string})=>{
        const ctrl=new AbortController();this.activeControllers.add(ctrl);
        inFlight.set(i,plainSize);phases.set(i,'confirming');report(true);
        const task=(async()=>{
          try{
            for(let cAttempt=1;cAttempt<=3;cAttempt++){
              if(this.paused||this.aborted||fatal)return;
              try{
                await confirmPart(`/api/v1/uploads/${uploadId}/direct-parts/${i}`,receipt.messageId,receipt.sha256,ctrl.signal,receipt.webhookDbId);
                this.receipts.delete(i);
                completed.add(i);confirmed+=plainSize;successCount++;
                if(rateLimited && successCount>=3){rateLimited=false;limit=maxConcurrency;}
                return;
              }catch(err){
                if(this.paused||this.aborted)return;
                if(err instanceof PartHttpError && err.status===429 && cAttempt<3 && err.retryAfter<=30){
                  await new Promise(r=>setTimeout(r,Math.max(1,err.retryAfter)*1000+250));
                  continue;
                }
                fatal=err instanceof Error?err:new Error('Xác nhận metadata thất bại.');
                return;
              }
            }
          }finally{
            this.activeControllers.delete(ctrl);
            inFlight.delete(i);phases.delete(i);
            report(true);
          }
        })();
        confirmingTasks.add(task);
        void task.finally(()=>confirmingTasks.delete(task));
      };
      const upload=async(i:number)=>{
        const blob=file.slice(i*chunkSize,i*chunkSize+sizeOf(i));
        for(let attempt=1;attempt<=3;attempt++){
          if(this.paused||this.aborted||fatal)return;
          await waitUntilAllowed();
          if(this.paused||this.aborted||fatal)return;
          const release=await takeSlot(isDirect ? Math.max(12, maxConcurrency) : 4);
          if(this.paused||this.aborted||fatal){release();return;}
          const controller=new AbortController();this.activeControllers.add(controller);
          inFlight.set(i,0);phases.set(i,isDirect?'preparing':'sending');const started=performance.now();report(true);
          const updateTransfer=(n:number)=>{inFlight.set(i,n);phases.set(i,n>=blob.size?'confirming':'sending');report();};
          let handedOffToConfirm=false;
          try {
            if(isDirect){
              let receipt=this.receipts.get(i);
              if(!receipt){
                const target=directTargets[(i + attempt - 1) % directTargets.length];
                const encrypted=await cryptoWorker<{sha256:string;blob:Blob}>({type:'encrypt',file:blob,key:directKey,objectKey:`obj/${uploadId}`,index:i},controller.signal);
                phases.set(i,"sending");report(true);
                const messageId=await sendDirectPart(target,encrypted.blob,uploadId!,i,encrypted.sha256,controller.signal,updateTransfer,blob.size);
                receipt={messageId,sha256:encrypted.sha256,webhookDbId:target.id};
                this.receipts.set(i,receipt);
              }
              if(pacingMs>0 && pending.length>0){
                waitUntil=Math.max(waitUntil, Date.now()+pacingMs);
              }
              // Release upload slot immediately so next chunk uploads while Hostinger confirms metadata in parallel!
              handedOffToConfirm=true;
              confirmInBackground(i,blob.size,receipt);
              return;
            } else {
              await sendPart(`/api/v1/uploads/${uploadId}/parts/${i}`,blob,controller.signal,updateTransfer);
              completed.add(i);confirmed+=blob.size;successCount++;
              if(!rateLimited&&successCount>=2&&performance.now()-started<8000)limit=3;
              else if(performance.now()-started>25000)limit=1;
              return;
            }
          }catch(error){
            if(this.paused||this.aborted)return;
            if((error instanceof PartHttpError||error instanceof DirectHttpError)&&error.status===429&&attempt<3&&error.retryAfter<=60){
              rateLimited=true;limit=isDirect?Math.max(2,Math.floor(limit/2)):1;successCount=0;
              waitUntil=Math.max(waitUntil,Date.now()+Math.max(1,error.retryAfter)*1000+250);report(true,'retrying');
            }else{fatal=error instanceof Error?error:new Error('Upload failed');return;}
          }finally{
            this.activeControllers.delete(controller);
            if(!handedOffToConfirm){inFlight.delete(i);phases.delete(i);}
            release();report(true);
          }
        }
      };
      report(true);
      while((pending.length||running.size)&&!this.aborted&&!this.paused){
        while(!fatal&&!this.aborted&&!this.paused&&pending.length&&running.size<limit){const i=pending.shift()!;running.set(i,upload(i).finally(()=>running.delete(i)));}
        if(!running.size)break;
        await Promise.race(running.values());
      }
      await Promise.all(running.values());
      if(confirmingTasks.size>0) await Promise.all([...confirmingTasks]);
      if(this.aborted){if(uploadId)await apiRequest(`/api/v1/uploads/${uploadId}`,{method:'DELETE'}).catch(()=>{});onUpdate({status:'aborted'});return;}
      if(this.paused){onUpdate({status:'paused',stage:'sending'});return;}
      if(fatal)throw fatal;
      report(true,'verifying');
      if(isDirect&&!this.wholeSha){
        if(wholeHashTask)await wholeHashTask;
        if(!this.wholeSha)throw new Error('Chưa tính được SHA-256 toàn tệp. Tiếp tục upload để thử lại.');
      }
      if(this.aborted){if(uploadId)await apiRequest(`/api/v1/uploads/${uploadId}`,{method:'DELETE'}).catch(()=>{});onUpdate({status:'aborted'});return;}
      if(this.paused){onUpdate({status:'paused'});return;}
      await apiRequest(`/api/v1/uploads/${uploadId}/complete`,{method:'POST',body:JSON.stringify(isDirect?{sha256:this.wholeSha}:{})});
      onUpdate({status:'completed',progressPct:100,uploadedParts:totalParts,uploadedBytes:file.size,sentBytes:file.size,stage:'confirmed',etaSeconds:0,confirmedIndices:Array.from({length:totalParts},(_,i)=>i),sendingIndices:[],confirmingIndices:[],preparingIndices:[]});
    }catch(error){
      if(this.aborted){if(uploadId)await apiRequest(`/api/v1/uploads/${uploadId}`,{method:'DELETE'}).catch(()=>{});onUpdate({status:'aborted'});}
      else if(this.paused)onUpdate({status:'paused'});
      else onUpdate({status:'error',error:error instanceof Error?error.message:'Upload failed'});
    }finally{this.cancelActive();this.running=false;}
  }
}
