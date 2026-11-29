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
        }
      },
      borderRadius: {
        // iOS 控件圆角：胶囊（full）、输入框 10px、卡片 16-20px、面板 22px
        sm2: '6px',
        sm3: '8px',
        md: '10px',
        lg: '14px',
        xl2: '18px',
        xl3: '22px',
        xl4: '28px'
      },
      boxShadow: {
        // 极轻的分层阴影：iOS 的 elevation 1~3
        hairline: '0 0 0 0.5px rgba(60,60,67,0.13)',
        card: '0 1px 2px rgba(0,0,0,0.04), 0 4px 14px -6px rgba(0,0,0,0.10)',
        lift: '0 2px 6px rgba(0,0,0,0.06), 0 12px 32px -12px rgba(0,0,0,0.18)',
        popover: '0 8px 28px -6px rgba(0,0,0,0.20), 0 2px 6px rgba(0,0,0,0.06)'
      },
      fontFamily: {
        // 优先 SF Pro（macOS/iOS 原生），Windows 回落到 Segoe UI Variable
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'system-ui',
          'sans-serif'
        ]
      },
      transitionTimingFunction: {
        // iOS 的标准缓动：起步快、收尾稳
        ios: 'cubic-bezier(0.32, 0.72, 0, 1)'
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
