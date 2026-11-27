"use client"
import { useEffect } from "react"
import { installGlobalErrorHandlers } from "@/lib/logger"

export function LogInit() {
  useEffect(() => {
    installGlobalErrorHandlers()
  }, [])
  return null
}
