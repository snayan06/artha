import { useLayoutEffect, useRef, useState } from 'react'

// The history scrolls; the composer occupies a separate row. No guessed composer height.
export function useChatViewport(active: boolean, latest: string, loading: boolean, filter: string) {
  const frame = useRef<HTMLDivElement>(null), history = useRef<HTMLDivElement>(null)
  const following = useRef(true), returnTo = useRef<{id:string; position:number}|null>(null)
  const [away,setAway] = useState(false)
  function jump() {
    const el = history.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    following.current = true; setAway(false)
  }
  function track() {
    const el = history.current
    if (!el) return
    following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64
    setAway(!following.current)
  }
  function remember(id: string) {
    returnTo.current={id,position:history.current?.scrollTop ?? 0}
  }
  useLayoutEffect(() => {
    if (!active || !frame.current) return
    const box=frame.current, vv=window.visualViewport
    function resize() {
      const bottom=vv ? vv.offsetTop + vv.height : window.innerHeight
      const available=bottom-Math.max(0,box.getBoundingClientRect().top)
      box.style.setProperty('--chat-window',available+'px')
      if (following.current && history.current) history.current.scrollTop=history.current.scrollHeight
    }
    resize()
    window.addEventListener('resize',resize)
    vv?.addEventListener('resize',resize); vv?.addEventListener('scroll',resize)
    return () => {
      window.removeEventListener('resize',resize)
      vv?.removeEventListener('resize',resize); vv?.removeEventListener('scroll',resize)
    }
  },[active])
  useLayoutEffect(() => {
    following.current=true; setAway(false)
  },[filter])
  useLayoutEffect(() => {
    if (!active || !history.current || loading) return
    if (returnTo.current) {
      const item=document.getElementById('money-turn-'+returnTo.current.id)
      if (item) {
        history.current.scrollTop=returnTo.current.position
        item.focus({preventScroll:true}); item.scrollIntoView?.({block:'nearest'})
      }
      returnTo.current=null; track()
    } else if (following.current) jump()
  },[active,latest,loading,filter])
  return {frame,history,away,jump,track,remember}
}
