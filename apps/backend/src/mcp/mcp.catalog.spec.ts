/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { Controller, Get, Module, RequestMethod, Type } from "@nestjs/common";
import { MODULE_PATH, PATH_METADATA } from "@nestjs/common/constants";
import {
  ApplicationConfig,
  GraphInspector,
  MetadataScanner,
  NestContainer,
} from "@nestjs/core";
import { PathsExplorer } from "@nestjs/core/router/paths-explorer";
import { RoutePathFactory } from "@nestjs/core/router/route-path-factory";
import { DependenciesScanner } from "@nestjs/core/scanner";
import { OUTBOUND_EVENT_NAME_TO_ENUM } from "@ringee/platform";
import * as services from "@ringee/services";
import {
  MCP_TOOLS,
  OPERATIONS,
  getMcpTool,
  type Operation,
} from "../generated/agent-contracts/operations";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { SdkModule } from "../api/sdk/sdk.module";
import { AppModule } from "../app.module";
import { catalogTool } from "./mcp.tools";

/**
 * DP-202 / DP-203: the operation catalog in packages/agent is the one source
 * of what the MCP server registers, and every name it uses must exist. The
 * server compiles a generated copy of it (src/generated/agent-contracts); the
 * agent package's tests keep that copy fresh.
 */
const registered = mcpToolEntries();

const belongsToPublicApi = (path: string) =>
  /^\/v1(?:\/|$)/.test(path) || path === "/integrations/custom/click-to-call";

/** Discover the same controllers and paths as Nest, without starting providers. */
async function publicRoutesIn(root: Type<unknown>): Promise<string[]> {
  const config = new ApplicationConfig();
  const container = new NestContainer(config);
  const metadata = new MetadataScanner();
  await new DependenciesScanner(
    container,
    metadata,
    new GraphInspector(container),
    config,
  ).scan(root);
  const explorer = new PathsExplorer(metadata);
  const pathFactory = new RoutePathFactory(config);
  const modules = container.getModules();
  const routes: string[] = [];
  for (const { controllers, metatype } of modules.values()) {
    const modulePath =
      Reflect.getMetadata(MODULE_PATH + modules.applicationId, metatype) ??
      Reflect.getMetadata(MODULE_PATH, metatype);
    for (const { metatype: controller } of controllers.values()) {
      if (!controller) continue;
      const controllerPaths: string | string[] = Reflect.getMetadata(
        PATH_METADATA,
        controller,
      );
      const prototype = controller.prototype;
      for (const route of explorer.scanForPaths(prototype, prototype)) {
        const paths = [controllerPaths]
          .flat()
          .flatMap((ctrlPath) =>
            route.path.flatMap((methodPath) =>
              pathFactory.create({ modulePath, ctrlPath, methodPath }),
            ),
          );
        for (const path of paths) {
          if (!belongsToPublicApi(path)) continue;
          // The Dialer SDK has its own contract and authentication.
          if (metatype === SdkModule && /^\/v1\/sdk(?:\/|$)/.test(path))
            continue;
          routes.push(`${RequestMethod[route.requestMethod]} ${path}`);
        }
      }
    }
  }
  return routes.sort();
}

const declaredPublicRoutes = OPERATIONS.flatMap((operation: Operation) => {
  const binding = operation.interfaces.public;
  return binding.status === "available"
    ? binding.routes.map((r) => `${r.method} ${r.path}`)
    : [];
}).sort();

describe("MCP tools come from the operation catalog (DP-203)", () => {
  it("registers every catalog tool exactly once", () => {
    const names = registered.map((entry) => entry.data.toolName).sort();
    assert.deepEqual(
      names,
      MCP_TOOLS.map(({ tool }) => tool.name).sort(),
      "Each catalog tool needs one @McpTool(catalogTool(name)) handler, and nothing else may be registered",
    );
  });

  it("takes every name, description, schema and hint from its catalog entry", () => {
    const handWritten = registered
      .filter(
        (entry) =>
          JSON.stringify(entry.data) !==
            JSON.stringify(catalogTool(entry.data.toolName)) ||
          entry.data.zod !== getMcpTool(entry.data.toolName)?.tool.input,
      )
      .map((entry) => entry.data.toolName);
    assert.deepEqual(
      handWritten,
      [],
      "Write @McpTool(catalogTool(name)) and change the tool in packages/agent/src/operations",
    );
  });

  it("refuses a tool the catalog does not know (negative check)", () => {
    assert.throws(
      () => catalogTool("start_call"),
      /not in the operation catalog/,
    );
  });
});

/** `Class.method` → whether an exported service class has that method. */
function serviceMethodExists(reference: string): boolean {
  const [className, method] = reference.split(".");
  const cls = (services as Record<string, unknown>)[className ?? ""];
  if (typeof cls !== "function" || !method) return false;
  return (
    typeof (cls.prototype as Record<string, unknown>)[method] === "function"
  );
}

describe("the catalog names things that exist (DP-202)", () => {
  it("names an existing method of an exported service for each operation that has one", () => {
    const missing = OPERATIONS.filter(
      (operation) =>
        operation.service && !serviceMethodExists(operation.service),
    ).map((operation) => `${operation.id}: ${operation.service}`);
    assert.deepEqual(missing, []);
  });

  it("notices a service method that does not exist (negative check)", () => {
    assert.equal(serviceMethodExists("ContactService.listContacts"), true);
    assert.equal(serviceMethodExists("ContactService.noSuchMethod"), false);
    assert.equal(serviceMethodExists("NoSuchService.list"), false);
  });

  it("lists only outbound events the event spec declares", () => {
    const unknown = OPERATIONS.flatMap((operation) =>
      (operation.emits ?? [])
        .filter((event) => !(event in OUTBOUND_EVENT_NAME_TO_ENUM))
        .map((event) => `${operation.id}: ${event}`),
    );
    assert.deepEqual(unknown, []);
  });

  it("declares each public route of the consumer contract once, with the router's path", () => {
    const fixture = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../test/contracts/public-api.contract.json"),
        "utf8",
      ),
    ) as { routes: Array<{ method: string; path: string }> };
    const contract = fixture.routes.map((r) => `${r.method} ${r.path}`).sort();
    assert.deepEqual(declaredPublicRoutes, contract);
  });
});

describe("registered Public API routes match the operation catalog (DP-502)", () => {
  const assertDeclared = async (root: Type<unknown>) => {
    assert.deepEqual(
      await publicRoutesIn(root),
      declaredPublicRoutes,
      "Each registered /api/v1 route needs a Public API operation binding",
    );
  };

  it("declares every registered route and registers every declaration", async () => {
    await assertDeclared(AppModule);
  });

  it("rejects an undeclared route from an added Nest module", async () => {
    @Controller("v1")
    class UndeclaredController {
      @Get("undeclared")
      read() {}
    }
    @Module({ imports: [AppModule], controllers: [UndeclaredController] })
    class WithUndeclaredRoute {}

    await assert.rejects(assertDeclared(WithUndeclaredRoute), (error) => {
      assert.ok(error instanceof assert.AssertionError);
      assert.ok(error.actual.includes("GET /v1/undeclared"));
      assert.ok(!error.expected.includes("GET /v1/undeclared"));
      return true;
    });
  });
});
