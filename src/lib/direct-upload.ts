export interface DirectCredential {id:string; url:string}
let credential:DirectCredential|null=null;
export const DIRECT_CREDENTIAL_EVENT='puchcloud:direct-credential';
export function setDirectCredential(value:DirectCredential|null){
  credential=value;
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(DIRECT_CREDENTIAL_EVENT));
}
export function getDirectCredential(){return credential;}
export class DirectHttpError extends Error{
  constructor(message:string,readonly status:number,readonly retryAfter=0){super(message);}
}
// Reusable Web Worker pool: avoids re-fetching and respawning a new Worker on every single chunk.
const WORKER_POOL_SIZE = 3;
let workerPool: Worker[] = [];
let workerCursor = 0;
let nextReqId = 1;
const pendingWorkerJobs = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function getReusableWorker(): Worker {
  if (workerPool.length < WORKER_POOL_SIZE) {
    const w = new Worker(new URL('./direct-crypto.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const { reqId, error, ...rest } = e.data || {};
      const job = pendingWorkerJobs.get(reqId);
      if (!job) return;
      pendingWorkerJobs.delete(reqId);
      if (error) job.reject(new Error(error));
      else job.resolve(rest);
    };
    w.onerror = () => {
      // Drop broken worker from pool
      workerPool = workerPool.filter((x) => x !== w);
      for (const [id, job] of pendingWorkerJobs.entries()) {
        pendingWorkerJobs.delete(id);
        job.reject(new Error('Web Worker mã hóa gặp sự cố.'));
      }
    };
    workerPool.push(w);
    return w;
  }
  const w = workerPool[workerCursor % workerPool.length];
  workerCursor = (workerCursor + 1) % workerPool.length;
  return w;
}

export function cryptoWorker<T>(message:Record<string,unknown>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
    const reqId = nextReqId++;
    const abort = () => {
      pendingWorkerJobs.delete(reqId);
      reject(new DOMException('Aborted','AbortError'));
    };
    signal.addEventListener('abort',abort,{once:true});
    pendingWorkerJobs.set(reqId, {
      resolve: (v) => { signal.removeEventListener('abort',abort); resolve(v as T); },
      reject: (e) => { signal.removeEventListener('abort',abort); reject(e); },
    });
    const worker = getReusableWorker();
    worker.postMessage({ ...message, reqId });
  });
}
export function sendDirectPart(credential:DirectCredential,blob:Blob,sessionId:string,index:number,sha:string,signal:AbortSignal,report:(size:number)=>void,plainSize:number):Promise<string>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('Aborted','AbortError'));return;}
    // No PuchCloud authorization headers/cookies, no shared webhook, no external proxy.
    const url=new URL(credential.url);
    if(url.protocol!=='https:'||url.hostname!=='discord.com'||url.port||url.username||url.password||!/^\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9._-]{20,120}$/.test(url.pathname)){reject(new Error('Webhook riêng không hợp lệ.'));return;}
    url.search='?wait=true';
    const form=new FormData();
    form.append('files[0]',blob,`pc_${sessionId}_${index}.dchunk`);
    form.append('payload_json',JSON.stringify({content:`pc-direct-v1:${sessionId}:${index}:${sha}`,allowed_mentions:{parse:[]}}));
    const xhr=new XMLHttpRequest();xhr.open('POST',url.href);xhr.withCredentials=false;xhr.timeout=300_000;
    const abort=()=>xhr.abort();signal.addEventListener('abort',abort,{once:true});xhr.onloadend=()=>signal.removeEventListener('abort',abort);
    xhr.upload.onprogress=e=>report(Math.min(plainSize,e.lengthComputable?Math.floor(plainSize*e.loaded/e.total):e.loaded));
    xhr.upload.onload=()=>report(plainSize);
    xhr.onload=()=>{
      let reply:any;try{reply=JSON.parse(xhr.responseText);}catch{}
      if(xhr.status>=200&&xhr.status<300&&/^\d{15,22}$/.test(String(reply?.id))){resolve(String(reply.id));return;}
      if(xhr.status===429){const delay=Math.max(Number(xhr.getResponseHeader('Retry-After')||0),Number(reply?.retry_after||0),1);reject(new DirectHttpError('Discord giới hạn tốc độ.',429,Number.isFinite(delay)?delay:2));return;}
      reject(new DirectHttpError(`Discord phản hồi HTTP ${xhr.status}. Kiểm tra phiên trước khi thử lại.`,xhr.status));
    };
    xhr.onerror=()=>reject(new DirectHttpError('Kết nối trực tiếp không thành công (mạng/CORS). Tắt chế độ trực tiếp và tạo upload mới nếu cần. Không tự gửi lại phần chưa rõ trạng thái.',0));
    xhr.ontimeout=()=>reject(new DirectHttpError('Discord chưa xác nhận phần. Có thể tồn tại một chunk chưa đăng ký.',504));
    xhr.onabort=()=>reject(new DOMException('Aborted','AbortError'));
    xhr.send(form);
  });
}
