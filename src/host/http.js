/**
 * Small HTTP helpers shared by the plugin's routes.
 *
 * Every response is JSON with `no-store` and `nosniff`; write requests must be
 * `application/json`, which a cross-site HTML form cannot produce. Route
 * admission itself is owned by the Harness (`auth: "required"`); these helpers
 * only shape the response.
 */
import { MAX_BODY_BYTES } from "./constants.js";

/**
 * Write one JSON response.
 * @param res - the HTTP response.
 * @param status - status code.
 * @param value - the JSON payload.
 * @param options - `head` suppresses the body while keeping the length header,
 *   `headers` merges extra response headers.
 */
export function sendJson(res, status, value, options = {}) {
  let body;
  try {
    body = JSON.stringify(value);
  } catch (error) {
    res.writeHead(500, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify({ code: "serialization-failed", message: String(error) }));
    return;
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": String(Buffer.byteLength(body)),
    ...options.headers,
  });
  if (options.head === true) res.end();
  else res.end(body);
}

/** One JSON error body. */
export function sendError(res, status, code, message) {
  sendJson(res, status, { code, message });
}

export function sendMethodNotAllowed(res, allow) {
  res.writeHead(405, { allow, "cache-control": "no-store" });
  res.end();
}

/**
 * Read a small JSON body.
 * @param req - the HTTP request.
 * @returns an outcome discriminated by `ok`.
 */
export async function readJsonBody(req) {
  const type = String(req.headers["content-type"] ?? "").split(";", 1)[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    return { ok: false, status: 415, code: "unsupported-media-type", message: "content-type must be application/json" };
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        return { ok: false, status: 413, code: "payload-too-large", message: `request body exceeds ${MAX_BODY_BYTES} bytes` };
      }
      chunks.push(chunk);
    }
  } catch {
    return { ok: false, status: 400, code: "bad-request", message: "request body unreadable" };
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text.length === 0) return { ok: false, status: 400, code: "bad-request", message: "request body is empty" };
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: "bad-request", message: "request body must be a JSON object" };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, status: 400, code: "bad-request", message: "request body is not valid JSON" };
  }
}
