import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { closeBrowserServer } from "./isolated";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import express from "express";
import { errorHandler } from "../server/src/api";
import { createApp } from "../server/src/app";
import { healthSchema } from "../shared/health";

const readiness = vi.fn(async () => false);
let server: Server;
let origin: string;
beforeAll(async () => {
  const harness = express();
  harness.disable("x-powered-by");
  harness.get("/failure", async () => {
    throw new Error("sensitive details");
  });
  harness.use(errorHandler);
  harness.use(createApp(resolve("client/public"), readiness));
  server = harness.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test port");
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await server[Symbol.asyncDispose]();
});

it("serves only the public health contract without caching or server details", async () => {
  const response = await fetch(origin + "/api/health");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.has("x-powered-by")).toBe(false);
  const directives = response.headers
    .get("content-security-policy")
    ?.split(/;\s*/);
  expect(directives).toEqual(
    expect.arrayContaining([
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "font-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
    ]),
  );
  expect(healthSchema.parse(await response.json())).toEqual({ status: "ok" });
});

it.each([
  ["/api", "GET"],
  ["/api/unknown", "GET"],
  ["/api/health", "POST"],
])("%s %s fails closed with a JSON 404", async (path, method) => {
  const response = await fetch(origin + path, { method });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: { code: "NOT_FOUND" } });
});

it.each([
  [400, '{"test":'],
  [413, JSON.stringify({ test: "a".repeat(33 * 1024) })],
] as const)(
  "returns a sanitized %i for malformed or oversized input",
  async (status, body) => {
    const response = await fetch(origin + "/api/health", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: { code: "INVALID_REQUEST" },
    });
  },
);

it("keeps unexpected async failures private", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await fetch(origin + "/failure");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "INTERNAL_ERROR" },
    });
    expect(log).toHaveBeenCalledWith("Unhandled request failure");
  } finally {
    log.mockRestore();
  }
});

it("reports readiness independently of liveness without leaking driver failures", async () => {
  readiness.mockRejectedValueOnce(new Error("private SQL details"));
  for (const code of [503, 503, 200]) {
    if (code === 200) readiness.mockResolvedValueOnce(true);
    const result = await fetch(origin + "/api/ready");
    expect(result.status).toBe(code);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({
      status: code === 200 ? "ok" : "unavailable",
    });
    expect((await fetch(origin + "/api/health")).status).toBe(200);
  }
  expect(readiness).toHaveBeenCalledTimes(3);
});

it("does not expose a workspace or grant a session without owner configuration", async () => {
  const session = await fetch(origin + "/api/session");
  expect(session.headers.get("cache-control")).toBe("no-store");
  expect(await session.json()).toBeNull();
  const response = await fetch(origin + "/api/login", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-oscar": "1",
      origin: "https://oscaros.store",
    },
    body: JSON.stringify({ password: "invalid" }),
  });
  expect(response.status).toBe(503);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.json()).toEqual({ error: { code: "UNAVAILABLE" } });
});

it("closes a browser fixture even when a preconnected socket never sends HTTP", async () => {
  const fixture = createServer().listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const addr = fixture.address();
  if (!addr || typeof addr === "string") throw new Error("Missing test port");
  const accepted = once(fixture, "connection");
  const socket = connect(addr.port, "127.0.0.1");
  try {
    await accepted;
    const end = once(socket, "close");
    await closeBrowserServer(fixture);
    await end;
    expect(fixture.listening).toBe(false);
  } finally {
    socket.destroy();
  }
});
