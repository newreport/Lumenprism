/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['class'],
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        /*
         * ink / paper / surface / accent 全部是 CSS 变量（RGB 三元组）：
         * 根元素换 data-theme，整套用色同一帧反转，组件里不用写任何 dark: 变体。
         * `paper` 三档是页面底 / 卡片 / 凹槽；`surface` 是「实底卡片」语义。
         */
        ink: {
          900: 'rgb(var(--ink-900) / <alpha-value>)',
          700: 'rgb(var(--ink-700) / <alpha-value>)',
          500: 'rgb(var(--ink-500) / <alpha-value>)',
          400: 'rgb(var(--ink-400) / <alpha-value>)',
          300: 'rgb(var(--ink-300) / <alpha-value>)',
          100: 'rgb(var(--ink-100) / <alpha-value>)'
        },
        paper: {
          50: 'rgb(var(--paper-50) / <alpha-value>)',
          100: 'rgb(var(--paper-100) / <alpha-value>)',
          200: 'rgb(var(--paper-200) / <alpha-value>)'
        },
        surface: 'rgb(var(--surface) / <alpha-value>)',
        scrim: 'rgb(var(--scrim) / <alpha-value>)',
        // ── accent：主题色。默认 iOS 系统蓝，用户可在 10 套预设里换 ──
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          soft: 'rgb(var(--accent-soft) / <alpha-value>)',
          deep: 'rgb(var(--accent-deep) / <alpha-value>)',
          tint: 'rgb(var(--accent-tint) / <alpha-value>)',
          contrast: 'rgb(var(--accent-contrast) / <alpha-value>)'
        },
        // ── 语义色：与 iOS system colors 对齐；soft 在深色下换成深色里透一点色 ──
        rose: {
          DEFAULT: 'rgb(var(--rose) / <alpha-value>)',
          soft: 'rgb(var(--rose-soft) / <alpha-value>)',
          deep: 'rgb(var(--rose-deep) / <alpha-value>)'
        },
        amber: {
          DEFAULT: 'rgb(var(--amber) / <alpha-value>)',
          soft: 'rgb(var(--amber-soft) / <alpha-value>)',
          deep: 'rgb(var(--amber-deep) / <alpha-value>)'
        },
        green: {
          DEFAULT: 'rgb(var(--green) / <alpha-value>)',
          soft: 'rgb(var(--green-soft) / <alpha-value>)',
          deep: 'rgb(var(--green-deep) / <alpha-value>)'
        },
        // ── 孟菲斯语义色（v2）：与 CSS 变量一一对应，组件只用语义名 ──
        bg: 'rgb(var(--lp-memphis-bg) / <alpha-value>)',
        cream: 'rgb(var(--lp-memphis-cream) / <alpha-value>)',
        dash: 'rgb(var(--lp-memphis-dash) / <alpha-value>)',
        c1: 'rgb(var(--lp-c1) / <alpha-value>)',
        c2: 'rgb(var(--lp-c2) / <alpha-value>)',
        c3: 'rgb(var(--lp-c3) / <alpha-value>)',
        c4: 'rgb(var(--lp-c4) / <alpha-value>)',
        c5: 'rgb(var(--lp-c5) / <alpha-value>)',
        c6: 'rgb(var(--lp-c6) / <alpha-value>)',
        // ── 语义令牌：分隔线 / 填充（不随组件另写颜色字面量）──
        separator: 'var(--lp-separator)',
        fill: {
          DEFAULT: 'var(--lp-fill)',
          strong: 'var(--lp-fill-strong)'
        }
      },
      fontSize: {
        // 字号阶梯全部读 CSS 变量：数值只在 styles.css 定义一份
        'large-title': [
          'var(--lp-text-large-title)',
          {
            lineHeight: 'var(--lp-leading-large-title)',
            fontWeight: 'var(--lp-weight-large-title)',
            letterSpacing: '-0.02em'
          }
        ],
        'title-1': [
          'var(--lp-text-title-1)',
          {
            lineHeight: 'var(--lp-leading-title-1)',
            fontWeight: 'var(--lp-weight-title-1)',
            letterSpacing: '-0.01em'
          }
        ],
        'title-2': [
          'var(--lp-text-title-2)',
          { lineHeight: 'var(--lp-leading-title-2)', fontWeight: 'var(--lp-weight-title-2)' }
        ],
        'title-3': [
          'var(--lp-text-title-3)',
          { lineHeight: 'var(--lp-leading-title-3)', fontWeight: 'var(--lp-weight-title-3)' }
        ],
        headline: [
          'var(--lp-text-headline)',
          { lineHeight: 'var(--lp-leading-headline)', fontWeight: 'var(--lp-weight-headline)' }
        ],
        body: [
          'var(--lp-text-body)',
          { lineHeight: 'var(--lp-leading-body)', fontWeight: 'var(--lp-weight-body)' }
        ],
        callout: [
          'var(--lp-text-callout)',
          { lineHeight: 'var(--lp-leading-callout)', fontWeight: 'var(--lp-weight-callout)' }
        ],
        footnote: [
          'var(--lp-text-footnote)',
          { lineHeight: 'var(--lp-leading-footnote)', fontWeight: 'var(--lp-weight-footnote)' }
        ],
        caption: [
          'var(--lp-text-caption)',
          {
            lineHeight: 'var(--lp-leading-caption)',
            fontWeight: 'var(--lp-weight-caption)',
            letterSpacing: 'var(--lp-tracking-caption)'
          }
        ]
      },
      spacing: {
        // 4pt 基准刻度 + 页面/分组/列表的语义间距
        '0.5': 'var(--lp-space-0-5)',
        '1': 'var(--lp-space-1)',
        '2': 'var(--lp-space-2)',
        '3': 'var(--lp-space-3)',
        '4': 'var(--lp-space-4)',
        '5': 'var(--lp-space-5)',
        '6': 'var(--lp-space-6)',
        '8': 'var(--lp-space-8)',
        '10': 'var(--lp-space-10)',
        '12': 'var(--lp-space-12)',
        page: 'var(--lp-page-gutter)',
        group: 'var(--lp-group-gap)',
        'group-title': 'var(--lp-group-title-gap)',
        row: 'var(--lp-row-height)',
        'row-x': 'var(--lp-row-padding)',
        card: 'var(--lp-card-padding)',
        'toolbar-h': 'var(--lp-toolbar-height)',
        sidebar: 'var(--lp-sidebar-width)',
        rail: 'var(--lp-rail-width)',
        'sidebar-collapsed': 'var(--lp-sidebar-collapsed-width)'
      },
      borderRadius: {
        // 旧别名保留（其他页面仍在用），新组件只允许引用语义名
        sm2: '6px',
        sm3: '8px',
        md: '10px',
        lg: '14px',
        xl2: '18px',
        xl3: '22px',
        xl4: '28px',
        control: 'var(--lp-radius-control)',
        card: 'var(--lp-radius-card)',
        panel: 'var(--lp-radius-panel)',
        dialog: 'var(--lp-radius-dialog)',
        sheet: 'var(--lp-radius-sheet)',
        item: 'var(--lp-radius-item)',
        sub: 'var(--lp-radius-sub)',
        source: 'var(--lp-radius-source)',
        sourceIcon: 'var(--lp-radius-source-icon)',
        sourceArrow: 'var(--lp-radius-source-arrow)',
        pill: 'var(--lp-radius-pill)'
      },
      boxShadow: {
        // 旧别名保留；L1/L2/L3 是 v2 唯一允许新使用的三档
        hairline: '0 0 0 0.5px rgba(60,60,67,0.13)',
        card: 'var(--lp-shadow-l1)',
        lift: 'var(--lp-shadow-l2)',
        popover: 'var(--lp-shadow-l2)',
        l1: 'var(--lp-shadow-l1)',
        'l1-hover': 'var(--lp-shadow-l1-hover)',
        l2: 'var(--lp-shadow-l2)',
        l3: 'var(--lp-shadow-l3)',
        // 孟菲斯硬投影：只有两档，禁止模糊
        hard: '4px 4px 0 rgb(var(--lp-hard-shadow))',
        'hard-sm': '2px 2px 0 rgb(var(--lp-hard-shadow))',
        'hard-lg': '8px 8px 0 rgb(var(--lp-hard-shadow))'
      },
      fontFamily: {
        // 优先 SF Pro（macOS/iOS 原生），Windows 回落到 Segoe UI Variable
        sans: [
          'MiSans',
          '"HarmonyOS Sans SC"',
          '"PingFang SC"',
          '"Microsoft YaHei UI"',
          '"Segoe UI"',
          'system-ui',
          'sans-serif'
        ],
        mono: ['var(--lp-font-mono)']
      },
      letterSpacing: {
        caption: 'var(--lp-tracking-caption)'
      },
      transitionDuration: {
        hover: 'var(--lp-dur-fast)',
        menu: 'var(--lp-dur)',
        sheet: 'var(--lp-dur-sheet)',
        nav: 'var(--lp-dur-nav)',
        page: 'var(--lp-dur-page)',
        'toolbar-in': 'var(--lp-dur-toolbar-in)',
        'toolbar-out': 'var(--lp-dur-toolbar-out)'
      },
      transitionTimingFunction: {
        // iOS 的标准缓动：起步快、收尾稳
        ios: 'cubic-bezier(0.32, 0.72, 0, 1)',
        menu: 'var(--lp-spring-menu)',
        sheet: 'var(--lp-spring-sheet)',
        nav: 'var(--lp-spring-nav)'
      },
      keyframes: {
        // 视图切换：轻推入，符合 iOS 的空间连续性
        'lp-slide-in': {
          from: { opacity: '0', transform: 'translate3d(0, 6px, 0)' },
          to: { opacity: '1', transform: 'translate3d(0, 0, 0)' }
        },
        // 折叠展开：高度 + 透明度，内容不跳
        'lp-reveal': {
          from: { opacity: '0', transform: 'translate3d(0, -4px, 0)' },
          to: { opacity: '1', transform: 'translate3d(0, 0, 0)' }
        },
        // 按下反馈：iOS 的 scale(0.96)
        'lp-press': {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(0.96)' },
          '100%': { transform: 'scale(1)' }
        }
      },
      animation: {
        'slide-in': 'lp-slide-in 260ms cubic-bezier(0.32, 0.72, 0, 1) both',
        reveal: 'lp-reveal 200ms cubic-bezier(0.32, 0.72, 0, 1) both',
        press: 'lp-press 180ms cubic-bezier(0.32, 0.72, 0, 1)'
      }
    }
  },
  plugins: [require('tailwindcss-animate')]
}
