/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Engine origin for real verification, set on the Render static site. Unset runs the mock registry. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
