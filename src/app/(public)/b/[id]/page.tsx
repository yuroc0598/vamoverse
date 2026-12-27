import { orNotFound, requireOnboarded } from '@/web/guards'
import { AppError } from '@/web/errors'
import { ask } from '@/web/ask'
import { getBooking } from '@/api/sdk.gen'
import { ME_COPY } from '@/lib/format'
import type { MoveCard } from '@/lib/moves-api'
import { originBack } from '@/lib/return-origin'
import { businessNow } from '@/web/config'
import { BookingDetails } from './booking-details'

export default async function BookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; paid?: string; saved?: string; checkout?: string; from?: string; ask?: string }> }) {
  const [{ id }, { t: token, paid, saved, checkout, from, ask: question }] = await Promise.all([params, searchParams])
  const back = originBack(from, { href: '/money', label: ME_COPY.money })
  await requireOnboarded()
  let detail
  try {
    detail = await orNotFound(ask(getBooking, { path: { bookingId: id }, headers: { 'X-Link-Token': token } }))
  } catch (error) {
    if (error instanceof AppError && (error.details as { reason?: string } | undefined)?.reason === 'booking_other_account') {
      return (
        <section className="rounded-2xl border bg-white p-6">
          <h1 className="text-lg font-semibold">This booking is on another account</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
          <form action="/api/auth/signout" method="post" className="mt-4"><button className="text-sm text-court-500 underline">Sign out</button></form>
        </section>
      )
    }
    throw error
  }
  const moveRequest = (detail as typeof detail & { moveRequest?: MoveCard | null }).moveRequest ?? null
  const past = detail.session.endsAt.getTime() <= businessNow().getTime()
  return <BookingDetails detail={{ ...detail, moveRequest }} token={token ?? null} back={back} saved={saved} paid={paid} checkout={checkout} past={past} asking={question === 'cancel'} />
}
