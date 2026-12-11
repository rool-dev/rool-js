import assert from "node:assert/strict";
import { test } from "node:test";
import { RoolClient, RoolProblem } from "../src/index.js";

const ROUTE_CHANGED_HEADER = "Rool-Machine-Route-Changed";

function problemResponse(status: number, headers: HeadersInit = {}): Response {
  return new Response(
    JSON.stringify({
      type: "https://docs.rool.dev/sdk/#problem-test",
      title: "Test response",
      status,
      code: "test",
      detail: "Test response",
    }),
    {
      status,
      headers: {
        "Content-Type": "application/problem+json",
        ...headers,
      },
    },
  );
}

function routeChangedResponse(): Response {
  return problemResponse(421, { [ROUTE_CHANGED_HEADER]: "1" });
}

function uploadStream(bytes: readonly number[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.from(bytes));
      controller.close();
    },
  });
}

function fileResponse(): Response {
  return new Response(
    `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/v2/machines/machine-1/dav/rool-drive/file.bin</d:href>
    <d:propstat><d:prop>
      <d:creationdate>2026-08-16T10:00:00.000Z</d:creationdate>
      <d:displayname>file.bin</d:displayname>
      <d:getcontentlength>3</d:getcontentlength>
      <d:getcontenttype>application/octet-stream</d:getcontenttype>
      <d:getetag>&quot;created&quot;</d:getetag>
      <d:getlastmodified>Sun, 16 Aug 2026 10:00:00 GMT</d:getlastmodified>
      <d:resourcetype/>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`,
    {
      status: 201,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    },
  );
}

test("marked 421 retries replay an ordinary request body", async () => {
  const bodies: BodyInit[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (_input, init) => {
      assert.ok(init?.body);
      bodies.push(init.body);
      if (bodies.length === 1) return routeChangedResponse();
      return new Response(JSON.stringify({ name: "Renamed" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const settings = await client
    .machine("machine-1")
    .settings.replace({ name: "Renamed" });

  assert.deepEqual(settings, { name: "Renamed" });
  assert.deepEqual(bodies, ['{"name":"Renamed"}', '{"name":"Renamed"}']);
});

test("unmarked and unrelated failures are never retried", async (context) => {
  const cases: Array<[string, () => Response]> = [
    ["unmarked 421", () => problemResponse(421)],
    [
      "wrong marker value",
      () => problemResponse(421, { [ROUTE_CHANGED_HEADER]: "true" }),
    ],
    ["marked 503", () => problemResponse(503, { [ROUTE_CHANGED_HEADER]: "1" })],
  ];

  for (const [name, response] of cases) {
    await context.test(name, async () => {
      let calls = 0;
      const client = new RoolClient({
        apiUrl: "https://api.example.test",
        fetch: async () => {
          calls++;
          return response();
        },
      });

      await assert.rejects(client.machine("machine-1").settings.get());
      assert.equal(calls, 1);
    });
  }
});

test("network failures are never retried", async () => {
  const failure = new TypeError("network failed");
  let calls = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async () => {
      calls++;
      throw failure;
    },
  });

  await assert.rejects(
    client.machine("machine-1").settings.get(),
    (error) => error === failure,
  );
  assert.equal(calls, 1);
});

test("aborting during route-change backoff prevents another attempt", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  let calls = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async () => {
      calls++;
      setTimeout(() => controller.abort(reason), 10);
      return routeChangedResponse();
    },
  });

  await assert.rejects(
    client
      .machine("machine-1")
      .files.read("/rool-drive/file.bin", { signal: controller.signal }),
    (error) => error === reason,
  );
  assert.equal(calls, 1);
});

test("a directly passed ReadableStream is not retried", async () => {
  let calls = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async () => {
      calls++;
      return routeChangedResponse();
    },
  });

  await assert.rejects(
    client
      .machine("machine-1")
      .files.write("/rool-drive/file.bin", uploadStream([1, 2, 3])),
  );
  assert.equal(calls, 1);
});

test("a stream factory creates a fresh upload body for every attempt", async () => {
  const received: number[][] = [];
  const progress: number[] = [];
  let factoryCalls = 0;
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (_input, init) => {
      assert.ok(init?.body instanceof ReadableStream);
      received.push([
        ...new Uint8Array(await new Response(init.body).arrayBuffer()),
      ]);
      if (received.length === 1) return routeChangedResponse();
      return fileResponse();
    },
  });

  const written = await client.machine("machine-1").files.write(
    "/rool-drive/file.bin",
    () => {
      factoryCalls++;
      return uploadStream([1, 2, 3]);
    },
    {
      onUploadProgress: ({ transferredBytes }) =>
        progress.push(transferredBytes),
    },
  );

  assert.equal(written.path, "/rool-drive/file.bin");
  assert.equal(factoryCalls, 2);
  assert.deepEqual(received, [
    [1, 2, 3],
    [1, 2, 3],
  ]);
  assert.deepEqual(progress, [0, 3, 0, 3]);
});

test("_request uses the SDK transport: auth, headers, 421 retries, 401 invalidation, and path guard", async () => {
  let calls = 0;
  let invalidated = 0;
  const seenHeaders: Headers[] = [];
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    client: { appName: "rool-web", appVersion: "1.2.3" },
    getTokens: async () => ({ accessToken: "id-token", roolToken: "proof-token" }),
    onAuthInvalidated: () => {
      invalidated++;
    },
    fetch: async (input, init) => {
      calls++;
      seenHeaders.push(new Headers(init?.headers));
      const url = String(input);
      if (url.endsWith("/v2/test-retry")) {
        if (calls === 1) return routeChangedResponse();
        return Response.json({ ok: true });
      }
      if (url.endsWith("/billing/portal")) {
        return Response.json({ error: "No billing account found" }, { status: 400 });
      }
      if (url.endsWith("/v2/unauth")) {
        return problemResponse(401);
      }
      throw new Error(`Unexpected url: ${url}`);
    },
  });

  const ok = await client._request("/v2/test-retry", { method: "POST", body: JSON.stringify({ a: 1 }) });
  assert.deepEqual(await ok.json(), { ok: true });
  assert.equal(calls, 2);
  assert.equal(seenHeaders[0].get("Authorization"), "Bearer id-token");
  assert.equal(seenHeaders[0].get("X-Rool-Token"), "proof-token");
  assert.equal(seenHeaders[0].get("X-Rool-App-Name"), "rool-web");
  assert.equal(seenHeaders[0].get("X-Rool-App-Version"), "1.2.3");
  assert.ok(seenHeaders[0].get("X-Rool-SDK-Version"));

  await assert.rejects(
    client._request("/billing/portal", { method: "POST" }),
    (error: unknown) =>
      error instanceof RoolProblem &&
      error.status === 400 &&
      error.message === "No billing account found",
  );

  const raw = await client._request("/billing/portal", { method: "POST" }, true);
  assert.equal(raw.status, 400);

  await assert.rejects(client._request("/v2/unauth"), RoolProblem);
  assert.equal(invalidated, 1);

  for (const bad of ["https://evil.test/steal", "//evil.test/steal", "/\\evil.test", "v2/relative"]) {
    await assert.rejects(client._request(bad), /root-relative/);
  }
});
