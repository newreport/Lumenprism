/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['class'],
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // ── ink：文字层级。深到浅共五级，对应 iOS 的 label 1..4 与 tertiary ──
        ink: {
          900: '#000000',
          700: '#1c1c1e',
          500: '#3a3a3c',
          400: '#8e8e93',
          300: '#aeaeb2',
          100: '#e5e5ea'
        },
        // ── paper：背景层级。对应 iOS 的 systemGroupedBackground / secondary / tertiary ──
        paper: {
          0: '#ffffff',
          50: '#f2f2f7',
          100: '#ffffff',
          200: '#e5e5ea'
        },
        // ── accent：iOS 系统蓝。深色模式另有一套，由 .dark 变体处理 ──
        accent: {
          DEFAULT: '#007aff',
          soft: '#e5f1ff',
          deep: '#0062cc',
          tint: '#f2f9ff'
        },
        // ── 语义色：与 iOS system colors 对齐 ──
        rose: {
          DEFAULT: '#ff3b30',
          soft: '#ffeceb'
        },
        amber: {
          DEFAULT: '#ff9500',
          soft: '#fff5e6'
        },
        green: {
          DEFAULT: '#34c759',
          soft: '#e8f9ee'
        },
        gray: {
          DEFAULT: '#8e8e93',
          soft: '#f2f2f7'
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
