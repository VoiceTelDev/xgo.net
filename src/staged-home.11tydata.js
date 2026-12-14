// While the site was staged its homepage was served at /new/. A launched build writes this page
// there, to send a visitor who kept that address on to the homepage. A staged build does not
// write it: /new/ is the homepage itself then.
export default function () {
	return {
		permalink: process.env.XGO_STAGING === "1" ? false : "/new/index.html",
		eleventyExcludeFromCollections: true,
	};
}
