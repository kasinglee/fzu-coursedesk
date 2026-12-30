import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";

export async function connectTools({
  env = {},
  command = process.execPath,
} = {}) {
  const client = new Client({ name: "course-desk-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command,
    args: [join(import.meta.dirname, "server.mjs")],
    env: {
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      ...env,
    },
  });
  await client.connect(transport);
  return client;
}
