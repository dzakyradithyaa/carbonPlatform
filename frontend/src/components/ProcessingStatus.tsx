import { useEffect,useRef,useState } from 'react'
import { api,post } from '../api'
import { Badge,ErrorNote } from './UI'

export default function ProcessingStatus({siteId,scanId,canEdit,onComplete}:{siteId:string;scanId:string;canEdit:boolean;onComplete:()=>void}) {
  const [job,setJob]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0)
  const complete=useRef(onComplete);complete.current=onComplete
  useEffect(()=>{
    let active=true, timer:ReturnType<typeof setTimeout>, sawRunning=false
    setJob(null);setError('')
    async function poll(){try{
      const rows=await api<any[]>(`/jobs?site_id=${siteId}`)
      if(!active)return
      const current=rows.find(r=>r.scan_id===scanId)
      setJob(current||null)
      if(current&&['queued','running'].includes(current.status)){sawRunning=true;timer=setTimeout(poll,2000)}
      else if(sawRunning&&current?.status==='completed')complete.current()
    }catch(e:any){if(active)setError(e.message)}}
    poll();return()=>{active=false;clearTimeout(timer)}
  },[siteId,scanId,revision])
  async function start(){setBusy(true);setError('');try{await post(job?.status==='failed'?`/jobs/${job.id}/retry`:`/scans/${scanId}/prepare`);setRevision(r=>r+1)}catch(e:any){setError(e.message)}finally{setBusy(false)}}
  return <div className="processing-status"><div><strong>Indeks spasial 3D</strong><span>{job?.status==='completed'?'Siap · area pohon dimuat melalui indeks spasial':job?`Percobaan ${job.attempts} · ${Math.round(job.progress*100)}%`:'Siapkan pemuatan area terpilih untuk pemindaian besar.'}</span></div>
    {job&&<Badge value={job.status}/>} {job&&['running','queued'].includes(job.status)&&<progress aria-label="Progres indeks spasial" value={job.progress} max={1}/>}
    {canEdit&&(!job||job.status==='failed')&&<button className="button secondary small" disabled={busy} onClick={start}>{job?'Coba ulang':'Siapkan indeks'}</button>}
    <ErrorNote message={error||job?.error}/>
  </div>
}
