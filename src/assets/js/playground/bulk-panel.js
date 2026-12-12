/**
 * DOM controller for the playground's bulk spreadsheet upload panel (task 272).
 * Pure logic lives in bulk.js (tested at 100% in Node); this file wires the
 * form, drag-and-drop, preview/confirm flow, job polling, paged results table,
 * and CSV/XLSX downloads under the site's strict CSP.
 */

import * as bulk from "./bulk.js";
import * as keys from "./key-store.js";

const POLL_MS = 2000;
const RESULT_TRIES = 4;

/**
 * Asks for a finished job's results. Only the node that ran the job holds them, so a 503
 * from another one is tried again a few times.
 */
async function fetchResults(state, job, accept) {
	const url = bulk.downloadUrl(state.api, state.identity.accountId, job.id);
	for (let attempt = 1; ; attempt++) {
		const init = await keys.authorize({ method: "GET", headers: { Accept: accept } });
		const response = await fetch(url, init);
		if (response.status !== 503 || attempt === RESULT_TRIES) {
			return response;
		}
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
}

/** Mounts the bulk upload panel inside `rootEl` and returns `{ permit }`. */
export function mount(rootEl, apiBase) {
	const panel = rootEl.querySelector("[data-bulk-panel]");
	if (!panel) {
		return { permit() {} };
	}
	const $ = (sel) => panel.querySelector(sel);
	const state = {
		api: apiBase,
		identity: null,
		unusable: "",
		file: null,
		job: null,
		pollTimer: null,
		csv: { headers: [], rows: [] },
		page: 1,
		el: {
			access: $("[data-bulk-access]"),
			form: $("[data-bulk-form]"),
			product: $("[data-bulk-product]"),
			idempotency: $("[data-bulk-idempotency]"),
			tplCsv: $("[data-bulk-tpl-csv]"),
			tplXlsx: $("[data-bulk-tpl-xlsx]"),
			drop: $("[data-bulk-drop]"),
			fileInput: $("[data-bulk-file]"),
			fileName: $("[data-bulk-file-name]"),
			error: $("[data-bulk-error]"),
			upload: $("[data-bulk-upload]"),
			preview: $("[data-bulk-preview]"),
			previewSummary: $("[data-bulk-preview-summary]"),
			rejected: $("[data-bulk-rejected]"),
			rejectedList: $("[data-bulk-rejected-list]"),
			confirm: $("[data-bulk-confirm]"),
			confirmTitle: $("[data-bulk-confirm-title]"),
			confirmText: $("[data-bulk-confirm-text]"),
			confirmCharge: $("[data-bulk-confirm-charge]"),
			confirmSend: $("[data-bulk-confirm-send]"),
			confirmCancel: $("[data-bulk-confirm-cancel]"),
			status: $("[data-bulk-status]"),
			statusText: $("[data-bulk-status-text]"),
			progress: $("[data-bulk-progress]"),
			results: $("[data-bulk-results]"),
			resultsInfo: $("[data-bulk-results-info]"),
			table: $("[data-bulk-table]"),
			prev: $("[data-bulk-prev]"),
			next: $("[data-bulk-next]"),
			pageInfo: $("[data-bulk-page-info]"),
			dlCsv: $("[data-bulk-dl-csv]"),
			dlXlsx: $("[data-bulk-dl-xlsx]"),
			curl: $("[data-bulk-curl]"),
			curlCopy: $("[data-bulk-curl-copy]"),
		},
	};

	state.el.idempotency.value = crypto.randomUUID();
	wire(state);
	updateTemplates(state);
	updateCurl(state);

	return {
		permit(identity, unusable) {
			state.identity = identity;
			state.unusable = unusable || "";
			applyAccess(state);
			updateCurl(state);
		},
	};
}

function wire(state) {
	const { el } = state;

	el.product.addEventListener("change", () => {
		updateTemplates(state);
		updateCurl(state);
	});

	el.idempotency.addEventListener("input", () => updateCurl(state));

	el.fileInput.addEventListener("change", () => {
		setFile(state, el.fileInput.files[0] || null);
	});

	el.drop.addEventListener("dragover", (event) => {
		event.preventDefault();
		el.drop.classList.add("is-dragover");
	});
	el.drop.addEventListener("dragleave", () => {
		el.drop.classList.remove("is-dragover");
	});
	el.drop.addEventListener("drop", (event) => {
		event.preventDefault();
		el.drop.classList.remove("is-dragover");
		const dropped = event.dataTransfer?.files?.[0] || null;
		if (dropped) {
			setFile(state, dropped);
		}
	});

	el.form.addEventListener("submit", (event) => {
		event.preventDefault();
		uploadFile(state);
	});

	el.confirmSend.addEventListener("click", () => {
		confirmJob(state);
	});
	el.confirmCancel.addEventListener("click", () => {
		el.confirm.hidden = true;
		el.upload.focus();
	});

	el.prev.addEventListener("click", () => {
		if (state.page > 1) {
			state.page -= 1;
			renderTable(state);
		}
	});
	el.next.addEventListener("click", () => {
		state.page += 1;
		renderTable(state);
	});

	el.dlCsv.addEventListener("click", () => downloadResults(state, "csv"));
	el.dlXlsx.addEventListener("click", () => downloadResults(state, "xlsx"));

	el.curlCopy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(el.curl.textContent);
			el.curlCopy.textContent = "Copied";
		} catch {
			el.curlCopy.textContent = "Copy failed";
		}
		setTimeout(() => {
			el.curlCopy.textContent = "Copy";
		}, 1500);
	});
}

function setFile(state, file) {
	state.file = file;
	state.el.error.hidden = true;
	if (!file) {
		state.el.fileName.textContent = "No file chosen";
	} else {
		const kb = Math.max(1, Math.round(file.size / 1024));
		state.el.fileName.textContent = `${file.name} (${kb} KiB)`;
	}
	updateCurl(state);
}

function applyAccess(state) {
	const { el } = state;
	const access = bulk.bulkAccess(state.identity);
	el.access.textContent = !access.ok && state.unusable ? state.unusable : access.reason;
	el.access.hidden = access.ok;
	el.upload.disabled = !access.ok;
}

function updateTemplates(state) {
	const product = state.el.product.value;
	state.el.tplCsv.href = `/assets/templates/${product}.csv`;
	state.el.tplCsv.setAttribute("download", `${product}.csv`);
	state.el.tplXlsx.href = `/assets/templates/${product}.xlsx`;
	state.el.tplXlsx.setAttribute("download", `${product}.xlsx`);
}

function updateCurl(state) {
	const check = state.file ? bulk.validateFile(state.file) : null;
	const contentType = check && check.ok ? check.contentType : bulk.CSV_TYPE;
	const fileName = state.file ? state.file.name : "";
	state.el.curl.textContent = bulk.uploadCurl(
		state.api,
		state.identity?.accountId || "",
		state.el.product.value,
		fileName,
		contentType,
		state.el.idempotency.value
	);
}

function stopPolling(state) {
	if (state.pollTimer) {
		clearTimeout(state.pollTimer);
		state.pollTimer = null;
	}
}

function showError(state, message) {
	state.el.error.textContent = message;
	state.el.error.hidden = false;
}

async function uploadFile(state) {
	const { el } = state;
	el.error.hidden = true;
	const access = bulk.bulkAccess(state.identity);
	if (!access.ok) {
		showError(state, state.unusable || access.reason);
		return;
	}
	const check = bulk.validateFile(state.file);
	if (!check.ok) {
		showError(state, check.reason);
		return;
	}

	stopPolling(state);
	el.preview.hidden = true;
	el.confirm.hidden = true;
	el.status.hidden = true;
	el.results.hidden = true;
	el.upload.disabled = true;
	el.upload.textContent = "Uploading…";

	try {
		const headers = {
			Accept: "application/json",
			"Content-Type": check.contentType,
		};
		const idem = el.idempotency.value.trim();
		if (idem) {
			headers["Idempotency-Key"] = idem;
		}
		const init = await keys.authorize({
			method: "POST",
			headers,
			body: state.file,
		});
		const url = bulk.uploadUrl(state.api, state.identity.accountId, el.product.value);
		const response = await fetch(url, init);
		const bodyText = await response.text();
		if (!response.ok) {
			showError(state, bulk.problemMessage(response.status, bodyText));
			return;
		}
		const job = JSON.parse(bodyText);
		state.job = job;
		el.idempotency.value = crypto.randomUUID();
		updateCurl(state);
		renderPreview(state, job);
	} catch {
		showError(state, "The API could not be reached. Try again in a moment.");
	} finally {
		el.upload.textContent = "Upload & preview";
		applyAccess(state);
	}
}

function renderPreview(state, job) {
	const { el } = state;
	const parts = [
		`Job ${job.id}`,
		`${job.totalRows} valid`,
		`${job.invalidRows || 0} invalid`,
		`${job.duplicateRows || 0} duplicate`,
		`estimated cost ${bulk.formatMicros(job.costMicros)}`,
	];
	el.previewSummary.textContent = parts.join(" · ");
	const rejected = bulk.rejectedLines(job);
	el.rejectedList.replaceChildren(
		...rejected.map((line) => {
			const item = document.createElement("li");
			item.textContent = line;
			return item;
		})
	);
	el.rejected.hidden = rejected.length === 0;
	el.preview.hidden = false;

	if (job.state === "preview" && job.totalRows > 0) {
		const warning = bulk.confirmWarning(job, state.identity);
		el.confirmTitle.textContent = warning.title;
		el.confirmText.textContent = warning.text;
		el.confirmCharge.textContent = warning.charge;
		el.confirm.hidden = false;
	} else {
		el.confirm.hidden = true;
		updateJobStatus(state, job);
	}
}

async function confirmJob(state) {
	const { el, job } = state;
	if (!job || !state.identity) {
		return;
	}
	el.error.hidden = true;
	el.confirmSend.disabled = true;
	try {
		const init = await keys.authorize({
			method: "POST",
			headers: { Accept: "application/json" },
		});
		const url = bulk.confirmUrl(state.api, state.identity.accountId, job.id);
		const response = await fetch(url, init);
		if (!response.ok) {
			const bodyText = await response.text();
			showError(state, bulk.problemMessage(response.status, bodyText));
			return;
		}
		el.confirm.hidden = true;
		await pollJob(state);
	} catch {
		showError(state, "The API could not be reached to confirm the job.");
	} finally {
		el.confirmSend.disabled = false;
	}
}

async function pollJob(state) {
	if (!state.job || !state.identity) {
		return;
	}
	stopPolling(state);
	try {
		const init = await keys.authorize({
			method: "GET",
			headers: { Accept: "application/json" },
		});
		const url = bulk.jobUrl(state.api, state.identity.accountId, state.job.id);
		const response = await fetch(url, init);
		const bodyText = await response.text();
		if (!response.ok) {
			showError(state, bulk.problemMessage(response.status, bodyText));
			return;
		}
		const job = JSON.parse(bodyText);
		state.job = job;
		updateJobStatus(state, job);
		if (bulk.isPollingState(job.state)) {
			state.pollTimer = setTimeout(() => pollJob(state), POLL_MS);
		} else if (job.state === "completed") {
			await loadResults(state);
		}
	} catch {
		showError(state, "The API could not be reached while checking job progress.");
	}
}

function updateJobStatus(state, job) {
	const { el } = state;
	const total = job.totalRows || 0;
	const processed = job.processedRows || 0;
	el.progress.max = Math.max(1, total);
	el.progress.value = processed;
	const reason = job.reason ? ` (${job.reason})` : "";
	el.statusText.textContent = `State: ${job.state}${reason} — ${processed} of ${total} rows processed.`;
	el.status.hidden = false;
}

async function loadResults(state) {
	const { el, job } = state;
	try {
		const response = await fetchResults(state, job, bulk.CSV_TYPE);
		const text = await response.text();
		if (!response.ok) {
			// The download buttons stay within reach, to try again with.
			state.csv = { headers: [], rows: [] };
			el.results.hidden = false;
			renderTable(state);
			showError(state, bulk.resultsMessage(response.status, text));
			return;
		}
		state.csv = bulk.parseCsv(text);
		state.page = 1;
		el.results.hidden = false;
		renderTable(state);
	} catch {
		showError(state, "The results could not be loaded.");
	}
}

function renderTable(state) {
	const { el, csv } = state;
	const slice = bulk.pageSlice(csv.rows, state.page, bulk.PAGE_SIZE);
	state.page = slice.page;

	const thead = document.createElement("thead");
	const headRow = document.createElement("tr");
	for (const h of csv.headers) {
		const th = document.createElement("th");
		th.scope = "col";
		th.textContent = h;
		headRow.append(th);
	}
	thead.append(headRow);

	const tbody = document.createElement("tbody");
	for (const row of slice.items) {
		const tr = document.createElement("tr");
		for (let i = 0; i < csv.headers.length; i++) {
			const td = document.createElement("td");
			td.textContent = row[i] ?? "";
			tr.append(td);
		}
		tbody.append(tr);
	}
	el.table.replaceChildren(thead, tbody);

	const from = slice.total === 0 ? 0 : slice.start + 1;
	el.resultsInfo.textContent = `Showing ${from}–${slice.end} of ${slice.total} rows.`;
	el.pageInfo.textContent = `Page ${slice.page} of ${slice.totalPages}`;
	el.prev.disabled = slice.page <= 1;
	el.next.disabled = slice.page >= slice.totalPages;
}

async function downloadResults(state, format) {
	if (!state.job || !state.identity) {
		return;
	}
	state.el.error.hidden = true;
	const accept = format === "xlsx" ? bulk.XLSX_TYPE : bulk.CSV_TYPE;
	try {
		const response = await fetchResults(state, state.job, accept);
		if (!response.ok) {
			const bodyText = await response.text();
			showError(state, bulk.resultsMessage(response.status, bodyText));
			return;
		}
		const blob = await response.blob();
		const href = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = href;
		link.download = `${state.job.id}.${format}`;
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(href), 1000);
	} catch {
		showError(state, "The download failed. Try again in a moment.");
	}
}
