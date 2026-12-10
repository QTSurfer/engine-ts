import { readFileSync } from "node:fs";

/**
 * Reads a CSV file of the fixtures: the first line names the columns, and a row is a map of column name to text.
 * The files hold only numbers and plain words, so there is no quoting.
 *
 * @param path the file, relative to the `fixtures` directory
 */
export function rows(path: string): Record<string, string>[] {
  const text = readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf-8");
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const header = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row: Record<string, string> = {};
    header.forEach((name, i) => {
      row[name] = cells[i];
    });
    return row;
  });
}

/** The integer in a column of a row. */
export function big(row: Record<string, string>, column: string): bigint {
  return BigInt(row[column]);
}
