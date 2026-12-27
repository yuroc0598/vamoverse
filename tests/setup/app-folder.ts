import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Ended { code: number | null; text: string }
export interface Running { child: ChildProcess; text(): string; ended: Promise<Ended> }

export class AppFolder {
  readonly path: string
  readonly children: ChildProcess[] = []

  constructor(parent: string) {
    mkdirSync(parent, { recursive: true })
    this.path = realpathSync(mkdtempSync(join(parent, 'start-')))
    cpSync('scripts', this.at('scripts'), { recursive: true })
    cpSync('.env.example', this.at('.env.example'))
    this.write('package.json', '{}')
  }

  at(name: string): string {
    return join(this.path, name)
  }

  read(name: string): string {
    return existsSync(this.at(name)) ? readFileSync(this.at(name), 'utf8') : ''
  }

  write(name: string, text: string): void {
    mkdirSync(join(this.at(name), '..'), { recursive: true })
    writeFileSync(this.at(name), text)
  }

  program(name: string, body: string): void {
    this.write(`bin/${name}`, `#!/bin/bash\n${body}\n`)
    chmodSync(this.at(`bin/${name}`), 0o755)
  }

  start(program: string, args: string[], env: Record<string, string> = {}): Running {
    const { DATABASE_URL: _database, DEV_DB_PORT: _port, API_URL: _api, ...rest } = process.env
    const child = spawn(program, args, { cwd: this.path, env: { ...rest, PATH: `${this.at('bin')}:${process.env.PATH}`, ...env } })
    this.children.push(child)
    let text = ''
    child.stdout.on('data', (chunk: Buffer) => { text += chunk })
    child.stderr.on('data', (chunk: Buffer) => { text += chunk })
    return { child, text: () => text, ended: new Promise((done) => child.on('close', (code) => done({ code, text }))) }
  }

  node(args: string[], env: Record<string, string> = {}): Running {
    return this.start(process.execPath, args, env)
  }

  async close(): Promise<void> {
    const open = this.children.filter((child) => child.exitCode === null && child.signalCode === null)
    await Promise.all(open.map((child) => new Promise((done) => { child.once('close', done); child.kill('SIGKILL') })))
    rmSync(this.path, { recursive: true, force: true })
  }
}
