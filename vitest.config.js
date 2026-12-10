import { defineConfig } from "vitest/config";

// Tests run on the TypeScript in src/ directly, so they need no build first.
// vite.config.js builds the web bundle and is not used here.
export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		coverage: {
			include: ["src/**/*.ts"],
			reporter: ["text"],
		},
	},
});
