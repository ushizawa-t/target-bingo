import { defineConfig } from "vitest/config";

// vite.config.ts（Cloudflare プラグイン入り）を読み込まず、ルールエンジンだけを Node で検証する
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
