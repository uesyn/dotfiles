import { homedir } from "node:os";
import path from "node:path";
import { SandboxSupervisor } from "../../src/supervisor.ts";
import { createFakeVmFactory } from "../fake-vm.ts";

function parseArgs(argv: string[]): { configPath: string; socketPath: string } {
  let configPath: string | undefined;
  let socketPath: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--config") configPath = argv[++index];
    else if (argv[index] === "--socket") socketPath = argv[++index];
  }
  if (!configPath || !socketPath) throw new Error("usage: fake-supervisor.ts --config PATH --socket PATH");
  return { configPath, socketPath };
}

const { configPath, socketPath } = parseArgs(process.argv.slice(2));
const fake = createFakeVmFactory();
const supervisor = new SandboxSupervisor({
  configPath: path.resolve(configPath),
  socketPath: path.resolve(socketPath),
  homeDir: homedir(),
  createVm: fake.factory,
});

await supervisor.listen();
const shutdown = () => {
  void supervisor.close().finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
await supervisor.waitForClose();
