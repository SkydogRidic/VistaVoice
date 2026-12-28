/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_DIGITAL_HUMAN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
