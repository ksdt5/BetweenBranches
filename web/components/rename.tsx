import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import './rename.css'

type Kind = 'member'|'turn'|'session'
const keyOf = (kind:Kind,id:string) => 'zhijian.label.'+kind+'.'+id
const changed = 'zhijian-alias-changed'
let version = 0
function subscribe(callback:()=>void) {
  const update = () => { version++; callback() }
  window.addEventListener('storage',update)
  window.addEventListener(changed,update)
  return () => {
    window.removeEventListener('storage',update)
    window.removeEventListener(changed,update)
  }
}
const revision = () => version
function read(kind:Kind,id:string,fallback:string) {
  try {
    const value = localStorage.getItem(keyOf(kind,id))?.trim()
    if (value && value.length <= 32) return value
  } catch {}
  return fallback
}
export function useAliases() {
  const n = useSyncExternalStore(subscribe,revision)
  // Stable between edits, including while the playhead is moving.
  return useCallback((kind:Kind,id:string,fallback:string)=>read(kind,id,fallback),[n])
}

export function Rename({kind,id,fallback}:{kind:Kind;id:string;fallback:string}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [error,setError] = useState(false)
  const label = kind === 'session' ? '修改会话名称' : kind === 'turn' ? '修改任务名称' : '修改职责名称'
  function save(value:string) {
    try {
      const key = keyOf(kind,id)
      if (value) localStorage.setItem(key,value)
      else localStorage.removeItem(key)
      window.dispatchEvent(new Event(changed))
      dialog.current?.close()
    } catch { setError(true) }
  }
  return <>
    <button type="button" aria-label={label} title={label} className="ef-edit" onClick={()=>{
      setError(false)
      field.current!.value = read(kind,id,'')
      dialog.current?.showModal()
      field.current!.focus()
      field.current!.select()
    }}>
      <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3 13 13.5 2.5a2.8 2.8 0 0 1 4 4L7 17l-5 1zM11 5l4 4"/>
      </svg>
    </button>
    <dialog ref={dialog} aria-label={label} className="ef-editor">
      <form onSubmit={e=>{e.preventDefault();save(field.current!.value.trim())}}>
        <strong>{label}</strong>
        <input dir="auto" aria-label="自定义短名" ref={field} placeholder={fallback} autoComplete="off" maxLength={kind==='member'?12:32}/>
        <p>仅保存在此浏览器中，原始会话保持不变。</p>
        {error && <p role="alert">浏览器未允许保存，请检查本地存储权限。</p>}
        <footer>
          <button type="button" onClick={()=>save('')}>{kind === 'session' ? '恢复自动' : '恢复默认'}</button>
          <button type="button" onClick={()=>dialog.current?.close()}>取消</button>
          <button type="submit">保存</button>
        </footer>
      </form>
    </dialog>
  </>
}
