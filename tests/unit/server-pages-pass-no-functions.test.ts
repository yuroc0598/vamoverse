import { readFileSync, readdirSync } from 'fs'
import { dirname, join, resolve } from 'path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))
const all = files('src')
const parsed = new Map(all.map((file) => [resolve(file), ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)]))
const isClient = (source: ts.SourceFile) => source.statements.some((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === 'use client')

function target(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? resolve('src', specifier.slice(2)) : specifier.startsWith('.') ? resolve(dirname(from), specifier) : null
  if (!base) return null
  return [`${base}.tsx`, join(base, 'index.tsx')].find((path) => parsed.has(path)) ?? null
}

function clientNames(file: string, source: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const path = target(file, statement.moduleSpecifier.text)
    if (!path || !isClient(parsed.get(path)!)) continue
    const clause = statement.importClause
    if (clause?.name) names.add(clause.name.text)
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) for (const element of clause.namedBindings.elements) names.add(element.name.text)
  }
  return names
}

const isFunction = (node: ts.Expression | undefined): boolean => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
const isAction = (node: ts.Expression): boolean => /['"]use server['"]/.test(node.getText())

function handedOver(file: string, source: ts.SourceFile): string[] {
  const names = clientNames(file, source)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      const name = opening.tagName.getText()
      if (names.has(name)) {
        const line = source.getLineAndCharacterOfPosition(opening.getStart()).line + 1
        for (const attribute of opening.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || !attribute.initializer || !ts.isJsxExpression(attribute.initializer)) continue
          const value = attribute.initializer.expression
          if (isFunction(value) && !isAction(value!)) found.push(`${file}:${line} ${name}.${attribute.name.getText()}`)
        }
        if (ts.isJsxElement(node)) for (const child of node.children) if (ts.isJsxExpression(child) && isFunction(child.expression) && !isAction(child.expression!)) found.push(`${file}:${line} ${name}.children`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('a page that runs on the server hands no function to a part that runs in the browser', () => {
  it('holds for every file under src', () => {
    const wrong = [...parsed].filter(([, source]) => !isClient(source)).flatMap(([file, source]) => handedOver(file, source))
    expect(wrong).toEqual([])
  })

  it('finds the mistake that broke the page of a parent', () => {
    const text = "import { InviteWhoSheet } from '@/components/people/invite-who-sheet'\nexport default async function Page() { return <InviteWhoSheet players={[]}>{(ids) => <p>{ids.length}</p>}</InviteWhoSheet> }\n"
    const file = resolve('src/app/example.tsx')
    expect(handedOver(file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))).toHaveLength(1)
  })
})
