import { spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TSX = join(ROOT, 'node_modules/tsx/dist/loader.mjs')
const SETUP = join(ROOT, '.data/setup.pid')
const OWN_FOLDERS = ['node_modules', 'backend/.venv', '.data']
const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const [script, ...args] = process.argv.slice(2)

function stop(why) {
  console.error(`\n✗ ${why}`)
  process.exit(1)
}

function read(file) {
  try {
    return JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
  } catch {
    return null
  }
}

const processes = () => (spawnSync('ps', ['-axww', '-o', 'pid=', '-o', 'command='], { encoding: 'utf8' }).stdout ?? '').split('\n')
  .map((row) => row.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean).map(([, pid, command]) => ({ pid: Number(pid), command }))
const runs = (pid, what) => processes().some((one) => one.pid === Number(pid) && one.command.includes(what))

function isHere(pid) {
  let folder
  try {
    folder = readlinkSync(`/proc/${pid}/cwd`)
  } catch {
    const lsof = existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof'
    folder = (spawnSync(lsof, ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout ?? '').split('\n').find((line) => line.startsWith('n'))?.slice(1)
  }
  const [there, here] = [folder, ROOT].map((each) => each && statSync(each, { bigint: true, throwIfNoEntry: false }))
  return Boolean(there) && there.ino === here.ino && there.dev === here.dev
}

function stillRunningHere() {
  const found = processes().filter(({ pid, command }) => /(^|\/)node\S*\s(.*\s)?\S*tsx\S*\s+(\/.*\/)?scripts\/dev(-db)?\.ts(\s|$)/.test(command) && isHere(pid))
  const itself = found.filter(({ command }) => / --import /.test(command))
  return (itself.length ? itself : found).map(({ pid }) => pid)
}

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22) stop(`This needs Node 22.18 or newer, here is ${process.versions.node}. On a Mac: brew install node`)
  if (major === 22 && minor < 18) console.log(`! Here is Node ${process.versions.node}. The app starts, but some of its tools want 22.18 or newer (brew install node).`)
}

function checkLinks() {
  const linked = OWN_FOLDERS.find((name) => lstatSync(join(ROOT, name), { throwIfNoEntry: false })?.isSymbolicLink())
  if (linked) stop(`${linked} is a link to another folder. An update here would empty or change that folder.\n  Remove the link (rm ${linked}) and run this again, then this folder gets its own.`)
}

function holdSetup() {
  let said = false
  mkdirSync(dirname(SETUP), { recursive: true })
  for (;;) {
    try {
      writeFileSync(SETUP, String(process.pid), { flag: 'wx' })
      return
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    const made = statSync(SETUP, { throwIfNoEntry: false })?.mtimeMs
    if (made === undefined) continue
    const holder = readFileSync(SETUP, 'utf8')
    if (holder ? !runs(holder, 'scripts/start.mjs') : Date.now() - made > 3000) {
      const aside = `${SETUP}.${process.pid}`
      try {
        renameSync(SETUP, aside)
        if (readFileSync(aside, 'utf8') === holder) rmSync(aside)
        else renameSync(aside, SETUP)
      } catch {
        continue
      }
    } else {
      if (!said) console.log('▶ another window is setting this folder up, waiting for it')
      said = true
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
    }
  }
}

function checkLock() {
  const wanted = read('package-lock.json')?.packages
  if (!wanted) stop('package-lock.json is missing or can’t be read, so the right packages aren’t known. Nothing was changed.')
  const manifest = read('package.json')
  const sorted = (list) => JSON.stringify(Object.entries(list ?? {}).sort())
  if (DEPENDENCIES.some((kind) => sorted(manifest?.[kind]) !== sorted(wanted['']?.[kind]))) {
    stop('package.json and package-lock.json name different packages. If you changed package.json, run npm install once, it brings the two together. Nothing was changed.')
  }
  return wanted
}

function packagesFit(wanted) {
  const installed = read('node_modules/.package-lock.json')?.packages
  if (!installed || !existsSync(TSX)) return false
  const same = (path) => installed[path].version === wanted[path]?.version && installed[path].integrity === wanted[path]?.integrity
  return Object.keys(installed).every((path) => same(path) && existsSync(join(ROOT, path)))
    && Object.keys(wanted).every((path) => !path || path in installed || wanted[path].optional)
}

function installPackages() {
  const open = stillRunningHere()
  if (open.length) {
    stop('The packages have to change, and npm run dev or npm run db:dev still runs in another window with the old packages.\n'
      + `  Stop it there (Ctrl-C), then run this again. Nothing was changed.\n  If that window is already closed, this stops it: kill ${open.join(' ')}`)
  }
  console.log('▶ installing the packages, they are new or have changed (npm ci, a minute or two)')
  const done = spawnSync('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' })
  if (done.status !== 0) stop('The packages couldn’t be installed, see the lines above. Nothing was started.')
}

checkNode()
checkLinks()
holdSetup()
process.on('exit', () => {
  if (existsSync(SETUP) && readFileSync(SETUP, 'utf8') === String(process.pid)) rmSync(SETUP)
})
const wanted = checkLock()
if (!packagesFit(wanted)) installPackages()
rmSync(SETUP, { force: true })
const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', `${script}.ts`), ...args], { cwd: ROOT, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 1))
