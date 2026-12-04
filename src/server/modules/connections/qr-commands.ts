import { z } from 'zod'
import { command } from '../../commands/define'
import { connectByQr, mineQr, resolveQr } from './qr'

const scanInput = z.object({ code: z.unknown().optional() })

export const qrCommands = {
  'qr.mine': command({
    summary: 'Get a private link to share your own adult non-provider profile.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => mineQr(db, actor),
  }),
  'qr.resolve': command({
    summary: 'Preview an adult QR link without sending a connection request.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    input: scanInput,
    run: ({ actor, db }, { code }) => resolveQr(db, actor, code),
  }),
  'qr.connect': command({
    summary: 'Send a connection request to the adult who shared the QR link.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    input: scanInput,
    run: ({ actor }, { code }) => connectByQr(actor, code),
  }),
}

export const isAdultQrCommand = (name: string): boolean => Object.hasOwn(qrCommands, name)
