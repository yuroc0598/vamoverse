import Link from 'next/link'
import { BackToMe } from '@/components/back-to-me'
import { ListRow, ListSection } from '@/components/me-list'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, ME_LISTS_COPY } from '@/lib/format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import type { CommandOutput } from '@/server/commands/registry'

type Item = CommandOutput<'offerings.all'>['current'][number]

function Row({ item }: { item: Item }) {
  return <ListRow href={item.type === 'event' ? `/events/${item.id}` : `/offerings/${item.id}`} title={item.title} lines={[item.summary, item.cancelText, item.statusLabel]} />
}

export async function OfferingsListPage({ actor, kind }: { actor: ProviderActor; kind: 'lessons' | 'hitting' }) {
  const { current, past } = await runAs(actor)('offerings.all', { kind })
  const hitting = kind === 'hitting'
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackToMe />
      <h1 className="px-1 text-2xl font-bold">{hitting ? ME_COPY.hitting : ME_COPY.lessons}</h1>
      {current.length
        ? <ListSection title={ME_LISTS_COPY.current}>{current.map((i) => <Row key={`${i.type}:${i.id}`} item={i} />)}</ListSection>
        : <><h2 className="px-1 text-sm font-semibold text-muted-foreground">{ME_LISTS_COPY.current}</h2><p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nothingYet}</p></>}
      {past.length > 0 && <ListSection title={ME_LISTS_COPY.past}>{past.map((i) => <Row key={`${i.type}:${i.id}`} item={i} />)}</ListSection>}
      <Link href={hitting ? '/offerings/new?kind=hitting' : '/offerings/new'} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>
        {hitting ? ME_LISTS_COPY.addHitting : ME_LISTS_COPY.addLesson}
      </Link>
    </div>
  )
}
