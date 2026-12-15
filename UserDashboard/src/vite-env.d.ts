/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The TrueScan engine, e.g. https://truescan-engineprod.onrender.com (no trailing slash). */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
