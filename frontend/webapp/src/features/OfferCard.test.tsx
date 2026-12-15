import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Offer } from '../lib/types';
import { VerificationServiceProvider } from '../services/VerificationServiceProvider';
import { createMockVerificationService } from '../services/verificationService';
import { memoryHistory } from '../test/memoryHistory';
import { OfferCard } from './OfferCard';

const OFFER: Offer = {
  id: '7',
  brandName: 'NINEHAWK',
  headline: '10% off your next order',
  message: 'Use this code at checkout.',
  couponCode: 'GENUINE10',
  ctaUrl: 'https://shop.example/serum',
};

function renderOffer(offer: Offer = OFFER) {
  const service = createMockVerificationService({ delayMs: 0, history: memoryHistory() });
  const trackOffer = vi.spyOn(service, 'trackOffer');
  render(
    <VerificationServiceProvider service={service}>
      <OfferCard offer={offer} />
    </VerificationServiceProvider>,
  );
  return trackOffer;
}

describe('OfferCard', () => {
  it('is labelled as an ad from the brand and counts one view', () => {
    const trackOffer = renderOffer();
    expect(screen.getByText('Offer from NINEHAWK · Ad')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Offer from NINEHAWK' })).toBeInTheDocument();
    expect(trackOffer).toHaveBeenCalledTimes(1);
    expect(trackOffer).toHaveBeenCalledWith('7', 'view');
  });

  it('counts code copies and link clicks', async () => {
    const user = userEvent.setup();
    const trackOffer = renderOffer();
    await user.click(screen.getByRole('button', { name: /Copy code|Copied/ }));
    const link = screen.getByRole('link', { name: 'Shop now' });
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    link.addEventListener('click', (event) => event.preventDefault());
    await user.click(link);
    expect(trackOffer.mock.calls.map((call) => call[1])).toEqual(['view', 'copy', 'click']);
  });

  it('leaves out the parts an offer does not have', () => {
    renderOffer({ id: '8', brandName: '', headline: 'Thanks for buying genuine' });
    expect(screen.getByText('Offer from the brand · Ad')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
