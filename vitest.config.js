import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.test.js"],
		coverage: {
			provider: "istanbul",
			reporter: ["text", "json-summary", "lcov"],
			include: [
				"eleventy.config.js",
				"tools/openapi-reference.mjs",
				"tools/public-spec.mjs",
				"tools/playground.mjs",
				"src/assets/js/playground/core.js",
				"src/assets/js/playground/bulk.js",
			],
			thresholds: {
				statements: 100,
				branches: 100,
				functions: 100,
				lines: 100,
			},
		},
	},
});
