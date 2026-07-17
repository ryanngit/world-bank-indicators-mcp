#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createWorldBankServer } from "./server.js";
import { WorldBankClient } from "./world-bank.js";

const server = createWorldBankServer(new WorldBankClient());

server.connect(new StdioServerTransport()).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`world-bank-indicators: ${message}`);
  process.exitCode = 1;
});
