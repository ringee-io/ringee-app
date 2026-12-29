import { Module } from "@nestjs/common";
import { AiAgentsPlatformModule } from "@ringee/platform";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_TOOLS,
  AssistantUsageService,
} from "@ringee/services";
import { McpModule } from "../mcp/mcp.module";
import { AssistantController } from "./assistant.controller";
import { McpAssistantTools } from "./mcp-assistant-tools";

/**
 * The floating assistant. Its services live in `@ringee/services` and reach
 * Ringee's operations through `ASSISTANT_TOOLS`, which only the API can
 * provide: the operations are the MCP server's own functions. The backoffice
 * takes from here how much it is used.
 */
@Module({
  imports: [McpModule, AiAgentsPlatformModule],
  controllers: [AssistantController],
  providers: [
    ...ASSISTANT_PROVIDERS,
    McpAssistantTools,
    { provide: ASSISTANT_TOOLS, useExisting: McpAssistantTools },
  ],
  exports: [AssistantUsageService],
})
export class AssistantModule {}
