import React,{useEffect,useRef,useState} from 'react';
import {ArrowDownToLine,ArrowUpToLine,CheckCircle2,ChevronDown,ChevronUp,FileUp,Pause,Play,RefreshCw,Trash2,X,UploadCloud} from 'lucide-react';
import {formatBytes,formatSpeed,formatEta} from '../i18n/translations';
import type {DownloadTask,Language,UploadTask} from '../types/discloud';
import {markerBuckets} from '../lib/transfer-progress';

const terminal=(status:string)=>status==='completed'||status==='aborted';
const action='p-1.5 rounded-md text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-40 disabled:cursor-default';
const small='text-[11px] font-medium text-slate-500 dark:text-slate-400';
const card='rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/55 px-3.5 py-3 space-y-2';

function ProgressBar({value,confirmed,done,label}:{value:number|null;confirmed?:number;done:boolean;label:string}){
  return <div className="flex items-center gap-2.5">
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value??undefined} className="relative h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 flex-1 overflow-hidden">
      {value===null?<div className="h-full bg-blue-500/80 rounded-full w-1/3 animate-pulse"/>:<>
        <div className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-150 ${done?'bg-emerald-500':'bg-blue-500'}`} style={{width:`${Math.max(0,Math.min(100,value))}%`}}/>
        {confirmed!==undefined&&!done&&<div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500 transition-[width] duration-150" style={{width:`${Math.max(0,Math.min(100,confirmed))}%`}}/>}
      </>}
    </div>
    <span className="w-10 text-right text-[11px] text-slate-600 dark:text-slate-300 tabular-nums font-medium">{value===null?'—':`${value}%`}</span>
  </div>;
}

function Chunks({task,vi}:{task:UploadTask;vi:boolean}){
  if(task.totalParts===0)return null;
  const buckets=markerBuckets(task.totalParts,task.confirmedIndices??[],task.sendingIndices??[],task.confirmingIndices??[],task.preparingIndices??[]);
  return <div className="space-y-1.5">
    <div className="flex gap-[2px] items-center" role="img" aria-label={`${task.uploadedParts}/${task.totalParts} ${vi?'phân đoạn đã xác nhận':'confirmed chunks'}`}>
      {buckets.map((b,i)=>{
        const green=b.confirmed/b.count*100,blue=b.sending/b.count*100,amber=b.confirming/b.count*100,violet=b.preparing/b.count*100;
        return <div key={i} className="flex-1 max-w-[10px] h-[5px] rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex" title={`${b.confirmed}/${b.count} ${vi?'đã lưu':'saved'}`}>
          <span className="bg-emerald-500 h-full" style={{width:`${green}%`}}/><span className="bg-blue-500 h-full" style={{width:`${blue}%`}}/><span className="bg-amber-400 h-full" style={{width:`${amber}%`}}/><span className="bg-violet-400 h-full" style={{width:`${violet}%`}}/>
        </div>;
      })}
    </div>
    {task.status==='uploading'&&<div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
      <span className="flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full bg-emerald-500"/>{vi?'Đã lưu':'Saved'} {task.uploadedParts}</span>
      {!!task.sendingIndices?.length&&<span className="flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full bg-blue-500"/>{task.sendingIndices.length} {vi?'đang gửi':'sending'}</span>}
      {!!task.confirmingIndices?.length&&<span className="flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full bg-amber-400"/>{task.confirmingIndices.length} {vi?'chờ xác nhận':'confirming'}</span>}
      {!!task.preparingIndices?.length&&<span className="flex items-center gap-1"><i className="w-1.5 h-1.5 rounded-full bg-violet-400"/>{task.preparingIndices.length} {vi?'đang mã hóa':'encrypting'}</span>}
    </div>}
  </div>;
}

type Props={
  uploads:UploadTask[];downloads:DownloadTask[];lang:Language;offsetBottom:boolean;
  onPause:(id:string)=>void;onResume:(id:string)=>void;onReselect:(id:string,file:File)=>void;
  onCancelUpload:(id:string)=>void;onCancelDownload:(id:string)=>void;onRetryDownload:(id:string)=>void;
  onCancelAll:()=>void;onClearDone:()=>void;
  onCollapsedChange?:(collapsed:boolean)=>void;
};
export function TransferTray(p:Props){
  const vi=p.lang==='vi';
  const [tab,setTab]=useState<'uploads'|'downloads'>('uploads');
  const isPhone=()=>typeof window!=='undefined'&&window.matchMedia('(max-width: 639px)').matches;
  const [collapsed,setCollapsed]=useState(()=>isPhone());
  useEffect(()=>{p.onCollapsedChange?.(collapsed);},[collapsed]);
  const input=useRef<HTMLInputElement>(null),selectId=useRef<string|null>(null);
  const nextUpload=p.uploads[0]?.localId,nextDownload=p.downloads[0]?.localId;
  useEffect(()=>{if(nextUpload){setTab('uploads');setCollapsed(isPhone());}},[nextUpload]);
  useEffect(()=>{if(nextDownload){setTab('downloads');setCollapsed(isPhone());}},[nextDownload]);
  const active=[...p.uploads,...p.downloads].filter(t=>!terminal(t.status)).length;
  const anyDone=[...p.uploads,...p.downloads].some(t=>terminal(t.status));
  if(!p.uploads.length&&!p.downloads.length)return null;
  const selectFile=(id:string)=>{selectId.current=id;if(input.current){input.current.value='';input.current.click();}};
  // Phone, collapsed: a slim pill to the left of the "+" button so both stay reachable.
  if(collapsed&&isPhone()){
    const live=[...p.uploads.filter(t=>!terminal(t.status))];
    const liveDl=p.downloads.filter(t=>!terminal(t.status));
    const size=live.reduce((n,t)=>n+t.sizeBytes,0)+liveDl.reduce((n,t)=>n+(t.totalBytes||0),0);
    const sent=live.reduce((n,t)=>n+(t.status==='uploading'?(t.sentBytes??t.uploadedBytes):t.uploadedBytes),0)+liveDl.reduce((n,t)=>n+t.receivedBytes,0);
    const speed=live.reduce((n,t)=>n+(t.status==='uploading'?t.speedBps:0),0)+liveDl.reduce((n,t)=>n+(t.status==='downloading'?t.speedBps:0),0);
    const needs=p.uploads.some(t=>t.status==='needs_file'||t.status==='error');
    const pct=active?Math.min(99,size?Math.floor(sent/size*100):0):100;
    const first=live[0]?.filename||liveDl[0]?.filename||p.uploads[0]?.filename||p.downloads[0]?.filename||'';
    const label=!active?(vi?'Đã xong':'Done'):needs?(vi?'Cần xử lý':'Needs attention'):live.length&&!liveDl.length?(vi?`Đang tải lên ${live.length} tệp`:`Uploading ${live.length}`):(vi?`Đang truyền ${active} tệp`:`Transferring ${active}`);
    return <button type="button" onClick={()=>setCollapsed(false)} aria-label={vi?'Mở bảng truyền tệp':'Expand transfers'}
      className="fixed z-40 left-3 right-[84px] p-3 rounded-2xl bg-slate-900 border border-slate-700 text-white shadow-2xl text-left lg:hidden"
      style={{bottom:'calc(env(safe-area-inset-bottom) + 76px)'}}>
      <input ref={input} type="file" className="hidden" onChange={e=>{const f=e.target.files?.[0];if(f&&selectId.current)p.onReselect(selectId.current,f);selectId.current=null;}}/>
      <span className="flex items-center justify-between gap-2 mb-1.5">
        <span className="flex items-center gap-2 min-w-0">
          <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${needs?'bg-amber-500':!active?'bg-emerald-600':'bg-blue-600 animate-pulse'}`}>{!active?<CheckCircle2 size={16}/>:<UploadCloud size={16}/>}</span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold truncate">{first||label}</span>
            <span className="block text-[10px] text-slate-400 truncate tabular-nums">{label}{speed>0?` • ${formatSpeed(speed)}`:''}</span>
          </span>
        </span>
        <span className="text-xs font-mono font-bold text-blue-400 shrink-0">{pct}%</span>
      </span>
      <span className="block w-full h-1.5 bg-slate-700 rounded-full overflow-hidden"><span className={`block h-full rounded-full ${needs?'bg-amber-400':!active?'bg-emerald-500':'bg-blue-500'} transition-[width] duration-300`} style={{width:`${pct}%`}}/></span>
    </button>;
  }
  return <section aria-label={vi?'Tiến trình truyền tệp':'File transfers'} className={`fixed z-40 right-3 sm:right-5 w-[430px] max-w-[calc(100vw-24px)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-[0_14px_42px_-12px_rgba(15,23,42,.25)] overflow-hidden ${p.offsetBottom?'bottom-20':'bottom-4'} max-lg:bottom-[calc(env(safe-area-inset-bottom)+66px)] sm:max-lg:right-[88px] max-sm:right-2 max-sm:left-2 max-sm:w-auto max-sm:max-w-none max-sm:max-h-[60dvh] max-sm:overflow-y-auto`}>
    <input ref={input} type="file" className="hidden" onChange={e=>{const f=e.target.files?.[0];if(f&&selectId.current)p.onReselect(selectId.current,f);selectId.current=null;}}/>
    <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 dark:border-slate-800">
      <div className="flex items-center gap-2 min-w-0">
        <span className="grid place-items-center rounded-lg w-8 h-8 bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300"><ArrowUpToLine size={16}/></span>
        <h3 className="font-semibold text-[13px] text-slate-900 dark:text-slate-100 whitespace-nowrap">{vi?'Đang truyền':'Transfers'} ({active})</h3>
      </div>
      <div className="flex gap-2 sm:gap-3 items-center shrink-0 text-[11px]">
        <button onClick={()=>{if(window.confirm(vi?'Hủy tất cả phiên truyền chưa hoàn tất?':'Cancel all unfinished transfers?'))p.onCancelAll();}} disabled={!active} className="font-medium text-rose-600 dark:text-rose-400 disabled:opacity-40 cursor-pointer">{vi?'Hủy tất cả':'Cancel all'}</button>
        <button onClick={p.onClearDone} disabled={!anyDone} className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 disabled:opacity-40 cursor-pointer"><Trash2 size={12}/>{vi?'Xóa đã xong':'Clear done'}</button>
        <button className={action} aria-expanded={!collapsed} aria-label={collapsed?(vi?'Mở bảng truyền tệp':'Expand transfers'):(vi?'Thu gọn bảng':'Collapse transfers')} onClick={()=>setCollapsed(v=>!v)}>{collapsed?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
      </div>
    </header>
    {!collapsed&&<>
      <div role="tablist" aria-label={vi?'Loại truyền':'Transfer type'} className="grid grid-cols-2 gap-1 mx-3 mt-2.5 mb-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
        {(['uploads','downloads'] as const).map(k=><button key={k} role="tab" aria-selected={tab===k} onClick={()=>setTab(k)} className={`flex justify-center items-center gap-1.5 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors ${tab===k?'bg-blue-600 text-white shadow-sm':'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}`}>{k==='uploads'?<ArrowUpToLine size={13}/>:<ArrowDownToLine size={13}/>} {k==='uploads'?(vi?'Tải lên':'Uploads'):(vi?'Tải xuống':'Downloads')} ({p[k].length})</button>)}
      </div>
      <div role="tabpanel" className="px-3 pb-3 pt-1 space-y-2 max-h-[min(48vh,390px)] overflow-y-auto">
        {p[tab].length===0&&<p className="text-xs text-slate-400 text-center py-7">{vi?'Chưa có tác vụ nào':'No transfers yet'}</p>}
        {tab==='uploads'&&p.uploads.map(t=>{
          const done=t.status==='completed',pending=t.status==='needs_file',failed=t.status==='error';
          const sent=t.status==='uploading'?(t.sentBytes??t.uploadedBytes):t.uploadedBytes;
          const pct=done?100:t.sizeBytes?Math.min(99,Math.floor(sent/t.sizeBytes*100)):t.progressPct;
          const confirmed=t.sizeBytes?Math.min(100,t.uploadedBytes/t.sizeBytes*100):0;
          const status=done?(vi?'Hoàn tất':'Completed'):pending?(vi?'Cần chọn lại tệp':'Select file again'):failed?(vi?'Lỗi tải lên':'Upload failed'):t.status==='aborted'?(vi?'Đã hủy':'Canceled'):t.status==='paused'?(vi?'Tạm dừng':'Paused'):t.stage==='verifying'?(vi?'Kiểm tra dữ liệu':'Verifying'):t.stage==='retrying'?(vi?'Đợi giới hạn tốc độ':'Rate limited'):t.stage==='confirming'?(vi?'Đang xác nhận':'Confirming'):t.stage==='preparing'?(vi?'Đang chuẩn bị':'Preparing'):(vi?'Đang tải lên':'Uploading');
          return <article key={t.localId} className={card}>
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate" title={t.filename}>{t.filename}</span>
              <div className="flex items-center shrink-0">
                {t.status==='uploading'&&<button className={action} aria-label={vi?'Tạm dừng':'Pause'} onClick={()=>p.onPause(t.localId)}><Pause size={14}/></button>}
                {t.status==='paused'&&<button className={action} aria-label={vi?'Tiếp tục':'Resume'} onClick={()=>p.onResume(t.localId)}><Play size={14}/></button>}
                {failed&&<button className={action} aria-label={vi?'Thử lại':'Retry'} onClick={()=>p.onResume(t.localId)}><RefreshCw size={14}/></button>}
                {!terminal(t.status)&&<button className={action} aria-label={vi?'Hủy tải lên':'Cancel upload'} onClick={()=>p.onCancelUpload(t.localId)}><X size={14}/></button>}
                {done&&<CheckCircle2 size={16} className="text-emerald-500"/>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>{formatBytes(sent,p.lang)} / {formatBytes(t.sizeBytes,p.lang)}</span>
              <span>{t.totalParts?t.uploadedParts+'/'+t.totalParts:'—'} {vi?'phân đoạn':'chunks'}</span>
              {t.transport==='direct-personal'&&<span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">{vi?'Trực tiếp Webhook riêng':'Direct Personal'}</span>}
              {t.transport==='direct-pool'&&<span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold">{vi?'Trực tiếp Pool':'Direct Pool'}</span>}
              <span className={`font-medium ${done?'text-emerald-600 dark:text-emerald-400':pending||t.stage==='retrying'?'text-amber-600 dark:text-amber-400':failed?'text-rose-600 dark:text-rose-400':'text-blue-600 dark:text-blue-400'}`}>{status}</span>
            </div>
            <ProgressBar value={pct} confirmed={confirmed} done={done} label={t.filename}/>
            <Chunks task={t} vi={vi}/>
            {t.status==='uploading'&&t.speedBps>0&&<p className={small}>{formatSpeed(t.speedBps)} · ETA {formatEta(t.etaSeconds)} · {vi?'Đã lưu':'Saved'} {formatBytes(t.uploadedBytes,p.lang)}</p>}
            {pending&&<div className="space-y-1.5">
              <p className="text-[11px] text-amber-700 dark:text-amber-300">{vi?'Trình duyệt cần quyền đọc lại tệp gốc để tiếp tục.':'Select the original file to continue.'}{t.transport==='direct-personal'&&(vi?' Kích hoạt lại webhook riêng nếu cần.':' Reactivate your private webhook if needed.')}</p>
              <button onClick={()=>selectFile(t.localId)} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold px-2.5 py-1.5 cursor-pointer"><FileUp size={13}/>{vi?'Chọn lại tệp':'Select file again'}</button>
            </div>}
            {t.error&&<p className="text-[11px] text-rose-600 dark:text-rose-400 break-words">{t.error}</p>}
          </article>;
        })}
        {tab==='downloads'&&p.downloads.map(t=>{
          const done=t.status==='completed';
          const value=done?100:t.totalBytes===null?null:t.totalBytes?Math.min(99,Math.floor(t.receivedBytes/t.totalBytes*100)):0;
          return <article key={t.localId} className={card}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate" title={t.filename}>{t.filename}</span>
              <div className="flex shrink-0 items-center">{done?<CheckCircle2 size={16} className="text-emerald-500"/>:<>
                {t.status==='error'&&<button onClick={()=>p.onRetryDownload(t.localId)} className={action} aria-label={vi?'Thử lại':'Retry'}><RefreshCw size={14}/></button>}
                {(t.status==='downloading'||t.status==='queued')&&<button onClick={()=>p.onCancelDownload(t.localId)} className={action} aria-label={vi?'Hủy tải xuống':'Cancel download'}><X size={14}/></button>}
              </>}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{formatBytes(t.receivedBytes,p.lang)} / {t.totalBytes===null?'—':formatBytes(t.totalBytes,p.lang)}</span>
              <span className={`font-medium ${done?'text-emerald-600 dark:text-emerald-400':t.status==='error'?'text-rose-600':'text-blue-600 dark:text-blue-400'}`}>{done?(vi?'Hoàn tất':'Completed'):t.status==='aborted'?(vi?'Đã hủy':'Canceled'):t.status==='error'?(vi?'Lỗi tải xuống':'Download failed'):(vi?'Đang tải xuống':'Downloading')}</span>
            </div>
            <ProgressBar value={value} done={done} label={t.filename}/>
            {t.status==='downloading'&&t.speedBps>0&&<p className={small}>{formatSpeed(t.speedBps)}{t.totalBytes!==null?` · ETA ${formatEta(t.etaSeconds)}`:''}</p>}
            {t.error&&<p className="text-[11px] text-rose-600 dark:text-rose-400 break-words">{t.error}</p>}
          </article>;
        })}
      </div>
    </>}
  </section>;
}
