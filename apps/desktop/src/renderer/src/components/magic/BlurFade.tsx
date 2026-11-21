import { motion } from 'framer-motion'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface BlurFadeProps {
  children: ReactNode
  className?: string
  /** 秒，卡片列表里用 index * 0.04 做 stagger */
  delay?: number
  duration?: number
  /** 入场位移，默认 8px，克制一点 */
  y?: number
}

const EASE = [0.22, 1, 0.36, 1] as const

export function BlurFade({
  children,
  className,
  delay = 0,
  duration = 0.35,
  y = 8
}: BlurFadeProps): JSX.Element {
  return (
    <motion.div
      className={cn(className)}
      initial={{ opacity: 0, y, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  )
}
