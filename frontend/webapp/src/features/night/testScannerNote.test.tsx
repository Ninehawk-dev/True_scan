import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCalibratedDemo } from '../../services/demoMode';
import { createEngineVerificationService } from '../../services/engineVerificationService';
import { memoryHistory } from '../../test/memoryHistory';
import { renderApp } from '../../test/renderApp';
import { skipLocation } from '../../lib/location';

const service = () => createEngineVerificationService({ baseUrl: 'https://engine.test', history: memoryHistory(), fetchImpl: vi.fn() });

afterEach(() => sessionStorage.clear());

describe('which scanner this is', () => {
  it('is said on the scan page while the calibrated scanner is on', async () => {
    skipLocation();
    setCalibratedDemo(true);
    renderApp('/scan', service());
    expect(await screen.findByText(/^Test scanner/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Normal scanner' })).toBeEnabled();
  });

  it('says nothing on the normal scanner', async () => {
    skipLocation();
    renderApp('/scan', service());
    expect(await screen.findByRole('heading', { name: 'Scan the SecureCode' })).toBeInTheDocument();
    expect(screen.queryByText(/^Test scanner/)).toBeNull();
  });
});
