"use client"
import { useEffect } from 'react'

function submitOf(el: Element | null): HTMLElement | null {
  const form = el?.closest('form')
  if (!form) return null
  return [...form.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.type === 'submit') ?? null
}

export function useSubmitAboveKeyboard(): void {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const body = document.body
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      body.style.paddingBottom = inset ? `${inset}px` : ''
      const button = inset ? submitOf(document.activeElement) : null
      if (!button) return
      const bottom = button.getBoundingClientRect().bottom
      const visibleBottom = vv.offsetTop + vv.height - 12
      if (bottom > visibleBottom) window.scrollBy({ top: bottom - visibleBottom, behavior: 'smooth' })
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const later = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(update, 300)
    }
    vv.addEventListener('resize', update)
    document.addEventListener('focusin', later)
    return () => {
      if (timer) clearTimeout(timer)
      vv.removeEventListener('resize', update)
      document.removeEventListener('focusin', later)
      body.style.paddingBottom = ''
    }
  }, [])
}
