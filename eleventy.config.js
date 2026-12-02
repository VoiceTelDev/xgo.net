export default function (eleventyConfig) {
	eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
	// The public copy of the OpenAPI spec is published as it is; src/_data/api.js builds the
	// reference from it, and tools/sync-spec.mjs makes it.
	eleventyConfig.addPassthroughCopy({ "src/developers/openapi.yaml": "developers/openapi.yaml" });
	// The analytics library is Mixpanel's own, at the version package.json pins, with its licence.
	// The site serves it itself, so a page runs no script from anywhere else, and
	// src/assets/js/analytics.js loads it only on a build that was given a project token.
	eleventyConfig.addPassthroughCopy({
		"node_modules/mixpanel-browser/dist/mixpanel-jslib-snippet.min.js":
			"assets/js/vendor/mixpanel-snippet.min.js",
		"node_modules/mixpanel-browser/dist/mixpanel.min.js": "assets/js/vendor/mixpanel.min.js",
		"node_modules/mixpanel-browser/LICENSE": "assets/js/vendor/mixpanel-LICENSE.txt",
	});

	return {
		dir: {
			input: "src",
			output: "_site",
		},
		htmlTemplateEngine: "njk",
		markdownTemplateEngine: "njk",
	};
}
