const NON_PROSE_FIELD_KEY =
  /(^|_)(ticker|tickers|key|keys|url|urls|link|links|source|sources|id|ids|number|numbers|code|codes|handle|handles|slug|slugs|ref|refs)($|_)/i;

/**
 * Returns `false` for custom-field keys whose values are structured tokens (tickers, URLs, keys,
 * IDs, numbers, codes, handles, slugs, refs) so browsers do not paint spellcheck squiggles over
 * non-prose values, while keeping spellcheck enabled on prose fields.
 */
export function isProseFieldKey(key: string): boolean {
  return !NON_PROSE_FIELD_KEY.test(key);
}
