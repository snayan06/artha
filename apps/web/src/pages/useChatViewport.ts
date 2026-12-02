import { useLayoutEffect, useRef, useState } from 'react'

// The history scrolls; the composer occupies a separate row. No guessed composer height.
export function useChatViewport(active: boolean, latest: string, loading: boolean, filter: string) {
  const frame = useRef<HTMLDivElement>(null), history = useRef<HTMLDivElement>(null)
  const following = useRef(true), returnTo = useRef<{id:string; position:number}|null>(null)
  const [away,setAway] = useState(false)
  const [pageFlow,setPageFlow] = useState(false)
  const usePage = useRef(false)
  function jump() {
    const el = history.current
    if (!el) return
    if (usePage.current) frame.current?.querySelector('.money-composer-area')?.scrollIntoView?.({block:'end'})
    else el.scrollTop = el.scrollHeight
    following.current = true; setAway(false)
  }
  function track() {
    const el = history.current
    if (!el) return
    following.current = usePage.current ? el.getBoundingClientRect().bottom <= window.innerHeight + 64 : el.scrollHeight - el.clientHeight - el.scrollTop < 64
    setAway(!following.current)
  }
  function remember(id: string) {
    returnTo.current={id,position:usePage.current ? window.scrollY : history.current?.scrollTop ?? 0}
  }
  useLayoutEffect(() => {
    if (!active || !frame.current) return
    const box=frame.current, vv=window.visualViewport
    function resize() {
      // At large text sizes a fixed composer competes with the answer for the
      // entire screen. Switch to ordinary document reading/scrolling instead.
      const em=parseFloat(getComputedStyle(document.documentElement).fontSize)
      const flow=em>=22 && window.innerWidth/em<32
      if (flow!==usePage.current) {
        usePage.current=flow; setPageFlow(flow)
        box.classList.toggle('money-chat-page-flow',flow)
      }
      if (flow) return
      const bottom=vv ? vv.offsetTop + vv.height : window.innerHeight
      const available=bottom-Math.max(0,box.getBoundingClientRect().top)
      box.style.setProperty('--chat-window',available+'px')
      if (following.current && history.current) history.current.scrollTop=history.current.scrollHeight
    }
    resize()
    const onPageScroll=()=>{if(usePage.current)track()}
    window.addEventListener('scroll',onPageScroll,{passive:true})
    const observer=typeof ResizeObserver==='undefined' ? null : new ResizeObserver(resize)
    if (history.current) observer?.observe(history.current)
    window.addEventListener('resize',resize)
    vv?.addEventListener('resize',resize); vv?.addEventListener('scroll',resize)
    return () => {
      window.removeEventListener('resize',resize)
      window.removeEventListener('scroll',onPageScroll)
      observer?.disconnect()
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
        if (usePage.current) window.scrollTo(0,returnTo.current.position)
        else history.current.scrollTop=returnTo.current.position
        item.focus({preventScroll:true}); item.scrollIntoView?.({block:'nearest'})
      }
      returnTo.current=null; track()
    } else if (following.current) jump()
  },[active,latest,loading,filter,pageFlow])
  return {frame,history,away,jump,track,remember,pageFlow}
}
