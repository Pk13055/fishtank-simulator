import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'assets-src/', '.superpowers/', 'shots/']),
  tseslint.configs.recommended,
);
