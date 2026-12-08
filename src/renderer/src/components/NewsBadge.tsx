// A small count of what's new on the marketplace, beside a Marketplace button or link.
export function NewsBadge({ count, className = 'ml-1.5' }: { count: number; className?: string }) {
  if (!count) return null
  return (
    <span className={`tabular inline-grid min-w-4 place-items-center rounded-full bg-accent px-1 align-middle text-[0.68rem] leading-4 font-semibold text-accent-ink ${className}`} title={`${count} new on the marketplace for courses you’ve added`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}
