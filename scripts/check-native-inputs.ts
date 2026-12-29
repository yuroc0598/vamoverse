import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PYTHON } from './python'
import { spawnSync } from 'node:child_process'
import { swiftTest } from './e2e-ios/xcode'

export function validateSamples(dir: string): { checked: number; failures: string[] } {
  const run = spawnSync(PYTHON, ['-m', 'scripts.validate_samples', dir], { cwd: join(__dirname, '..', 'backend'), encoding: 'utf8' })
  const lines = (run.stdout || '').trim().split('\n').filter(Boolean)
  const summary = lines.pop() || '0 checked, 0 failures'
  const [checked, failures] = [Number(summary.split(' ')[0]), Number((summary.match(/(\d+) failures/) ?? ['0', '0'])[1])]
  if (run.status !== 0 && failures === 0) return { checked, failures: [(run.stderr || 'validator failed').trim()] }
  return { checked, failures: lines }
}

export async function checkNativeInputs(): Promise<{ checked: number; failures: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'vamo-inputs-'))
  await swiftTest({ VAMO_INPUT_SAMPLES: dir }, 'InputSamplesTests')
  return validateSamples(dir)
}

if (require.main === module) {
  checkNativeInputs().then(({ checked, failures }) => {
    if (failures.length) {
      console.error(`✗ ${failures.length} of ${checked} native inputs rejected by the server's schemas:\n  ${failures.join('\n  ')}`)
      process.exit(1)
    }
    console.log(`✓ ${checked} native inputs match the server's command schemas`)
    process.exit(0)
  }, (error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
