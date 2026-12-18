/**
 * The Studio desk faces the preview imports, loaded before a story renders.
 *
 * A face is fetched only once text first asks for it, so a story paints in the fallback and swaps
 * to the real type a moment later. A play whose first act lands in that window meets a different
 * layout: a `focus()` on a control near the fold scrolls it into view by an amount that depends on
 * the type it met, and the visual layer then captures two pages for one story. A story whose play
 * acts near the fold runs this as its `beforeEach`, so the play starts on the final type.
 *
 * Kept per story rather than in the preview: loading the faces before the first paint changes how
 * Chrome rasterises some glyphs, which would shift the approved captures of every other story.
 */
const STORY_FACES = [
  '400 16px "Instrument Sans"',
  '500 16px "Instrument Sans"',
  '600 16px "Instrument Sans"',
  '700 16px "Instrument Sans"',
  '400 16px "Bricolage Grotesque Variable"',
  '400 16px "JetBrains Mono"',
  '500 16px "JetBrains Mono"',
];

export async function loadStoryFonts(): Promise<void> {
  await Promise.all(STORY_FACES.map((face) => document.fonts.load(face)));
  await document.fonts.ready;
}
