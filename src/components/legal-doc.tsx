import Link from 'next/link'
import type { LegalBlock } from '@/lib/legal-text'

function LinkedText({ text, link }: { text: string; link?: { text: string; href: string } }) {
  if (!link || !text.includes(link.text)) return <>{text}</>
  const [before, after] = text.split(link.text)
  return (
    <>
      {before}
      <Link href={link.href} className="underline">{link.text}</Link>
      {after}
    </>
  )
}

function Paragraph({ text, link }: { text: string; link?: { text: string; href: string } }) {
  return (
    <p>
      <LinkedText text={text} link={link} />
    </p>
  )
}

type LiBlock = Extract<LegalBlock, { li: string }>

export function LegalDoc({ title, blocks }: { title: string; blocks: LegalBlock[] }) {
  const nodes: React.ReactNode[] = []
  let list: LiBlock[] = []
  const flush = () => {
    if (list.length) {
      nodes.push(
        <ul key={`ul-${nodes.length}`} className="list-disc space-y-2 pl-5">
          {list.map((item, i) => <li key={i}><LinkedText text={item.li} link={item.link} /></li>)}
        </ul>,
      )
      list = []
    }
  }
  blocks.forEach((block, n) => {
    if ('li' in block) { list.push(block); return }
    flush()
    if ('h' in block) nodes.push(<h2 key={n} className="font-semibold">{block.h}</h2>)
    else if ('eff' in block) nodes.push(<p key={n} className="text-muted-foreground">{block.eff}</p>)
    else nodes.push(<Paragraph key={n} text={block.p} link={block.link} />)
  })
  flush()
  return (
    <article className="max-w-none space-y-4 text-sm">
      <h1 className="text-2xl font-bold">{title}</h1>
      {nodes}
    </article>
  )
}
