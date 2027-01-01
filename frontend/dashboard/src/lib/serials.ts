import type { Declaration, DownloadEntry, PrintFacts, PrintFile } from './types';

interface SerialParts {
  prefix: string;
  number: number;
  digits: number;
}

function split(serial: string): SerialParts | null {
  const m = /^(.*?)(\d{1,15})$/.exec(serial.trim());
  return m ? { prefix: m[1] ?? '', number: Number(m[2]), digits: (m[2] ?? '').length } : null;
}

function join({ prefix, digits }: SerialParts, number: number): string {
  return `${prefix}${String(number).padStart(digits, '0')}`;
}

/** How many labels a range holds, first and last included; null when the two can't be counted together. */
export function countRange(from: string, to: string): number | null {
  const a = split(from);
  const b = split(to);
  if (!a || !b || a.prefix.toUpperCase() !== b.prefix.toUpperCase() || b.number < a.number) return null;
  return b.number - a.number + 1;
}

/** "27" or "jd0-0027" typed for a job that starts at JD0-0001 is JD0-0027. Anything else stays as typed. */
export function completeSerial(typed: string, like: string): string {
  const text = typed.trim();
  const shape = split(like);
  const own = split(text);
  if (!shape || !own) return text;
  if (own.prefix === '') return join(shape, own.number);
  return own.prefix.toUpperCase() === shape.prefix.toUpperCase() ? join(shape, own.number) : text;
}

export interface SerialRange {
  from: string;
  to: string;
  units: number;
}

export const unitsIn = (ranges: SerialRange[]): number => ranges.reduce((n, r) => n + r.units, 0);

/** "JD0-0001 to JD0-0016, JD0-0018": for a sentence. Long lists end with how many more there are. */
export function rangesInWords(ranges: SerialRange[], most = 3): string {
  const shown = ranges.slice(0, most).map((r) => (r.units === 1 ? r.from : `${r.from} to ${r.to}`));
  const more = ranges.length - shown.length;
  return shown.join(', ') + (more > 0 ? ` and ${more} more ${more === 1 ? 'group' : 'groups'}` : '');
}

interface Declared {
  first_serial: string;
  last_serial: string;
  quantity: number;
  declarations?: Pick<Declaration, 'from_serial' | 'to_serial'>[];
}

/** Every stretch of a job's labels nobody has declared yet. Null when the serials don't simply count up. */
export function openRanges(job: Declared): SerialRange[] | null {
  const first = split(job.first_serial);
  const last = split(job.last_serial);
  if (!first || !last || first.prefix !== last.prefix || last.number - first.number + 1 !== job.quantity) return null;

  const done: [number, number][] = [];
  for (const d of job.declarations ?? []) {
    const a = split(d.from_serial);
    const b = split(d.to_serial);
    if (!a || !b || a.prefix !== first.prefix || b.prefix !== first.prefix) return null;
    done.push([a.number, b.number]);
  }
  done.sort((x, y) => x[0] - y[0]);

  const open: SerialRange[] = [];
  const add = (from: number, to: number) => {
    if (to >= from) open.push({ from: join(first, from), to: join(first, to), units: to - from + 1 });
  };
  let next = first.number;
  for (const [start, end] of done) {
    add(next, start - 1);
    next = Math.max(next, end + 1);
  }
  add(next, last.number);
  return open;
}

/**
 * The same stretches, cut to what has been downloaded: a label can only be declared printed once its print
 * file was taken. `missing` is the first file that still holds open labels and nobody has downloaded.
 */
export function printableRanges(
  job: Declared & { files: PrintFile[]; downloads?: Pick<DownloadEntry, 'file'>[] },
): { ranges: SerialRange[]; missing: PrintFile | null } | null {
  const open = openRanges(job);
  if (!open) return null;
  const taken = new Set((job.downloads ?? []).map((d) => d.file));
  const ranges: SerialRange[] = [];
  let missing: PrintFile | null = null;
  for (const range of open) {
    const from = split(range.from);
    const to = split(range.to);
    if (!from || !to) return null;
    let held: [number, number] | null = null;
    const keep = () => {
      if (held) ranges.push({ from: join(from, held[0]), to: join(from, held[1]), units: held[1] - held[0] + 1 });
      held = null;
    };
    for (const file of job.files) {
      const a = split(file.from_serial);
      const b = split(file.to_serial);
      if (!a || !b) return null;
      const start = Math.max(a.number, from.number);
      const end = Math.min(b.number, to.number);
      if (end < start) continue;
      if (!taken.has(file.index)) {
        if (!missing || file.index < missing.index) missing = file;
        keep();
      } else {
        held = [held ? held[0] : start, end];
      }
    }
    keep();
  }
  return { ranges, missing };
}

/** Where a label stands in the print files: no serial is printed on it, so a person has to count pages. */
export function placeInFile(serial: string, files: PrintFile[], facts: PrintFacts | null | undefined): { file: number; page: number; place: number | null } | null {
  const wanted = split(serial);
  if (!wanted || !facts) return null;
  for (const file of files) {
    const a = split(file.from_serial);
    const b = split(file.to_serial);
    if (!a || !b || a.prefix !== wanted.prefix || wanted.number < a.number || wanted.number > b.number) continue;
    const nth = wanted.number - a.number;
    if (facts.per_sheet > 1) return { file: file.index + 1, page: Math.floor(nth / facts.per_sheet) + 1, place: (nth % facts.per_sheet) + 1 };
    return { file: file.index + 1, page: nth * facts.pages + facts.code_page + 1, place: null };
  }
  return null;
}
