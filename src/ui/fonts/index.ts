import localFont from "next/font/local";

/**
 * Both fonts are served from our own address, so no page waits for (or tells) anyone else.
 * They are the unchanged files of the npm packages @fontsource-variable/inter 6.0.1 and
 * @fontsource/ibm-plex-sans-arabic 6.0.0, under the SIL Open Font License 1.1 (LICENSE-*.txt here).
 *
 * The browser picks the font letter by letter: Inter first, then Plex for the Arabic letters
 * Inter doesn't have. So "كورس React" is set right in both, whatever the page's language.
 * Three weights are enough: 400 to read, 500 for names of things, 600 for titles and numbers.
 */
export const inter = localFont({
  src: "./inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-200B, U+2010-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});

export const plexArabic = localFont({
  src: [
    { path: "./ibm-plex-sans-arabic-arabic-400-normal.woff2", weight: "400" },
    { path: "./ibm-plex-sans-arabic-arabic-500-normal.woff2", weight: "500" },
    { path: "./ibm-plex-sans-arabic-arabic-600-normal.woff2", weight: "600" },
  ],
  variable: "--font-plex-arabic",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    // Its letters are drawn smaller than Inter's: this makes a line with both look like one size.
    { prop: "size-adjust", value: "110%" },
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC" },
  ],
});
