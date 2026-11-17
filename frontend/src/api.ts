export class ApiError extends Error { status: number; detail: any; constructor(message:string,status:number,detail:any){super(message);this.status=status;this.detail=detail} }
export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  if (options.method && !['GET','HEAD'].includes(options.method.toUpperCase())) {
    const token = document.cookie.split('; ').find(c => c.startsWith('primestep_csrf='))?.split('=').slice(1).join('=')
    if (token) headers.set('X-CSRF-Token', decodeURIComponent(token))
  }
  const response = await fetch(`/api${path}`, { ...options, headers, credentials: 'same-origin' })
  if (!response.ok) {
    const data = await response.json().catch(() => ({detail: response.statusText}))
    const d = data.detail
    const message = typeof d === 'string' ? d : Array.isArray(d) ? d.map((v:any)=>`${v.loc?.slice(1).join('.') || ''}: ${v.msg}`).join('; ') : d?.message || JSON.stringify(d)
    throw new ApiError(message || 'Permintaan belum berhasil. Coba lagi.', response.status, d)
  }
  if (response.status === 204) return undefined as T
  return response.json()
}
export const post = <T = any>(path: string, body?: unknown) => api<T>(path,{method:'POST',body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body)})
export const patch = <T = any>(path: string, body: unknown) => api<T>(path,{method:'PATCH',body:JSON.stringify(body)})
export const query = (params: Record<string, unknown>) => new URLSearchParams(Object.entries(params).filter(([,v])=>v!==''&&v!=null).map(([k,v])=>[k,String(v)])).toString()
