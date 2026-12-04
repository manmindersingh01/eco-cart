import localFont from 'next/font/local'

/*
 * Fraunces, the storefront's display serif for large headings. Served from
 * this app (Fontsource's copy), so a build never depends on reaching a font
 * service. The file carries the weight and optical-size axes: browsers pick
 * finer strokes at large sizes on their own.
 */
export const displayFont = localFont({
  src: '../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-standard-normal.woff2',
  variable: '--font-fraunces',
  weight: '100 900',
  display: 'swap',
  fallback: ['Georgia', 'Times New Roman', 'serif'],
  // Sizes the stand-in serif to match, so the headline does not jump when
  // Fraunces arrives.
  adjustFontFallback: 'Times New Roman',
})
