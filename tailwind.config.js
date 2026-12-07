/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      screens: {
        tablet: '768px',
        desktop: '1180px'
      },
      fontFamily: {
        serif: [
          'KaTeX_Main',
          'Latin Modern Roman',
          'Newsreader',
          'Source Han Serif CN',
          'Noto Serif SC',
          'Songti SC',
          'STSong',
          'Georgia',
          'serif'
        ],
        sans: [
          'KaTeX_Main',
          'Newsreader',
          'Plus Jakarta Sans',
          'Source Han Serif CN',
          'Noto Serif SC',
          'PingFang SC',
          'HarmonyOS Sans SC',
          'Microsoft YaHei UI',
          'sans-serif'
        ],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
};
