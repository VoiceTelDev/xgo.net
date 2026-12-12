/**
 * The API playground page (task 257): the visitor saves their key, picks an operation, fills in
 * its form, and sees the API's live answer. The operations come from the page (built from the
 * reference by tools/playground.mjs), the logic from core.js, and the key from key-store.js.
 *
 * Text from the API and from the visitor is only ever set as text, never as markup. The one
 * markup set is the operation's description, which the site's own build wrote.
 */

import * as bulkPanel from "./bulk-panel.js";
import * as core from "./core.js";
import * as keys from "./key-store.js";

const HOSTS = ["xgo.net", "www.xgo.net", "localhost", "127.0.0.1"];
const FIRST = "lookupCallerName";

function boot(rootEl) {
	const $ = (selector) => rootEl.querySelector(selector);
	if (!HOSTS.includes(location.hostname)) {
		return unavailable(rootEl, "The playground works on xgo.net only.");
	}
	if (!window.indexedDB || !window.crypto?.subtle) {
		return unavailable(
			rootEl,
			"This browser cannot keep a key safely, so the playground is off here."
		);
	}
	const data = JSON.parse(document.getElementById("playground-data").textContent);
	const state = {
		api: rootEl.dataset.api,
		ops: data.groups.flatMap((group) => group.operations),
		op: null,
		identity: null,
		unusable: "",
		values: {},
		file: null,
		el: {
			keyState: $("[data-key-state]"),
			keyDetail: $("[data-key-detail]"),
			keySet: $("[data-key-set]"),
			keyReplace: $("[data-key-replace]"),
			keyRemove: $("[data-key-remove]"),
			keyForm: $("[data-key-form]"),
			keyInput: $("[data-key-input]"),
			keyError: $("[data-key-error]"),
			keyCancel: $("[data-key-cancel]"),
			nav: $("[data-op-nav]"),
			title: $("[data-op-title]"),
			method: $("[data-op-method]"),
			path: $("[data-op-path]"),
			doc: $("[data-op-doc]"),
			text: $("[data-op-text]"),
			access: $("[data-op-access]"),
			charge: $("[data-op-charge]"),
			form: $("[data-op-form]"),
			fields: $("[data-op-fields]"),
			error: $("[data-op-error]"),
			send: $("[data-op-send]"),
			confirm: $("[data-op-confirm]"),
			confirmTitle: $("[data-confirm-title]"),
			confirmText: $("[data-confirm-text]"),
			confirmSend: $("[data-confirm-send]"),
			confirmCancel: $("[data-confirm-cancel]"),
			response: $("[data-response]"),
			curl: $("[data-curl]"),
			copy: $("[data-curl-copy]"),
		},
	};
	rootEl.classList.add("is-ready");
	state.bulk = bulkPanel.mount(rootEl, state.api);
	wireKey(state);
	wireOperation(state);
	window.addEventListener("hashchange", () => select(state, core.opFromHash(location.hash)));
	select(state, core.opFromHash(location.hash));
	refreshKey(state);
}

function unavailable(rootEl, message) {
	const note = rootEl.querySelector("[data-unavailable]");
	note.textContent = message;
	note.hidden = false;
}

/* The key ---------------------------------------------------------------------------------- */

function wireKey(state) {
	const { el } = state;
	const open = (replace) => {
		el.keyForm.hidden = false;
		el.keyForm.querySelector("[data-key-form-title]").textContent = replace
			? "Replace the key"
			: "Save a key";
		el.keyInput.value = "";
		el.keyError.hidden = true;
		el.keyInput.focus();
	};
	el.keySet.addEventListener("click", () => open(false));
	el.keyReplace.addEventListener("click", () => open(true));
	el.keyCancel.addEventListener("click", () => {
		el.keyInput.value = "";
		el.keyForm.hidden = true;
	});
	el.keyRemove.addEventListener("click", async () => {
		if (window.confirm("Remove the saved key from this browser?")) {
			await keys.forget();
			await refreshKey(state);
		}
	});
	el.keyForm.addEventListener("submit", async (event) => {
		event.preventDefault();
		try {
			await keys.save(el.keyInput.value);
		} catch (err) {
			el.keyError.textContent = err.message;
			el.keyError.hidden = false;
			return;
		} finally {
			el.keyInput.value = "";
		}
		el.keyForm.hidden = true;
		await refreshKey(state);
	});
}

/** Asks the API who the saved key is, and shows it. */
async function refreshKey(state) {
	const { el } = state;
	const saved = await keys.status();
	state.identity = null;
	state.unusable = "";
	el.keySet.hidden = saved.saved;
	el.keyReplace.hidden = !saved.saved;
	el.keyRemove.hidden = !saved.saved;
	if (!saved.saved) {
		show(
			state,
			"No key saved",
			"Save a key to send requests from this browser. Nothing is sent until you press Send."
		);
		if (state.op) {
			permit(state);
		}
		return;
	}
	show(state, "Checking the key…", "");
	try {
		const init = await keys.authorize({
			method: "GET",
			headers: { Accept: "application/json" },
		});
		const response = await fetch(`${state.api}/v1/whoami`, init);
		if (response.ok) {
			state.identity = await response.json();
			show(state, "Key saved", core.describeKey(state.identity));
		} else {
			state.unusable = "The saved key was refused. Replace it to send this request.";
			show(
				state,
				"Key refused",
				`The API answered ${response.status} for the saved key. It may be revoked, paused, expired or mistyped: replace it.`
			);
		}
	} catch {
		state.unusable =
			"The API could not be reached to check the key. Reload the page to try again.";
		show(
			state,
			"Key saved",
			"The API could not be reached to check the key. Try again in a moment."
		);
	}
	if (state.op) {
		permit(state);
	}
}

function show(state, label, detail) {
	state.el.keyState.textContent = label;
	state.el.keyDetail.textContent = detail;
}

/* The operation ---------------------------------------------------------------------------- */

function wireOperation(state) {
	const { el } = state;
	el.form.addEventListener("submit", (event) => {
		event.preventDefault();
		prepare(state);
	});
	el.form.addEventListener("input", (event) => {
		if (event.target.name === "playground-body") {
			state.values.body = event.target.value;
		} else if (event.target.type === "file") {
			state.file = event.target.files[0] || null;
		} else if (event.target.name) {
			state.values[event.target.name] = event.target.value;
		}
		el.confirm.hidden = true;
		curl(state);
	});
	el.form.addEventListener("change", (event) => {
		if (event.target.type === "file") {
			state.file = event.target.files[0] || null;
			curl(state);
		}
	});
	el.confirmSend.addEventListener("click", () => {
		el.confirm.hidden = true;
		send(state);
	});
	el.confirmCancel.addEventListener("click", () => {
		el.confirm.hidden = true;
		el.send.focus();
	});
	el.copy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(el.curl.textContent);
			el.copy.textContent = "Copied";
		} catch {
			el.copy.textContent = "Copy failed";
		}
		setTimeout(() => (el.copy.textContent = "Copy"), 1500);
	});
}

function select(state, id) {
	const op =
		state.ops.find((candidate) => candidate.id === id) ||
		state.ops.find((candidate) => candidate.id === FIRST) ||
		state.ops[0];
	state.op = op;
	state.file = null;
	state.values = core.defaults(op, state.identity, () => crypto.randomUUID());
	state.values.body = op.body ? op.body.example : "";
	for (const link of state.el.nav.querySelectorAll("[data-op]")) {
		if (link.dataset.op === op.id) {
			link.setAttribute("aria-current", "true");
			link.closest("details").open = true;
		} else {
			link.removeAttribute("aria-current");
		}
	}
	render(state, op);
}

/** Lays out the chosen operation: its words and its fields, with nothing sent yet. */
function render(state, op) {
	const { el } = state;
	el.title.textContent = op.summary;
	el.method.textContent = op.method;
	el.method.className = `api-method api-method--${op.method.toLowerCase()}`;
	el.path.textContent = op.path;
	el.doc.href = op.doc;
	el.text.innerHTML = op.description.map((p) => `<p>${p}</p>`).join("");
	el.send.textContent = `Send ${op.method}`;
	el.error.hidden = true;
	el.confirm.hidden = true;
	el.fields.replaceChildren(...op.params.map((p) => field(state, op, p)), ...body(state, op));
	empty(state, "Press Send to run this request. The answer shows here.");
	permit(state);
}

/**
 * Shows what the saved key may do with the chosen operation, and which others it may not
 * call, and puts the key's own account in a path that has none yet. It leaves what was
 * entered, and any answer shown, as they are.
 */
function permit(state) {
	const { el, op } = state;
	const own = el.fields.querySelector('[name="account_id"]');
	if (state.identity && own && !own.value) {
		own.value = state.identity.accountId;
		state.values.account_id = own.value;
	}
	const access = core.access(op, state.identity);
	el.access.textContent = !access.ok && state.unusable ? state.unusable : access.reason;
	el.access.hidden = access.ok;
	const warning = core.warningFor(op, state.identity);
	el.charge.textContent = warning.charge;
	el.charge.hidden = !warning.charge;
	el.send.disabled = !access.ok;
	for (const link of el.nav.querySelectorAll("[data-op]")) {
		const target = state.ops.find((candidate) => candidate.id === link.dataset.op);
		link.classList.toggle("is-locked", !core.access(target, state.identity).ok);
	}
	if (state.bulk) {
		state.bulk.permit(state.identity, state.unusable);
	}
	curl(state);
}

function field(state, op, p) {
	const id = `pg-${op.id}-${p.in}-${p.name}`;
	const wrap = element("div", "field");
	const label = element("label", "field__label", p.name);
	label.htmlFor = id;
	if (p.required) {
		label.append(" ", element("span", "playground__required", "Required"));
	}
	let control;
	if (p.values.length > 0) {
		control = element("select", "input");
		if (!p.required) {
			control.append(new Option("", ""));
		}
		for (const value of p.values) {
			control.append(new Option(value, value));
		}
	} else {
		control = element("input", "input");
		control.type = "text";
		control.placeholder = p.example;
		control.autocomplete = "off";
		control.spellcheck = false;
	}
	control.id = id;
	control.name = p.name;
	control.value = state.values[p.name] ?? "";
	control.required = p.required;
	const note = element("p", "form__note");
	note.innerHTML = [`<code>${p.in}</code> · ${p.type}`, p.description]
		.filter(Boolean)
		.join(" · ");
	wrap.append(label, control, note);
	return wrap;
}

function body(state, op) {
	if (!op.body) {
		return [];
	}
	const parts = [];
	if (op.body.kind === "file") {
		const wrap = element("div", "field field--full");
		const label = element("label", "field__label", "File to upload");
		label.htmlFor = `pg-${op.id}-file`;
		const input = element("input", "input playground__file");
		input.type = "file";
		input.id = label.htmlFor;
		input.accept = op.body.contentTypes.join(",") + ",.csv,.xlsx";
		wrap.append(
			label,
			input,
			element(
				"p",
				"form__note",
				"A CSV or XLSX file of numbers. Or type the rows below instead."
			)
		);
		parts.push(wrap);
	}
	const wrap = element("div", "field field--full");
	const label = element(
		"label",
		"field__label",
		op.body.kind === "file" ? "Rows (CSV)" : "Request body (JSON)"
	);
	label.htmlFor = `pg-${op.id}-body`;
	if (op.body.required && op.body.kind !== "file") {
		label.append(" ", element("span", "playground__required", "Required"));
	}
	const area = element("textarea", "input playground__body");
	area.id = label.htmlFor;
	area.name = "playground-body";
	area.spellcheck = false;
	area.rows = Math.min(14, Math.max(4, state.values.body.split("\n").length + 1));
	area.value = state.values.body;
	wrap.append(label, area);
	parts.push(wrap);
	return parts;
}

function curl(state) {
	let requestBody = null;
	try {
		requestBody = core.bodyFor(state.op, state.values.body || "", state.file);
	} catch {
		requestBody = null;
	}
	state.el.curl.textContent = core.curlFor(state.api, state.op, state.values, requestBody);
}

/** Checks what was entered, then asks first when the request changes something. */
function prepare(state) {
	const { el, op } = state;
	el.error.hidden = true;
	if (!core.access(op, state.identity).ok) {
		return;
	}
	try {
		core.urlFor(state.api, op, state.values);
		core.bodyFor(op, state.values.body || "", state.file);
	} catch (err) {
		el.error.textContent = err.message;
		el.error.hidden = false;
		return;
	}
	const warning = core.warningFor(op, state.identity);
	if (!warning.confirm) {
		send(state);
		return;
	}
	el.confirm.classList.toggle("playground__confirm--danger", warning.danger);
	el.confirmTitle.textContent = warning.title;
	el.confirmText.textContent = [warning.text, warning.charge].filter(Boolean).join(" ");
	el.confirmSend.textContent = `Send ${op.method}`;
	el.confirm.hidden = false;
	el.confirmSend.focus();
}

async function send(state) {
	const { el, op } = state;
	const url = core.urlFor(state.api, op, state.values);
	const requestBody = core.bodyFor(op, state.values.body || "", state.file);
	let init = { method: op.method, headers: core.headersFor(op, state.values, requestBody) };
	if (requestBody) {
		init.body = requestBody.content;
	}
	el.send.disabled = true;
	empty(state, "Sending…");
	const started = performance.now();
	try {
		if (!op.public) {
			init = await keys.authorize(init);
		}
		const response = await fetch(url, init);
		await answer(state, response, Math.round(performance.now() - started));
		if (op.changes && response.ok) {
			await refreshKey(state);
		}
	} catch (err) {
		failed(state, err);
	} finally {
		el.send.disabled = !core.access(op, state.identity).ok;
	}
}

/* The answer ------------------------------------------------------------------------------- */

let download = null;

function empty(state, message) {
	release();
	state.el.response.replaceChildren(element("p", "text-sm text-slate", message));
}

function release() {
	if (download) {
		URL.revokeObjectURL(download);
		download = null;
	}
}

async function answer(state, response, ms) {
	release();
	const type = response.headers.get("Content-Type") || "";
	const parts = [];
	const status = element(
		"p",
		`playground__status playground__status--${Math.floor(response.status / 100)}xx`
	);
	status.append(
		element("strong", "", String(response.status)),
		" ",
		response.statusText || core.statusWord(response.status),
		element("span", "playground__elapsed", `${ms} ms`)
	);
	parts.push(status);
	parts.push(headers(response.headers));
	if (core.isText(type)) {
		const text = await response.text();
		if (text) {
			parts.push(code(core.prettyBody(text)));
		} else {
			parts.push(element("p", "text-sm text-slate", "No body."));
		}
		if (!type.includes("json") && text) {
			parts.push(
				saveLink(
					new Blob([text], { type }),
					core.downloadName(response.headers.get("Content-Disposition"), type)
				)
			);
		}
	} else {
		const blob = await response.blob();
		parts.push(
			saveLink(blob, core.downloadName(response.headers.get("Content-Disposition"), type))
		);
	}
	state.el.response.replaceChildren(...parts);
}

function headers(list) {
	const details = element("details", "playground__headers");
	const rows = [];
	list.forEach((value, name) => {
		const row = element("tr");
		row.append(element("th", "", name), element("td", "", value));
		rows.push(row);
	});
	const table = element("table", "data-table data-table--sans");
	const tbody = element("tbody");
	tbody.append(...rows);
	table.append(tbody);
	details.append(element("summary", "", `Headers (${rows.length})`), table);
	return details;
}

function code(text) {
	const wrap = element("div", "code playground__code");
	const pre = element("pre", "code__body");
	pre.tabIndex = 0;
	pre.textContent = text;
	wrap.append(pre);
	return wrap;
}

function saveLink(blob, name) {
	download = URL.createObjectURL(blob);
	const link = element("a", "btn btn--line btn--sm", `Save ${name}`);
	link.href = download;
	link.download = name;
	const p = element("p", "playground__save");
	p.append(link);
	return p;
}

function failed(state, err) {
	release();
	const box = element("div", "form__error");
	box.setAttribute("role", "alert");
	box.append(
		element("strong", "", "The browser could not reach the API. "),
		err?.message || "",
		element(
			"p",
			"",
			"If this keeps happening, the API may not yet accept requests from this page. The curl command below works from a terminal either way."
		)
	);
	state.el.response.replaceChildren(box);
}

function element(name, className = "", text = "") {
	const node = document.createElement(name);
	if (className) {
		node.className = className;
	}
	if (text) {
		node.textContent = text;
	}
	return node;
}

const root = document.querySelector("[data-playground]");
if (root) {
	boot(root);
}
