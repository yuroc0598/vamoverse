import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY, REQUEST_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listConnectionRequests } from '@/api/sdk.gen'
import { RequestActions } from './request-actions'

export default async function RequestPage({ params }: { params: Promise<{ requestId: string }> }) {
  await requireOnboarded()
  const { requestId } = await params
  const { incoming } = await ask(listConnectionRequests)
  const r = incoming.find((x) => x.requestId === requestId)
  return (
    <div className="mx-auto max-w-md space-y-5">
      <BackLink href="/messages" label={ME_TABS_COPY.chat} />
      {r ? (
        <>
          <div className="flex flex-col items-center gap-2 text-center">
            <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={88} />
            <h1 className="text-xl font-bold">{C.wantsToConnect.replace('{name}', r.person.name)}</h1>
            <p className="text-sm text-muted-foreground">{[`@${r.person.username}`, r.person.roleLabel, r.person.city].filter(Boolean).join(' · ')}</p>
          </div>
          {r.note && <p className="whitespace-pre-wrap rounded-2xl bg-gray-100 p-4 text-sm">{r.note}</p>}
          <RequestActions requestId={r.requestId} name={r.person.name.split(' ')[0]} />
        </>
      ) : <p className="px-1 text-sm text-muted-foreground">{C.gone}</p>}
    </div>
  )
}
