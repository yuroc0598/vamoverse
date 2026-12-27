import { BackLink } from '@/components/back-to-me'

export function NewFormHead({ backHref, backLabel, title }: { backHref: string; backLabel: string; title: string }) {
  return (
    <div className="flex items-center gap-3">
      <BackLink href={backHref} label={backLabel} round />
      <h1 className="text-lg font-bold">{title}</h1>
    </div>
  )
}
