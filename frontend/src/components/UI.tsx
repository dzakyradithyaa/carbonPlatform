import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X, LoaderCircle, AlertCircle, Leaf, ChevronRight } from 'lucide-react'
import { statusLabels, conditionLabels } from '../types'

export function Spinner({label='Memuat data…'}:{label?:string}) {return <div className="loading"><LoaderCircle className="spin" size={22}/><span>{label}</span></div>}
export function Empty({title,children,icon}:{title:string;children?:ReactNode;icon?:ReactNode}) {return <div className="empty"><div className="empty-icon">{icon||<Leaf size={30}/>}</div><strong>{title}</strong>{children&&<p>{children}</p>}</div>}
export function ErrorNote({message}:{message:string}) {return message ? <div role="alert" className="error-note"><AlertCircle size={17}/><span>{message}</span></div>:null}
export function Badge({value,label}:{value:string;label?:string}) {return <span className={`badge badge-${value}`}><span/>{label||statusLabels[value]||conditionLabels[value]||value}</span>}
export function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}) {return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>}
export function Modal({title,subtitle,children,onClose,wide=false}:{title:string;subtitle?:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref=useRef<HTMLDivElement>(null)
  const closeRef=useRef(onClose);closeRef.current=onClose
  useEffect(()=>{const previous=document.activeElement as HTMLElement;const el=ref.current;el?.querySelector<HTMLElement>('input,select,textarea,button')?.focus();const handler=(e:KeyboardEvent)=>{if(e.key==='Escape')closeRef.current();if(e.key==='Tab'&&el){const all=[...el.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')];const first=all[0],last=all.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}};document.addEventListener('keydown',handler);return()=>{document.removeEventListener('keydown',handler);previous?.focus()}},[])
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide?'modal-wide':''}`}><div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-button" aria-label="Tutup dialog" onClick={onClose}><X size={20}/></button></div>{children}</div></div>
}
export function SectionLink({children,onClick}:{children:ReactNode;onClick:()=>void}){return <button className="section-link" onClick={onClick}>{children}<ChevronRight size={16}/></button>}
