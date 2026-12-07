import { SettingsBack } from './settings-back'

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl space-y-4 has-[[data-ep-page]]:max-w-none has-[[data-ep-page]]:space-y-0">
      <SettingsBack />
      <div className="space-y-6 has-[[data-ep-page]]:space-y-0">{children}</div>
    </div>
  )
}
