#!/usr/bin/env node
import { createLabServer } from "./server.ts";

const instance = createLabServer();
const { port, host } = await instance.start();
process.stdout.write(
  `tucana-lab server listening on http://${host}:${port} (trace file: ${instance.getActiveTraceFile()})\n`,
);

const shutdown = async () => {
  await instance.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
