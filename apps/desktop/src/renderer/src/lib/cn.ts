import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * 字号阶梯是自定义 token（text-callout 等），tailwind-merge 默认不认，
 * 会把它当成文字颜色。结果就是 `text-callout text-ink-900` 被合并成
 * `text-ink-900` —— 字号丢了，按钮回落到浏览器默认字号。
 *
 * 把字号阶梯登记进 font-size 组后，字号与颜色各自独立合并。
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        'text-large-title',
        'text-title-1',
        'text-title-2',
        'text-title-3',
        'text-headline',
        'text-body',
        'text-callout',
        'text-footnote',
        'text-caption'
      ]
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
