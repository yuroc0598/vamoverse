import { z } from 'zod'
import { command } from '../../commands/define'
import { removePhoto, setPhoto } from './photos'

export const photoCommands = {
  'photos.set': command({
    summary: 'Set or change a profile photo: yours (no playerId), or a junior you manage (playerId). image is the file as base64 (a data URL is fine): JPEG, PNG or WebP (AVIF works too), up to 10 MB. It’s cropped square to 512px and saved without its metadata. Returns the new photoUrl; the old photo is deleted.',
    access: 'user',
    mutates: true,
    assistant: false,
    chatBoundary: 'web-session-if-sent',
    input: z.object({ chatBoundary: z.unknown().optional(), playerId: z.string().optional(), image: z.string().max(16_000_000) }),
    run: ({ actor, db }, { playerId, image }) => setPhoto(db, actor, playerId, image),
  }),

  'photos.remove': command({
    summary: 'Remove a profile photo: yours (no playerId), or a junior you manage (playerId).',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session-if-sent',
    input: z.object({ chatBoundary: z.unknown().optional(), playerId: z.string().optional() }),
    run: ({ actor, db }, { playerId }) => removePhoto(db, actor, playerId),
  }),
}
