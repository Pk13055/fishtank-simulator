import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', '.worktrees/', 'assets-src/', '.superpowers/', 'shots/']),
  tseslint.configs.recommended,
);
