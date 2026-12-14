// Design tokens shared with PowerMyCRM / Power My Tutor. Pages must not invent their own colours or radii.
module.exports = {
  content: ['./views/**/*.ejs', './src/view.js', './public/app.js'],
  theme: {
    extend: {
      colors: {
        cream: '#F5F1EA',
        surface: '#FFFFFF',
        ink: { DEFAULT: '#1C1917', soft: '#44403C', muted: '#78716C', faint: '#A8A29E' },
        line: { DEFAULT: 'rgba(28,25,23,0.10)', strong: 'rgba(28,25,23,0.15)' },
        brand: { DEFAULT: '#EA5A2A', hover: '#D64C1F', soft: '#FDEDE6' },
        green: { DEFAULT: '#168A4C', soft: '#E8F3EA' },
        amber: { DEFAULT: '#B54708', soft: '#FEF0C7' },
        danger: { DEFAULT: '#B42318', soft: '#FEE4E2' },
        chakra: '#C62828',
      },
      fontFamily: {
        display: ['Sora', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      borderRadius: { card: '16px', input: '12px' },
      boxShadow: { soft: '0 8px 30px rgba(28,25,23,0.08)' },
      letterSpacing: { display: '-0.025em', overline: '0.08em' },
    },
  },
  plugins: [],
};
