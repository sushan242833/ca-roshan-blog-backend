/**
 * `base`, or `base-N` for the first N (counting up from `firstSuffix`) that is
 * not taken. Posts, notices and authorities start at 2 ("tax-2"); categories
 * and tags have always started at 1 ("tax-1"), so their callers pass 1.
 */
export async function uniqueSlug(
  base: string,
  isTaken: (slug: string) => Promise<boolean>,
  firstSuffix = 2,
): Promise<string> {
  let slug = base;
  let suffix = firstSuffix;
  // eslint-disable-next-line no-await-in-loop
  while (await isTaken(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}
