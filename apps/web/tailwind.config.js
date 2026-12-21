/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'SF Pro Display', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        obsidian: '#09090b',
        glass: 'rgba(24, 24, 28, 0.78)',
      },
      boxShadow: {
        glass: '0 24px 60px rgba(0, 0, 0, 0.65)',
        pill: '0 10px 30px rgba(0, 0, 0, 0.55)',
      },
    },
  },
  plugins: [],
};
