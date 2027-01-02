interface ImportMetaEnv {
  /** "1.<commit count>", set at build time (vite.config.ts, D-032). Absent in unit tests. */
  readonly VITE_APP_VERSION?: string;
  /** APP_URL's origin from apps/api/wrangler.jsonc, set at build time (vite.config.ts). */
  readonly VITE_APP_ORIGIN?: string;
}
