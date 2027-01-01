import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { saveResult } from './lib/resultCache';
import { createMockVerificationService } from './services/verificationService';
import { memoryHistory } from './test/memoryHistory';
import { renderApp } from './test/renderApp';

// [path, screen heading, active tab — null where spec §3 has no tab bar]
const CASES: Array<[string, string, string | null]> = [
  ['/', 'Check your product', 'Home'],
  ['/scan', 'Scan product code', 'Scan'],
  ['/scan/manual', 'Enter code manually', null],
  ['/verify/TS-4XK9-2210-QW', 'Checking this code', null],
  ['/result/TS-4XK9-2210-QW', 'Registered', 'Last check'],
  ['/product/aurora-vitamin-c-serum', 'Product details', 'Last check'],
  ['/product/aurora-vitamin-c-serum/journey', 'Trace journey', 'Last check'],
  ['/history', 'Scan history', 'History'],
  ['/report', 'Report a product', null],
  ['/report/success', 'Report sent', null],
  ['/product/aurora-vitamin-c-serum/warranty', 'Register warranty', 'Last check'],
];

describe('route table (spec §3)', () => {
  it.each(CASES)('%s renders "%s"', async (path, heading, tab) => {
    if (path.startsWith('/result/')) {
      const service = createMockVerificationService({ delayMs: 0, history: memoryHistory() });
      saveResult(await service.verifyCode('TS-4XK9-2210-QW'));
    }
    renderApp(path);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();

    const nav = screen.queryByRole('navigation', { name: 'Primary' });
    if (tab === null) {
      expect(nav).toBeNull();
    } else {
      expect(nav).not.toBeNull();
      expect(screen.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page');
    }
  });

  it('sends unknown paths home', async () => {
    renderApp('/does-not-exist');
    expect(await screen.findByRole('heading', { level: 1, name: 'Check your product' })).toBeInTheDocument();
  });
});
