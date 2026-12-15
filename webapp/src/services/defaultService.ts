import { createEngineVerificationService } from './engineVerificationService';
import { verificationService, type VerificationService } from './verificationService';

// VITE_API_BASE_URL is set at build time on the Render static site: labels are
// then verified by the engine. Without it the app runs on the mock registry.
const engineUrl = import.meta.env.VITE_API_BASE_URL?.trim();

export const defaultService: VerificationService = engineUrl
  ? createEngineVerificationService({ baseUrl: engineUrl })
  : verificationService;
