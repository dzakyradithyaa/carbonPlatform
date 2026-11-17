import { useEffect, useState } from 'react'
import { api, post, query } from '../api'
import { formatNumber, type Site, type Survey } from '../types'
import { Empty, ErrorNote, Field, Modal } from './UI'

export function EstimateImportModal({site,survey,models,onClose,onSaved}:{site:Site;survey:Survey;models:any[];onClose:()=>void;onSaved:()=>void}) {
  const [modelId,setModelId]=useState(models.find(m=>m.status==='approved')?.id||'')
  const [records,setRecords]=useState<any[]>([]),[source,setSource]=useState(''),[reference,setReference]=useState(''),[uncertainty,setUncertainty]=useState('')
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[filename,setFilename]=useState(''),[requestId]=useState(()=>crypto.randomUUID())
  const model=models.find(m=>m.id===modelId)
  async function preview(file:File) {
    setError('');setRecords([]);setFilename(file.name)
    try {
      if(file.size>20*1024*1024) throw new Error('Berkas harus lebih kecil dari 20 MB.')
      const parsed=JSON.parse(await file.text()), rows=Array.isArray(parsed)?parsed:parsed.records
      if(!Array.isArray(rows)||!rows.length||rows.length>10000) throw new Error('Berkas harus berisi 1–10.000 hasil dalam array JSON atau objek records.')
      const seen=new Set<string>()
      rows.forEach((r:any,i:number)=>{
        if(!r||typeof r.tree_id!=='string'||typeof r.observation_id!=='string') throw new Error(`Baris ${i+1}: tree_id dan observation_id wajib diisi.`)
        if(typeof r.carbon_kg!=='number'||!Number.isFinite(r.carbon_kg)||r.carbon_kg<0) throw new Error(`Baris ${i+1}: carbon_kg harus berupa angka nonnegatif.`)
        if(r.units!=='kgC') throw new Error(`Baris ${i+1}: units harus kgC. Konversikan satuan sebelum impor.`)
        if(seen.has(r.tree_id)) throw new Error(`Baris ${i+1}: pohon muncul lebih dari satu kali.`)
        seen.add(r.tree_id)
      })
      setRecords(rows)
    } catch(e:any) {setError(e.message)}
  }
  async function save() {
    setError('');setBusy(true)
    try {
      await post('/carbon/estimates/import',{site_id:site.id,survey_id:survey.id,model_id:modelId,idempotency_key:requestId,
        records:records.map(r=>({...r,pool:r.pool||model.pool,provenance:{...r.provenance,source,method_reference:reference,source_filename:filename,...(uncertainty?{uncertainty_method:uncertainty}:{})}}))})
      onSaved()
    } catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  return <Modal title="Impor hasil penelitian" subtitle={survey.name} wide onClose={onClose}><form onSubmit={e=>{e.preventDefault();save()}}>
    <Field label="Versi model yang disetujui"><select required value={modelId} onChange={e=>setModelId(e.target.value)}><option value="">Pilih model</option>{models.filter(m=>m.status==='approved').map(m=><option key={m.id} value={m.id}>{m.name} · {m.version}</option>)}</select></Field>
    <Field label="Berkas hasil JSON" hint="Gunakan ID pohon dan ID pengamatan dari ekspor inventaris survei ini."><input type="file" accept=".json,application/json" required onChange={e=>{const file=e.target.files?.[0];if(file)preview(file)}}/></Field>
    <details><summary>Contoh format berkas</summary><pre className="json-preview">{JSON.stringify([{tree_id:'ID dari inventaris',observation_id:'ID pengamatan terkini',carbon_kg:125.3,stddev_kg:12.5,units:'kgC'}],null,2)}</pre><p className="footnote">stddev_kg boleh kosong/null jika belum dinilai. Biomassa opsional memakai biomass_kg (kg biomassa kering). Hasil masuk sebagai draf untuk ditinjau.</p></details>
    <Field label="Sumber hasil / identitas proses"><input required minLength={3} value={source} onChange={e=>setSource(e.target.value)} placeholder="Nama dataset, versi kode, dan nomor proses"/></Field>
    <Field label="Referensi metode"><textarea required minLength={5} rows={2} value={reference} onChange={e=>setReference(e.target.value)}/></Field>
    <Field label="Metode ketidakpastian" hint="Wajib bila hasil memuat simpangan baku."><textarea required={records.some(r=>r.stddev_kg!=null&&!r.provenance?.uncertainty_method)} rows={2} value={uncertainty} onChange={e=>setUncertainty(e.target.value)}/></Field>
    {records.length>0&&<><p>{records.length} hasil siap diperiksa. Server memeriksa kecocokan situs, survei, revisi pengamatan, dan model sebelum menyimpan seluruh batch.</p><div className="table-scroll"><table><thead><tr><th>ID pohon</th><th>Karbon (kg C)</th><th>SD (kg C)</th></tr></thead><tbody>{records.slice(0,10).map(r=><tr key={r.tree_id}><td>{r.tree_id}</td><td>{formatNumber(r.carbon_kg)}</td><td>{formatNumber(r.stddev_kg)}</td></tr>)}</tbody></table></div></>}
    <ErrorNote message={error}/><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Batal</button><button className="button primary" disabled={busy||!records.length||!modelId}>{busy?'Mengimpor…':'Simpan hasil draf'}</button></div>
  </form></Modal>
}

export function ConditioningModal({estimate,surveys,onClose,onSaved}:{estimate:any;surveys:Survey[];onClose:()=>void;onSaved:()=>void}) {
  const [priors,setPriors]=useState<any[]>([]),[priorId,setPriorId]=useState(''),[noise,setNoise]=useState(''),[independent,setIndependent]=useState(false),[reason,setReason]=useState(''),[reference,setReference]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{let active=true;api<any[]>(`/carbon/estimates?${query({site_id:estimate.site_id,tree_id:estimate.tree_id})}`).then(rows=>{
    const currentDate=surveys.find(s=>s.id===estimate.survey_id)?.acquired_at||''
    const usable=rows.filter(r=>r.id!==estimate.id&&r.status==='approved'&&!r.stale&&r.model_id===estimate.model_id&&r.pool===estimate.pool&&r.stddev_kg!=null&&(surveys.find(s=>s.id===r.survey_id)?.acquired_at||'9999')<currentDate)
    if(active){setPriors(usable);setPriorId(usable[0]?.id||'')}
  }).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[estimate.id])
  async function save(){setError('');setBusy(true);try{await post('/carbon/condition',{estimate_id:estimate.id,prior_estimate_id:priorId,process_sd_kg_per_sqrt_year:Number(noise),assume_independent_measurement_prior:independent,assumption_justification:reason,method_reference:reference});onSaved()}catch(e:any){setError(e.message)}finally{setBusy(false)}}
  return <Modal title="Gunakan pengamatan historis" subtitle={`${estimate.tree_tag} · hasil baru disimpan sebagai draf`} onClose={onClose}><form onSubmit={e=>{e.preventDefault();save()}}>
    <div className="info-note">Metode riset Gaussian dengan prior tanpa tren pertumbuhan. Hasil berbagi informasi dengan prior; asumsi independensi tidak boleh digunakan lagi saat membandingkan posterior terhadap prior tersebut.</div>
    <Field label="Estimasi referensi terdahulu"><select required value={priorId} onChange={e=>setPriorId(e.target.value)}><option value="">Pilih hasil disetujui</option>{priors.map(p=><option value={p.id} key={p.id}>{surveys.find(s=>s.id===p.survey_id)?.name} · {formatNumber(p.carbon_kg)} kg C · SD {formatNumber(p.stddev_kg)}</option>)}</select></Field>
    {!priors.length&&<Empty title="Belum ada prior yang memenuhi syarat">Diperlukan hasil terdahulu dengan model dan pool yang sama, simpangan baku, serta pengamatan yang masih berlaku.</Empty>}
    <Field label="SD proses (kg C per akar tahun)"><input type="number" min="0" step="any" required value={noise} onChange={e=>setNoise(e.target.value)}/></Field>
    <label className="checkbox-label"><input type="checkbox" required checked={independent} onChange={e=>setIndependent(e.target.checked)}/>Kesalahan pengukuran saat ini dan prior diasumsikan independen</label>
    <Field label="Dasar ilmiah asumsi tersebut"><textarea required minLength={20} rows={3} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
    <Field label="Referensi metode penelitian"><textarea required minLength={10} rows={2} value={reference} onChange={e=>setReference(e.target.value)}/></Field>
    <ErrorNote message={error}/><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Batal</button><button className="button primary" disabled={busy||!priorId}>{busy?'Menghitung…':'Buat estimasi terkondisi'}</button></div>
  </form></Modal>
}
