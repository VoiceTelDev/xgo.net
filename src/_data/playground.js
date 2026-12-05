import { readFileSync } from "node:fs";
import api from "./api.js";
import { playgroundOf, scriptJson } from "../../tools/playground.mjs";

/**
 * The API playground's operations (task 257), from the same reference the pages under
 * /developers/api/ render. `json` is what the playground page embeds for its script.
 */
export default function () {
	const products = JSON.parse(readFileSync(new URL("./products.json", import.meta.url), "utf8"));
	const playground = playgroundOf(api(), products);
	return { ...playground, json: scriptJson(playground) };
}
