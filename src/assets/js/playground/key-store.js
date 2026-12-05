/**
 * The API playground's key store (task 257): the visitor's API key, encrypted on this device and
 * kept in this browser only.
 *
 * The key is encrypted under an AES-GCM 256 key that is wrapped by a master key made with
 * `extractable: false` and kept in IndexedDB as an opaque CryptoKey: the browser holds it, and
 * script can use it but never read it. There is no way to read the key back: `authorize` is the
 * only use of it, and it only sets the Authorization header of the request about to be sent.
 */

const DB_NAME = "xgo-api-playground";
const DB_VERSION = 1;
const KEYS = "keys";
const SECRETS = "secrets";
const MASTER_ID = "master";
const KEY_ID = "apiKey";

const AES = { name: "AES-GCM", length: 256 };

let opened = null;

function db() {
	if (!opened) {
		opened = new Promise((resolve, reject) => {
			const request = indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				for (const name of [KEYS, SECRETS]) {
					if (!request.result.objectStoreNames.contains(name)) {
						request.result.createObjectStore(name, { keyPath: "id" });
					}
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	}
	return opened;
}

async function run(storeName, mode, action) {
	const store = (await db()).transaction(storeName, mode).objectStore(storeName);
	return new Promise((resolve, reject) => {
		const request = action(store);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

const read = (storeName, id) => run(storeName, "readonly", (store) => store.get(id));
const write = (storeName, value) => run(storeName, "readwrite", (store) => store.put(value));
const remove = (storeName, id) => run(storeName, "readwrite", (store) => store.delete(id));

async function master() {
	const found = await read(KEYS, MASTER_ID);
	if (found) {
		return found.key;
	}
	const key = await crypto.subtle.generateKey(AES, false, ["wrapKey", "unwrapKey"]);
	await write(KEYS, { id: MASTER_ID, key });
	return key;
}

const iv = () => crypto.getRandomValues(new Uint8Array(12));

/** Whether a key is saved, and when. */
export async function status() {
	const found = await read(SECRETS, KEY_ID);
	return found ? { saved: true, at: found.at } : { saved: false, at: 0 };
}

/** Encrypts the key and saves it in place of any other. The caller clears its field. */
export async function save(plaintext) {
	const key = String(plaintext || "").trim();
	if (!key) {
		throw new Error("Paste a key first.");
	}
	const wrapping = await master();
	const data = await crypto.subtle.generateKey(AES, true, ["encrypt", "decrypt"]);
	const wrapIv = iv();
	const wrapped = await crypto.subtle.wrapKey("raw", data, wrapping, {
		name: "AES-GCM",
		iv: wrapIv,
	});
	const bytes = new TextEncoder().encode(key);
	const dataIv = iv();
	const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: dataIv }, data, bytes);
	bytes.fill(0);
	await write(SECRETS, {
		id: KEY_ID,
		wrapped,
		wrapIv,
		sealed,
		dataIv,
		at: Date.now(),
		origin: location.origin,
	});
}

/** Forgets the saved key. */
export async function forget() {
	await remove(SECRETS, KEY_ID);
}

async function open() {
	const found = await read(SECRETS, KEY_ID);
	if (!found) {
		throw new Error("No API key is saved.");
	}
	if (found.origin !== location.origin) {
		throw new Error("The saved key belongs to another site.");
	}
	const wrapping = (await read(KEYS, MASTER_ID))?.key;
	if (!wrapping) {
		throw new Error("This device's lock is gone. Remove the key and save it again.");
	}
	const data = await crypto.subtle.unwrapKey(
		"raw",
		found.wrapped,
		wrapping,
		{ name: "AES-GCM", iv: found.wrapIv },
		AES,
		false,
		["decrypt"]
	);
	const bytes = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: found.dataIv },
		data,
		found.sealed
	);
	return new TextDecoder().decode(bytes);
}

/** A copy of a fetch's init with the saved key in its Authorization header. */
export async function authorize(init) {
	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${await open()}`);
	return { ...init, headers };
}
