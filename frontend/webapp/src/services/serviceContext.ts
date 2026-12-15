import { createContext } from 'react';
import { defaultService } from './defaultService';
import type { VerificationService } from './verificationService';

/** The engine when VITE_API_BASE_URL is set, otherwise the mock; tests provide their own. */
export const VerificationServiceContext = createContext<VerificationService>(defaultService);
