import globals from "globals";

export default [
	{
		ignores: ["_site/", "node_modules/", "coverage/"],
	},
	{
		files: [
			"tests/**/*.js",
			"tools/**/*.{js,mjs}",
			"src/_data/**/*.js",
			"eleventy.config.js",
			"vitest.config.js",
		],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: "module",
			globals: {
				...globals.node,
			},
		},
		rules: {
			"no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
			"no-undef": "error",
			"no-var": "error",
			"prefer-const": "error",
			eqeqeq: ["error", "always"],
		},
	},
	{
		files: ["src/assets/js/**/*.js"],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: "script",
			globals: {
				...globals.browser,
			},
		},
		rules: {
			"no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
			"no-undef": "error",
			"no-var": "error",
			"prefer-const": "error",
			eqeqeq: ["error", "always"],
		},
	},
	{
		// The API playground's script is a set of modules, which its tests import too.
		files: ["src/assets/js/playground/**/*.js"],
		languageOptions: {
			sourceType: "module",
		},
	},
];
