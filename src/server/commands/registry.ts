import type { z } from 'zod'
import { appCommands } from '../modules/app/commands'
import { assistantCommands } from '../modules/assistant/commands'
import { bookingCommands } from '../modules/bookings/commands'
import { clientCommands } from '../modules/clients/commands'
import { deviceCommands } from '../modules/devices/commands'
import { discoveryCommands } from '../modules/discovery/commands'
import { eventCommands } from '../modules/events/commands'
import { drawCommands } from '../modules/events/draw-commands'
import { calendarCommands } from '../modules/calendar/commands'
import { messagingCommands } from '../modules/messaging/commands'
import { threadSearchCommands } from '../modules/messaging/search-commands'
import { notificationCommands } from '../modules/notifications/commands'
import { supportCommands } from '../modules/support/commands'
import { packageCommands } from '../modules/packages/commands'
import { paymentCommands } from '../modules/payments/commands'
import { orderCommands } from '../modules/payments/order-commands'
import { progressCommands } from '../modules/progress/commands'
import { photoCommands } from '../modules/photos/commands'
import { connectionCommands } from '../modules/connections/commands'
import { connectCommands } from '../modules/connect/commands'
import { qrCommands } from '../modules/connections/qr-commands'
import { availabilityCommands } from '../modules/availability/commands'
import { providerCommands } from '../modules/providers/commands'
import { scheduleCommands } from '../modules/schedule/commands'
import { userCommands } from '../modules/users/commands'
import { passwordStepUpCommands } from '../modules/users/password-step-up'
import { phoneChangeCommands } from '../modules/users/phone-change'

export const commands = {
  ...userCommands,
  ...phoneChangeCommands,
  ...passwordStepUpCommands,
  ...providerCommands,
  ...availabilityCommands,
  ...scheduleCommands,
  ...bookingCommands,
  ...paymentCommands,
  ...orderCommands,
  ...packageCommands,
  ...clientCommands,
  ...notificationCommands,
  ...supportCommands,
  ...deviceCommands,
  ...messagingCommands,
  ...threadSearchCommands,
  ...discoveryCommands,
  ...eventCommands,
  ...drawCommands,
  ...calendarCommands,
  ...appCommands,
  ...assistantCommands,
  ...progressCommands,
  ...photoCommands,
  ...connectionCommands,
  ...connectCommands,
  ...qrCommands,
}

type Commands = typeof commands
export type CommandName = keyof Commands
export type CommandInput<N extends CommandName> = z.input<Commands[N]['input']>
export type CommandOutput<N extends CommandName> = Awaited<ReturnType<Commands[N]['run']>>
