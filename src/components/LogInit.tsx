"use client"
import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { installGlobalErrorHandlers } from "@/lib/logger"
import { trackScreen, trackTap } from "@/lib/client/activity"
import { isQrPath } from "@/lib/adult-qr"

function tapName(target: EventTarget | null): string | null {
  const tagged = target instanceof Element ? target.closest("[data-log]") : null
  return tagged && tagged.tagName !== "FORM" ? tagged.getAttribute("data-log") : null
}

export function LogInit() {
  const pathname = usePathname()

  useEffect(() => {
    installGlobalErrorHandlers()
    const onClick = (e: MouseEvent) => {
      const name = tapName(e.target)
      if (name) trackTap(name)
    }
    const onSubmit = (e: SubmitEvent) => {
      const name = e.target instanceof HTMLFormElement ? e.target.getAttribute("data-log") : null
      if (name) trackTap(name, "submit")
    }
    document.addEventListener("click", onClick, true)
    document.addEventListener("submit", onSubmit, true)
    return () => {
      document.removeEventListener("click", onClick, true)
      document.removeEventListener("submit", onSubmit, true)
    }
  }, [])

  useEffect(() => {
    if (pathname && !isQrPath(pathname)) trackScreen(pathname)
  }, [pathname])

  return null
}
