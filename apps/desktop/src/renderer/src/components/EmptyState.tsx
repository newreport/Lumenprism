import { BlurFade } from './magic/BlurFade'
import { ShimmerButton } from './magic/ShimmerButton'
import { PlusIcon } from './icons'
import { t } from '@/lib/i18n'

interface EmptyStateProps {
  onMount(): void
  mounting: boolean
}

function ShelfIllustration(): JSX.Element {
  return (
    <svg width="232" height="164" viewBox="0 0 232 164" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="lp-empty-glow" cx="50%" cy="42%" r="52%">
          <stop offset="0%" stopColor="#5b6cf9" stopOpacity="0.18" />
          <stop offset="60%" stopColor="#8b9cf7" stopOpacity="0.07" />
          <stop offset="100%" stopColor="#8b9cf7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lp-empty-book-a" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#c7d2fe" />
          <stop offset="100%" stopColor="#8b9cf7" />
        </linearGradient>
        <linearGradient id="lp-empty-book-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#f5b96a" />
        </linearGradient>
        <linearGradient id="lp-empty-book-c" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fecdd3" />
          <stop offset="100%" stopColor="#f1919f" />
        </linearGradient>
      </defs>

      <ellipse cx="116" cy="70" rx="92" ry="62" fill="url(#lp-empty-glow)" />

      <path
        d="M42 118h148"
        stroke="#d8d4ca"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M52 118V96M180 118V96" stroke="#e3dfd6" strokeWidth="1.5" strokeLinecap="round" />

      <g>
        <rect x="62" y="62" width="17" height="56" rx="3" fill="url(#lp-empty-book-a)" />
        <rect x="62" y="62" width="4" height="56" rx="2" fill="#ffffff" opacity="0.35" />
        <rect x="83" y="72" width="14" height="46" rx="3" fill="url(#lp-empty-book-b)" />
        <rect x="101" y="54" width="20" height="64" rx="3" fill="url(#lp-empty-book-c)" />
        <rect x="101" y="54" width="4" height="64" rx="2" fill="#ffffff" opacity="0.4" />
        <rect x="125" y="78" width="13" height="40" rx="3" fill="#ddd6fe" />
        <rect x="142" y="66" width="16" height="52" rx="3" fill="url(#lp-empty-book-a)" opacity="0.85" />
      </g>

      <g opacity="0.55">
        <path d="M30 58l2.6 7.4L40 68l-7.4 2.6L30 78l-2.6-7.4L20 68l7.4-2.6Z" fill="#8b9cf7" />
        <path d="M196 44l1.8 5l5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8Z" fill="#f5b96a" />
        <circle cx="187" cy="96" r="2.4" fill="#a78bfa" />
        <circle cx="45" cy="94" r="2" fill="#8b9cf9" />
      </g>
    </svg>
  )
}

export function EmptyState({ onMount, mounting }: EmptyStateProps): JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-16">
      <BlurFade y={12} duration={0.5}>
        <ShelfIllustration />
      </BlurFade>
      <BlurFade delay={0.08} y={10}>
        <h2 className="mt-2 text-[22px] font-semibold tracking-tight text-ink-900">{t('shelf.empty.title')}</h2>
      </BlurFade>
      <BlurFade delay={0.14} y={10}>
        <p className="mt-2 max-w-[300px] text-center text-[13px] leading-relaxed text-ink-500">
          {t('shelf.empty.lead-mount')}<br />
          {t('shelf.empty.lead-confirm')}</p>
      </BlurFade>
      <BlurFade delay={0.2} y={10}>
        <ShimmerButton className="mt-6" onClick={onMount} disabled={mounting}>
          <PlusIcon size={15} />
          {mounting ? t('shelf.empty.mounting') : t('shelf.empty.mount-local')}
        </ShimmerButton>
      </BlurFade>
      <BlurFade delay={0.26}>
        <p className="mt-3 text-[11px] text-ink-300">{t('shelf.empty.supported')}</p>
      </BlurFade>
    </div>
  )
}
