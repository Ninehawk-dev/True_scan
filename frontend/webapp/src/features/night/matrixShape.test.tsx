import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ShapePoint, VerificationResult } from '../../lib/types';
import { toShape, toVerificationResult } from '../../services/engineVerificationService';
import { MatrixShape, placePoint } from './MatrixShape';
import { NightRegistered } from './NightRegistered';

vi.mock('../../services/recallService', () => ({ lookupRecall: () => Promise.resolve(null) }));
vi.mock('../../services/storefrontService', () => ({ fetchStorefront: () => Promise.resolve(null) }));

const SHAPE: ShapePoint[] = [
  [0, 0, 3, 2],
  [15, 5, 15, 1],
  [7, 2, 8, 3],
];

const registered = (shape?: ShapePoint[]): VerificationResult => ({
  code: 'CP-0001',
  verdict: 'registered',
  state: 'registered',
  firstScan: true,
  scanCount: 1,
  flags: [],
  shape,
});

const show = (result: VerificationResult) =>
  render(
    <MemoryRouter>
      <NightRegistered result={result} />
    </MemoryRouter>,
  );

describe('the 3D mark of a colour-matrix label', () => {
  it('shows only when the result carries a shape', async () => {
    show(registered(SHAPE));
    expect(await screen.findByRole('heading', { name: '3D mark for this code' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '3D picture made for this code, seen from side 1 of 4' })).toBeInTheDocument();
  });

  it('is absent for classic labels', async () => {
    show(registered());
    await screen.findByRole('heading', { name: 'Registered' });
    expect(screen.queryByRole('heading', { name: '3D mark for this code' })).toBeNull();
  });

  it('turns a quarter at a time with the buttons', () => {
    render(<MatrixShape shape={SHAPE} />);
    const picture = screen.getByRole('img');
    expect(picture).toHaveAttribute('data-turns', '0');
    fireEvent.click(screen.getByRole('button', { name: 'Turn right' }));
    expect(picture).toHaveAttribute('data-turns', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Turn left' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn left' }));
    expect(picture).toHaveAttribute('data-turns', '3');
    expect(picture).toHaveAccessibleName(/side 4 of 4/);
  });

  it('never calls the pack genuine or the mark a proof, nor says what it is made from', async () => {
    const { container } = show(registered(SHAPE));
    await screen.findByRole('heading', { name: '3D mark for this code' });
    expect(container.textContent ?? '').not.toMatch(/colour|grid/i);
    expect(container.textContent?.toLowerCase()).not.toContain('genuine');
    expect(screen.getByText(/not a check of the pack/)).toBeInTheDocument();
  });

  it('places points so four quarter turns come back to the start', () => {
    const point: ShapePoint = [2, 1, 9, 2];
    expect(placePoint(point, 4)).toEqual(placePoint(point, 0));
    expect(placePoint(point, 1)).not.toEqual(placePoint(point, 0));
  });
});

describe('reading the shape from the server', () => {
  const VERIFY = { id: 7, pattern_id: 4, pattern_serial: 'SN-4', state: 'registered', scan_count: 1, retake_requested: false };

  it('keeps a well-formed shape on a registered result', () => {
    expect(toVerificationResult({ ...VERIFY, shape: SHAPE }).shape).toEqual(SHAPE);
  });

  it('drops it on any other result', () => {
    expect(toVerificationResult({ ...VERIFY, state: 'not_confirmed', shape: SHAPE }).shape).toBeUndefined();
  });

  it('refuses anything malformed', () => {
    expect(toShape(null)).toBeUndefined();
    expect(toShape([])).toBeUndefined();
    expect(toShape([[1, 2, 3]])).toBeUndefined();
    expect(toShape([[1, 2, 3, 9]])).toBeUndefined();
    expect(toShape([[1.5, 2, 3, 1]])).toBeUndefined();
    expect(toShape([[-1, 2, 3, 1]])).toBeUndefined();
    expect(toShape(Array.from({ length: 2000 }, () => [0, 0, 0, 1]))).toBeUndefined();
  });
});
