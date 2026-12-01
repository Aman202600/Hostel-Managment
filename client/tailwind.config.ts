import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Atkinson Hyperlegible"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        brand: {
          ink: '#111827',
          muted: '#374151',
          surface: '#F4F6F9',
          card: '#FFFFFF',
          border: '#94A3B8',
          outline: '#1E293B',
          corridor: '#E2E8F0',
          focus: '#1D4ED8',
          black: '#0F172A',
        },
        status: {
          permanentBg: '#1F3A5F',
          permanentText: '#FFFFFF',
          dailyBg: '#FFE7A8',
          dailyBorder: '#8A5A00',
          dailyText: '#4A2E00',
          freeBg: '#FFFFFF',
          freeBorder: '#1E7B4F',
          freeText: '#14532D',
        },
        alert: {
          badge: '#C2410C',
          badgeText: '#FFFFFF',
          bannerBg: '#C2410C',
          bannerText: '#FFFFFF',
          okBg: '#166534',
          okText: '#FFFFFF',
          dangerBg: '#B91C1C',
          dangerText: '#FFFFFF',
        },
      },
      spacing: {
        'tap-min': '48px',
        'tap-input': '60px',
        'tap-action': '68px',
      },
      minHeight: {
        'tap-min': '48px',
        'tap-input': '60px',
        'tap-action': '68px',
      },
      minWidth: {
        'tap-min': '48px',
      },
      borderRadius: {
        tile: '12px',
        card: '16px',
        sheet: '24px',
        pill: '9999px',
      },
      fontSize: {
        base: ['16px', { lineHeight: '1.5' }],
        lg: ['18px', { lineHeight: '1.4' }],
        xl: ['20px', { lineHeight: '1.3' }],
        '2xl': ['24px', { lineHeight: '1.25' }],
        '3xl': ['26px', { lineHeight: '1.2' }],
      },
    },
  },
  plugins: [],
};

export default config;
