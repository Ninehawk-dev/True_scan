import { describe, expect, it } from 'vitest';
import { completeSerial, countRange, openRanges, placeInFile, printableRanges, rangesInWords } from './serials';

const job = (declarations: [string, string][]) => ({
  first_serial: 'DB0001',
  last_serial: 'DB0200',
  quantity: 200,
  declarations: declarations.map(([from_serial, to_serial]) => ({ from_serial, to_serial })),
});

describe('countRange', () => {
  it('counts the first and the last label too', () => {
    expect(countRange('DB0124', 'DB0200')).toBe(77);
    expect(countRange('SN-2026-00010', 'SN-2026-00010')).toBe(1);
    expect(countRange('SN999', 'SN1000')).toBe(2);
  });

  it('gives nothing for ranges that make no sense', () => {
    expect(countRange('DB0200', 'DB0124')).toBeNull();
    expect(countRange('DA0001', 'DB0002')).toBeNull();
    expect(countRange('', 'DB0002')).toBeNull();
  });
});

describe('completeSerial', () => {
  it('fills in the prefix and the zeros', () => {
    expect(completeSerial('27', 'JD0-0001')).toBe('JD0-0027');
    expect(completeSerial(' jd0-27 ', 'JD0-0001')).toBe('JD0-0027');
  });

  it('leaves what it does not know alone', () => {
    expect(completeSerial('XX-0027', 'JD0-0001')).toBe('XX-0027');
    expect(completeSerial('', 'JD0-0001')).toBe('');
  });
});

describe('openRanges', () => {
  it('starts with the whole job', () => {
    expect(openRanges(job([]))).toEqual([{ from: 'DB0001', to: 'DB0200', units: 200 }]);
  });

  it('leaves out what is declared, in any order', () => {
    expect(openRanges(job([['DB0101', 'DB0123'], ['DB0001', 'DB0100']]))).toEqual([{ from: 'DB0124', to: 'DB0200', units: 77 }]);
  });

  it('gives every gap', () => {
    const open = openRanges(job([['DB0017', 'DB0017'], ['DB0041', 'DB0041']])) ?? [];
    expect(open.map((r) => [r.from, r.to, r.units])).toEqual([['DB0001', 'DB0016', 16], ['DB0018', 'DB0040', 23], ['DB0042', 'DB0200', 159]]);
    expect(rangesInWords(open, 2)).toBe('DB0001 to DB0016, DB0018 to DB0040 and 1 more group');
  });

  it('is empty once every label is declared, and null when the serials do not count up', () => {
    expect(openRanges(job([['DB0001', 'DB0200']]))).toEqual([]);
    expect(openRanges({ ...job([]), quantity: 12 })).toBeNull();
  });
});

const files = [0, 1, 2, 3].map((index) => ({ index, from_serial: `DB0${String(index * 50 + 1).padStart(3, '0')}`, to_serial: `DB0${String(index * 50 + 50).padStart(3, '0')}`, units: 50 }));

describe('printableRanges', () => {
  const printed = (taken: number[], declarations: [string, string][] = []) => printableRanges({ ...job(declarations), files, downloads: taken.map((file) => ({ file })) });

  it('offers every label once every file was downloaded', () => {
    expect(printed([0, 1, 2, 3])).toEqual({ ranges: [{ from: 'DB0001', to: 'DB0200', units: 200 }], missing: null });
  });

  it('skips a file nobody has downloaded', () => {
    expect(printed([0, 1, 3])).toEqual({
      ranges: [{ from: 'DB0001', to: 'DB0100', units: 100 }, { from: 'DB0151', to: 'DB0200', units: 50 }],
      missing: files[2],
    });
  });

  it('names the file to download first when nothing can be declared printed yet', () => {
    expect(printed([])).toEqual({ ranges: [], missing: files[0] });
    expect(printed([0], [['DB0001', 'DB0050']])).toEqual({ ranges: [], missing: files[1] });
  });
});

describe('placeInFile', () => {
  const facts = { width_mm: 40, height_mm: 30, pages: 1, code_page: 0, per_sheet: 1, paper: null };

  it('counts pages, one label each', () => {
    expect(placeInFile('DB0067', files, facts)).toEqual({ file: 2, page: 17, place: null });
  });

  it('counts every artwork page, and labels on a sheet', () => {
    expect(placeInFile('DB0002', files, { ...facts, pages: 2, code_page: 1 })).toEqual({ file: 1, page: 4, place: null });
    expect(placeInFile('DB0014', files, { ...facts, per_sheet: 12 })).toEqual({ file: 1, page: 2, place: 2 });
  });

  it('says nothing for a serial that is not in the job', () => {
    expect(placeInFile('DB0999', files, facts)).toBeNull();
    expect(placeInFile('DB0001', files, null)).toBeNull();
  });
});
