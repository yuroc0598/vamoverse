import { CONNECTOR_COPY as C } from '@/lib/format'

export interface DisconnectQuestion {
  title: string
  lines: [string, string]
  confirm: string
}

export type ConnectorRole = 'coach' | 'hitter' | 'parent' | 'player'

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)

export function connectorName(shown: string | undefined, registered: string): string {
  return shown || registered || C.thisAssistant
}

export function disconnectQuestion(name: string, role: ConnectorRole, level: 'read' | 'write'): DisconnectQuestion {
  const see = lowerFirst(C.roleSee[role] ?? C.roleSee.player)
  const capability = level === 'write'
    ? C.disconnectCanWrite.replace('{name}', name).replace('{see}', see).replace('{act}', lowerFirst(C.roleAct[role] ?? C.roleAct.player))
    : C.disconnectCan.replace('{name}', name).replace('{see}', see)
  return {
    title: C.disconnectTitle.replace('{name}', name),
    lines: [capability, C.disconnectOnce],
    confirm: C.disconnectConfirm.replace('{name}', name),
  }
}

export function disconnectedToast(name: string): string {
  return C.disconnectedToast.replace('{name}', name)
}
