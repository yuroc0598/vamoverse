"use client"
import { createRoot } from 'react-dom/client'

export function choose<K extends string>(text: string, choices: Partial<Record<K, string>>, order: K[], title?: string): Promise<K | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (value: K | null) => {
      root.unmount()
      host.remove()
      resolve(value)
    }
    root.render(
      <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          <p className="text-sm">{text}</p>
          <div className="flex flex-col gap-2">
            {order.filter((k) => choices[k]).map((k, i) => (
              <button key={k} type="button" onClick={() => done(k)}
                className={i === 0 ? 'rounded-xl bg-clay-500 px-4 py-2 text-sm font-medium text-white' : 'rounded-xl border px-4 py-2 text-sm font-medium'}>{choices[k]}</button>
            ))}
          </div>
        </div>
      </div>,
    )
  })
}
