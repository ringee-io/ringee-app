import { Module } from "@nestjs/common";
import { McpFunc } from "./mcp.func";
import { McpOAuthMetadata } from "./mcp-oauth.metadata";
import { McpService } from "./mcp.service";
import { McpToolsRepository } from "./mcp.tools.repository";

@Module({
  providers: [McpFunc, McpService, McpToolsRepository, McpOAuthMetadata],
  exports: [McpService, McpFunc, McpToolsRepository, McpOAuthMetadata],
})
export class McpModule {}
