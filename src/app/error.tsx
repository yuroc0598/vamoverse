"use client"
import { useEffect } from "react"
import { logger } from "@/lib/logger"
import { Button } from "@/components/ui/button"

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    logger.error("react.render_error", { err: error, digest: error.digest })
  }, [error])

  const down = error.name === 'ServerDownError'
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="text-4xl">🎾</div>
      <h1 className="text-lg font-semibold">{down ? 'The server is not answering' : 'Net cord — something broke'}</h1>
      <p className="text-sm text-muted-foreground max-w-sm">
        {down
          ? 'Vamoverse could not reach its server. Check your connection, then try again.'
          : 'We hit an unexpected error. It\'s been logged. Try again?'}
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  )
}
