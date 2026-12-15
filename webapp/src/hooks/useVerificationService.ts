import { useContext } from 'react';
import { VerificationServiceContext } from '../services/serviceContext';
import type { VerificationService } from '../services/verificationService';

export function useVerificationService(): VerificationService {
  return useContext(VerificationServiceContext);
}
