import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RoolClient,
  RoolProblem,
  type AccountMcpProvider,
  type AccountMcpProviderList,
  type MachineMcpProvider,
  type MachineMcpProvidersApi,
  type McpAuthorization,
  type McpConnection,
} from "../src/index.js";

test("provider authorization encodes IDs and does not create a connection first", async () => {
  const requests: Array<{ path: string; method: string; body: unknown }> = [];
  const authorization: McpAuthorization = {
    authorizationId: "auth-id",
    authorizationUrl: "https://example.test/authorize",
    privacyDisclosureMd: "Read the [Privacy Policy](https://example.test/privacy).",
    expiresAt: "2026-09-02T13:42:44.165Z",
  };
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      requests.push({ path: new URL(String(input)).pathname, method: init?.method ?? "GET", body: init?.body });
      return Response.json(authorization);
    },
  });
  const providers: MachineMcpProvidersApi = client.machine("machine/id").mcpProviders;
  assert.deepEqual(await providers.startAuthorization("provider/id"), authorization);
  assert.deepEqual(requests, [{
    path: "/v2/machines/machine%2Fid/mcp-providers/provider%2Fid/authorization",
    method: "POST",
    body: undefined,
  }]);
});

test("provider authorization preserves API errors", async () => {
  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async () => Response.json({
      type: "about:blank",
      title: "MCP provider not found",
      status: 404,
      code: "mcp_provider_not_found",
      detail: "MCP provider not found or unavailable",
    }, { status: 404, headers: { "Content-Type": "application/problem+json" } }),
  });
  await assert.rejects(
    client.machine("machine").mcpProviders.startAuthorization("unavailable"),
    (error: unknown) => error instanceof RoolProblem && error.status === 404 && error.code === "mcp_provider_not_found",
  );
});

test("account MCP providers CRUD and machine provider list/connect", async () => {
  const requests: Array<{ path: string; method: string; body: unknown }> = [];
  const accountProvider: AccountMcpProvider = {
    id: "p_Ab12Cd",
    name: "Internal Tools",
    defaultConnectionName: "internal",
    description: "Account gateway",
    hostname: "mcp.example.test",
    authentication: { type: "oauth", clientId: true, clientSecret: true, scopes: ["api://example/mcp", "offline_access"] },
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  };
  const providerList: AccountMcpProviderList = {
    providers: [accountProvider],
    oauthRedirectUri: "https://api.example.test/mcp/oauth/callback",
    oauthClientMetadataUrl: "https://api.example.test/mcp/oauth/client-metadata.json",
  };
  const machineProvider: MachineMcpProvider = {
    id: "p_Ab12Cd",
    name: "Internal Tools",
    description: "Account gateway",
    source: "account",
    authenticationKind: "oauth",
    defaultConnectionName: "internal",
    hostname: "mcp.example.test",
  };
  const connection: McpConnection = {
    id: "conn-1",
    name: "internal",
    hostname: "mcp.example.test",
    providerId: "p_Ab12Cd",
    authentication: { type: "none" },
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  };

  const client = new RoolClient({
    apiUrl: "https://api.example.test",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, method, body });
      if (path === "/v2/accounts/acct%2F1/mcp-providers" && method === "GET") return Response.json(providerList);
      if (path === "/v2/accounts/acct%2F1/mcp-providers" && method === "POST") return Response.json(accountProvider, { status: 201 });
      if (path === "/v2/accounts/acct%2F1/mcp-providers/p_Ab12Cd" && method === "PATCH") return Response.json(accountProvider);
      if (path === "/v2/accounts/acct%2F1/mcp-providers/p_Ab12Cd" && method === "DELETE") return new Response(null, { status: 204 });
      if (path === "/v2/machines/m%2F1/mcp-providers" && method === "GET") return Response.json({ providers: [machineProvider] });
      if (path === "/v2/machines/m%2F1/mcp-providers/p_Ab12Cd/connect" && method === "POST") return Response.json(connection, { status: 201 });
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  });

  const acctProviders = client.account("acct/1").mcpProviders;
  assert.deepEqual(await acctProviders.list(), providerList);
  assert.deepEqual(
    await acctProviders.create({
      name: "Internal Tools",
      defaultConnectionName: "internal",
      url: "https://mcp.example.test/mcp",
      authentication: { type: "oauth", clientId: "oauth-app-id", scopes: ["api://example/mcp", "offline_access"] },
    }),
    accountProvider,
  );
  assert.deepEqual(
    await acctProviders.update("p_Ab12Cd", { authentication: { type: "oauth", clientSecret: "rotated" } }),
    accountProvider,
  );
  await acctProviders.remove("p_Ab12Cd");

  const machineProviders = client.machine("m/1").mcpProviders;
  assert.deepEqual(await machineProviders.list(), [machineProvider]);
  assert.deepEqual(await machineProviders.connect("p_Ab12Cd"), connection);

  assert.deepEqual(requests.map(({ method, path }) => `${method} ${path}`), [
    "GET /v2/accounts/acct%2F1/mcp-providers",
    "POST /v2/accounts/acct%2F1/mcp-providers",
    "PATCH /v2/accounts/acct%2F1/mcp-providers/p_Ab12Cd",
    "DELETE /v2/accounts/acct%2F1/mcp-providers/p_Ab12Cd",
    "GET /v2/machines/m%2F1/mcp-providers",
    "POST /v2/machines/m%2F1/mcp-providers/p_Ab12Cd/connect",
  ]);
});

// Compiled by typecheck, never run: legacy standalone and global MCP APIs must not remain in v6.
function checkRemovedLegacyApis(client: RoolClient): void {
  // @ts-expect-error Replaced in v6 by machine.mcpProviders.list() and account.mcpProviders.list().
  client.listMcpProviders();
  // @ts-expect-error Standalone machine connection creation was removed in v6; use account.mcpProviders.
  client.machine("m").mcpConnections.create({});
  // @ts-expect-error Per-connection auth replacement was removed in v6; update the account provider instead.
  client.machine("m").mcpConnections.replaceAuthentication("c", {});
}
void checkRemovedLegacyApis;
