import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CellMap, { cellCounts } from './CellMap';

const clean = '.'.repeat(192);
const put = (cells: string, index: number, mark: string) => cells.slice(0, index) + mark + cells.slice(index + 1);

describe('CellMap', () => {
  it('counts each kind of cell', () => {
    const cells = put(put(put(clean, 5, 'x'), 100, '?'), 150, ':');
    expect(cellCounts(cells)).toEqual({ ok: 189, weak: 1, wrong: 1, unread: 1 });
  });

  it('draws both grids and says in words what the marks show', () => {
    // One wrong cell in the top grid; two unread in the right grid.
    const cells = put(put(put(clean, 2 * 16 + 5, 'x'), 96 + 3, '?'), 96 + 4, '?');
    const { container } = render(<CellMap cells={cells} />);
    expect(screen.getByRole('img', { name: /Top grid: 1 cells read as another colour, 0 unread/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /Right grid: 0 cells read as another colour, 2 unread/ })).toBeTruthy();
    expect(container.querySelectorAll('rect')).toHaveLength(192);
    expect(container.querySelectorAll('rect.wrong')).toHaveLength(1);
    expect(container.querySelectorAll('circle.hole')).toHaveLength(2);
    expect(screen.getByText(/Of 192 cells: 1 read as another colour/)).toBeTruthy();
  });

  it('draws nothing for a read of the wrong length', () => {
    const { container } = render(<CellMap cells="..x" />);
    expect(container.firstChild).toBeNull();
  });
});
