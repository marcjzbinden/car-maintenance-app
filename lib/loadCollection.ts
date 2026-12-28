// Each caller must order by a unique key (or end its ordering with one).
// A server cap can be smaller than the requested range, even on the first page.
export async function loadCollection<T>(
  page: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    count: number | null;
    error: { message: string } | null;
  }>,
  key: (row: T) => string,
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  const incomplete = "The collection changed or could not be loaded completely. Please retry.";
  do {
    const { data, count, error } = await page(rows.length, rows.length + 399);
    if (error) throw new Error(error.message);
    if (!data || count === null) throw new Error(incomplete);
    expected ??= count;
    if (count !== expected || (!data.length && rows.length < expected)) throw new Error(incomplete);
    for (const row of data) {
      const id = key(row);
      if (seen.has(id) || rows.length >= expected) throw new Error(incomplete);
      seen.add(id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}
