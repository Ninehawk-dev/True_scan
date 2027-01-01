import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// A screen's first load on a busy computer can take longer than the usual second.
configure({ asyncUtilTimeout: 5000 });

// As in Chrome 159 and later, where it returns a promise. An effect that hands it back to React breaks the page.
Element.prototype.scrollIntoView = () => Promise.resolve() as unknown as void;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});
