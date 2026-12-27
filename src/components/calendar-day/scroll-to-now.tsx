"use client"
import { useEffect } from 'react'

// Scoped scroll-only behavior: when Day is opened by a Today tap (?now=1),
// set the initial scroll so the current time sits in the top third.
// Renders no visual; every other Day entry is untouched.
export function ScrollToNow({ date, fromMin, toMin, nowMin }: { date: string; fromMin: number; toMin: number; nowMin: number }) {
  useEffect(() => {
    const el = document.querySelector(`[data-day="${date}"]`)
    if (!(el instanceof HTMLElement) || toMin <= fromMin) return
    const ratio = Math.min(0.98, Math.max(0, (nowMin - fromMin) / (toMin - fromMin)))
    const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY + el.scrollHeight * ratio - window.innerHeight / 3)
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top })))
  }, [date, fromMin, toMin, nowMin])
  return <span data-now-scroll={date} data-from={fromMin} data-to={toMin} data-now={nowMin} className="hidden" aria-hidden />
}
