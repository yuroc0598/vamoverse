"use client"
import { send } from '@/lib/client/actions'
import { getAccount, getPrivacy, updateAccount, updatePrivacy } from '@/api/sdk.gen'
import { PRIVACY_COPY as C } from '@/lib/format'
import { SettingSwitch } from '../setting-switch'

type Detail = 'phone' | 'name' | 'username' | 'email'
const FIELD = { phone: 'findByPhone', name: 'findByName', username: 'findByUsername', email: 'findByEmail' } as const

export function GroupNameSwitch({ boundary, initial }: { boundary: string | null; initial: boolean }) {
  const headers = { 'X-Page-Session': boundary }
  return (
    <SettingSwitch label={C.groupName} initial={initial} logKey="privacy.showNameInNewGroups" boundary={boundary}
      persist={(next) => send(updateAccount, { body: { showNameInNewGroups: next }, headers }).then(() => undefined)}
      reconcile={async () => (await send(getAccount, { headers })).showNameInNewGroups} />
  )
}

export function FindBySwitches({ boundary, findBy, values }: {
  boundary: string | null
  findBy: Record<Detail, 'everyone' | 'connections' | 'none'>
  values: Record<Detail, string | null>
}) {
  return (
    <>
      {(Object.keys(FIELD) as Detail[]).map((detail) => (
        <li key={detail}>
          <SettingSwitch label={C.details[detail]} value={values[detail]} initial={findBy[detail] !== 'none'} logKey={`privacy.${FIELD[detail]}`} boundary={boundary}
            persist={(next) => send(updatePrivacy, { body: { [FIELD[detail]]: next ? 'everyone' : 'none' } }).then(() => undefined)}
            reconcile={async () => (await send(getPrivacy, {}))[FIELD[detail]] !== 'none'} />
        </li>
      ))}
    </>
  )
}
