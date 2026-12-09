import { randomUUID } from 'crypto'

export type IdPrefix =
  | 'usr' | 'ply' | 'pro' | 'crt' | 'off' | 'ses' | 'bkg' | 'pay' | 'pkg' | 'pkp' | 'csn'
  | 'inv' | 'cnv' | 'msg' | 'ntf' | 'asm' | 'act' | 'ath' | 'aus' | 'dev'
  | 'cer' | 'prm' | 'rfd' | 'evt' | 'evd' | 'eho' | 'eop' | 'ewv' | 'reg' | 'erc' | 'mat' | 'orc' | 'clc' | 'ord' | 'rpt' | 'grp' | 'lvl' | 'pho' | 'crq' | 'blk' | 'avr' | 'avo' | 'gan' | 'gpn' | 'sop' | 'pcn' | 'spm'

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`
}
