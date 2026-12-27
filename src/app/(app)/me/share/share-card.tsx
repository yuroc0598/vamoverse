import { Avatar } from '@/components/avatar'
import { MarkIcon } from '@/components/brand'
import { SHARE_PAGE_COPY as C } from '@/lib/client/share-link'

export function ShareCard({ name, username, line, photoUrl, qr }: { name: string; username: string | null; line: string | null; photoUrl: string | null; qr: string | null }) {
  return (
    <div className="mx-auto w-full max-w-[328px] overflow-hidden rounded-[28px] bg-white md:max-w-[392px]">
      <div className="h-[104px] bg-[linear-gradient(135deg,#24473B,#4F7463_60%,#7BA08D)]" aria-hidden />
      <div className="px-5 pb-5">
        <Avatar name={name} photoUrl={photoUrl} size={72} shape="round" className="-mt-9 ring-4 ring-white" />
        <p className="mt-2 truncate text-[24px] font-[650] leading-tight tracking-[-0.01em] text-[#1D2124]">{name}</p>
        {username && <p className="truncate text-[15px] text-[#646B6F]">@{username}</p>}
        {line && <p className="mt-0.5 truncate text-[15px] text-[#646B6F]">{line}</p>}
        <div className="my-4 border-t border-[#ECEEEE]" aria-hidden />
        <div className="flex items-center gap-4">
          {qr && <div role="img" aria-label={C.qr} data-log="share.qr" className="w-[136px] shrink-0 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
          <div className="min-w-0">
            <p className="text-[16px] font-semibold text-[#1D2124]">{C.scanToFollow}</p>
            <MarkIcon className="mt-2 h-11 w-11" />
          </div>
        </div>
      </div>
    </div>
  )
}
