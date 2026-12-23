import { chromium, type Browser, type Page, type Request, type Response } from 'playwright-core'
import { Client } from 'pg'

export interface Issue {
  kind: 'console-error' | 'page-error' | 'request-failed' | 'bad-status'
  message: string
  url: string
}

export interface Driver {
  page: Page
  issues: Issue[]
  allowOnce(urlPart: string, status: number): void
  excuse(urlPart: string, status: number): void
  goto(path: string): Promise<void>
  text(): Promise<string>
  clickText(role: 'button' | 'link', name: string | RegExp): Promise<void>
  fillLabel(label: string | RegExp, value: string): Promise<void>
  waitText(text: string | RegExp, timeoutMs?: number | { timeout: number }): Promise<void>
  waitGone(text: string | RegExp, timeoutMs?: number): Promise<void>
}

const BROWSER_PATH = process.env.E2E_BROWSER ?? process.env.E2E_CHROMIUM

export async function sql<T>(query: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL })
  await client.connect()
  try {
    return (await client.query(query, params as unknown[])).rows as T[]
  } finally {
    await client.end()
  }
}

export async function launch(urlIgnores: RegExp[] = [], notFoundIgnores: RegExp[] = [/\/api\/log$/]): Promise<{ browser: Browser; driver: Driver; close(): Promise<void> }> {
  const args = ['--no-sandbox', '--disable-dev-shm-usage']
  let browser: Browser
  try {
    browser = BROWSER_PATH
      ? await chromium.launch({ executablePath: BROWSER_PATH, args })
      : await chromium.launch({ channel: 'chrome', args })
  } catch (error) {
    if (BROWSER_PATH) throw error
    throw new Error(`no Chrome found: install Google Chrome or set E2E_BROWSER to a Chromium executable (${error instanceof Error ? error.message.slice(0, 120) : String(error)})`)
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  const issues: Issue[] = []
  const allowed: { urlPart: string; status: number }[] = []
  const ignored = (url: string) => urlIgnores.some((re) => re.test(url))
  const consumeAllowed = (url: string, status: number) => {
    const i = allowed.findIndex((a) => url.includes(a.urlPart) && status === a.status)
    if (i >= 0) allowed.splice(i, 1)
    return i >= 0
  }
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      if (/Failed to load resource/.test(msg.text())) {
        const url = msg.location()?.url ?? ''
        if (notFoundIgnores.some((re) => re.test(url))) return
        const status = Number((msg.text().match(/status of (\d+)/) ?? [])[1])
        if (status && consumeAllowed(url, status)) return
      }
      issues.push({ kind: 'console-error', message: msg.text().slice(0, 300), url: page.url() })
    }
  })
  page.on('pageerror', (error) => {
    issues.push({ kind: 'page-error', message: String(error).slice(0, 300), url: page.url() })
  })
  page.on('requestfailed', (request: Request) => {
    if (request.failure()?.errorText === 'net::ERR_ABORTED') return
    if (!ignored(request.url())) issues.push({ kind: 'request-failed', message: (request.failure()?.errorText ?? 'failed').slice(0, 200), url: request.url() })
  })
  page.on('response', (response: Response) => {
    if (process.env.E2E_DEBUG_401 && response.status() === 401) {
      console.log(`DEBUG401 ${response.request().method()} ${response.url().slice(0, 120)}`)
      response.text().then((body) => {
        console.log(`DEBUG401 body=${body.slice(0, 250)}`)
      }).catch(() => console.log('DEBUG401 body=<unreadable>'))
    }
    if (response.status() >= 400 && !ignored(response.url())) {
      if (response.status() === 404 && notFoundIgnores.some((re) => re.test(response.url()))) return
      if (consumeAllowed(response.url(), response.status())) return
      response.text().then((body) => {
        const sent = response.request().headers()['cookie'] ? 'with-cookie' : 'NO-COOKIE'
        issues.push({ kind: 'bad-status', message: `${response.status()} ${response.request().method()} [${sent}] ${body.slice(0, 300)}`, url: response.url() })
      }).catch(() => {
        issues.push({ kind: 'bad-status', message: `${response.status()} ${response.request().method()}`, url: response.url() })
      })
    }
  })
  const driver: Driver = {
    page,
    issues,
    allowOnce: (urlPart: string, status: number) => { allowed.push({ urlPart, status }) },
    excuse: (urlPart: string, status: number) => {
      for (let i = issues.length - 1; i >= 0; i--) {
        const issue = issues[i]
        if (issue.url.includes(urlPart) && issue.message.startsWith(String(status))) issues.splice(i, 1)
        else if (issue.kind === 'console-error' && issue.message.includes(`status of ${status}`)) issues.splice(i, 1)
      }
    },
    goto: async (path: string) => {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => undefined)
    },
    text: () => page.locator('body').innerText(),
    clickText: async (role, name) => {
      await page.getByRole(role, { name }).first().click({ timeout: 15_000 })
    },
    fillLabel: async (label, value) => {
      const field = page.getByLabel(label).first()
      await field.fill(value, { timeout: 15_000 })
    },
    waitText: async (text, timeoutMs = 15_000) => {
      const ms = typeof timeoutMs === 'number' ? timeoutMs : timeoutMs.timeout
      await page.getByText(text).first().waitFor({ timeout: ms })
    },
    waitGone: async (text, timeoutMs = 15_000) => {
      await page.getByText(text).first().waitFor({ state: 'detached', timeout: timeoutMs }).catch(() => undefined)
      await page.getByText(text).first().waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => undefined)
    },
  }
  return { browser, driver, close: () => browser.close() }
}
