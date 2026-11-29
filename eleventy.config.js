export default function (eleventyConfig) {
	eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
	// The public copy of the OpenAPI spec is published as it is; src/_data/api.js builds the
	// reference from it, and tools/sync-spec.mjs makes it.
	eleventyConfig.addPassthroughCopy({ "src/developers/openapi.yaml": "developers/openapi.yaml" });

	return {
		dir: {
			input: "src",
			output: "_site",
		},
		htmlTemplateEngine: "njk",
		markdownTemplateEngine: "njk",
	};
}
