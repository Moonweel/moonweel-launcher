module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        rail: 'rgb(var(--mw-rail) / <alpha-value>)',
        canvas: 'rgb(var(--mw-canvas) / <alpha-value>)',
        panel: 'rgb(var(--mw-panel) / <alpha-value>)',
        surface: 'rgb(var(--mw-surface) / <alpha-value>)',
        surfaceHover: 'rgb(var(--mw-surface-hover) / <alpha-value>)',
        surfaceActive: 'rgb(var(--mw-surface-active) / <alpha-value>)',
        inputBg: 'rgb(var(--mw-input) / <alpha-value>)',
        borderSubtle: 'rgb(var(--mw-border) / <alpha-value>)',
        accent: 'rgb(var(--mw-accent) / <alpha-value>)',
        accentHover: 'rgb(var(--mw-accent-hover) / <alpha-value>)',
        accentDeep: 'rgb(var(--mw-accent-deep) / <alpha-value>)',
        cyanBrand: '#22d3ee',
        goldBrand: '#fbbf24',
        amethyst: '#c084fc'
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
};
