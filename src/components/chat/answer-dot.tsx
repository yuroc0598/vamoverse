export function AnswerDot({ className = '' }: { className?: string }) {
  return <span role="img" aria-label="Needs your answer" className={`h-[9px] w-[9px] rounded-full bg-[#D9730D]${className ? ` ${className}` : ''}`} />
}
