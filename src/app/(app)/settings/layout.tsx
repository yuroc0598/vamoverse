import { SettingsBack } from './settings-back'

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <SettingsBack />
      <div className="space-y-6">{children}</div>
    </div>
  )
}
