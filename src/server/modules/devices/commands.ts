import { z } from 'zod'
import { command } from '../../commands/define'
import { mintSignOutProof } from '../../auth/sign-out-proofs'
import { deviceToken, registerDevice, registerInput, unregisterDevice } from './devices'

export const deviceCommands = {
  'devices.register': command({
    summary: 'Receive push notifications on this device (the native app sends its APNs token after you allow notifications). The reply carries signOutProof, a one-purpose proof for this app session and the exact registration this call wrote (null for a web session): see auth.signOutWithProof.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: registerInput,
    run: async ({ actor, db, authKind, authSessionKey }, input) => {
      const registration = await registerDevice(db, actor.userId, input, authSessionKey ?? null)
      return { registered: true, signOutProof: await mintSignOutProof(db, { sessionId: authSessionKey, userId: actor.userId, authKind, registration }) }
    },
  }),

  'devices.unregister': command({
    summary: 'Stop push notifications on this device (on sign-out).',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ token: deviceToken }),
    run: async ({ actor, db }, { token }) => ({ removed: await unregisterDevice(db, actor.userId, token) }),
  }),
}
