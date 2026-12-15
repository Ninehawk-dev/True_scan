import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SheetPanel from './SheetPanel';
import type { ArtworkConfig } from '../lib/types';

// An engine deployed before sheet printing sends a config with no `sheet` and no `layout`.
// The panel must still render: a missing field used to blank the whole screen.
const oldConfig = {
  id: 1,
  brand_id: 1,
  name: 'Box seal',
  filename: 'seal.pdf',
  artwork_url: 'https://example.test/seal.pdf',
  pages: [{ width_mm: 148.17, height_mm: 47.62, trim_box: false }],
  placement: { page: 0, x_mm: 100, y_mm: 3, size_mm: 15, rotation: 0, white_backing: true },
  created_at: '2026-09-27T10:00:00',
  updated_at: '2026-09-27T10:00:00',
  updated_by: 'Godmode',
  quiet_mm: 1,
  footprint_mm: {},
} as unknown as ArtworkConfig;

describe('SheetPanel', () => {
  it('renders against an engine that has no sheet settings yet', () => {
    render(<SheetPanel config={oldConfig} onSave={async () => undefined} />);
    expect(screen.getByRole('heading', { name: 'Sheet printing' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Print several labels per sheet/)).not.toBeChecked();
  });

  it('shows the grid once sheet printing is on', () => {
    render(<SheetPanel config={{ ...oldConfig, sheet: { enabled: true, paper: 'A4', orientation: 'portrait', margin_mm: 10, gutter_mm: 10, columns: null, rows: null, crop_marks: true } } as ArtworkConfig} onSave={async () => undefined} />);
    expect(screen.getByText('1 × 4 = 4')).toBeInTheDocument();
  });
});
