import type { ReactNode } from 'react';
import { VerificationServiceContext } from './serviceContext';
import type { VerificationService } from './verificationService';

interface VerificationServiceProviderProps {
  service: VerificationService;
  children: ReactNode;
}

export function VerificationServiceProvider({ service, children }: VerificationServiceProviderProps) {
  return <VerificationServiceContext.Provider value={service}>{children}</VerificationServiceContext.Provider>;
}
