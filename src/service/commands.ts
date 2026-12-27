import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { Command } from "commander";
import { getNodeHome, loadConfig, setAutopilotEnabled } from "../identity.js";
import { LaunchdManager } from "./launchd.js";
import { runCommand } from "./runtime.js";
import { buildServiceSpec, serviceLogPath, serviceName, type ServiceOptions } from "./spec.js";
import { SystemdManager } from "./systemd.js";
import type { ManagerDeps, ServiceManager, ServiceRole, ServiceSpec, ServiceState } from "./types.js";

export function createServiceManager(
  homeDir: string,
  role: ServiceRole = "autopilot",
  platform: NodeJS.Platform = process.platform
): ServiceManager {
  const deps: ManagerDeps = {
    run: runCommand,
    sleep: async (ms) => {
      await sleep(ms);
    },
    userHome: os.homedir(),
    uid: process.getuid?.() ?? 0,
  };
  const name = serviceName(homeDir, platform, os.homedir(), role);
  if (platform === "linux") return new SystemdManager(name, deps);
  if (platform === "darwin") return new LaunchdManager(name, serviceLogPath(homeDir, role), deps);
  throw new Error(`"agentmesh service" supports Linux (systemd) and macOS (launchd), not ${platform}.`);
}

export function describeState(state: ServiceState): string {
  if (state.running) return `running (pid ${state.pid})`;
  return state.installed ? "installed, not running" : "not installed";
}

async function installService(options: ServiceOptions): Promise<void> {
  const homeDir = getNodeHome();
  loadConfig(homeDir); // Fail now, not in a restart loop, when the node is not initialized.
  await installAndReport(createServiceManager(homeDir), buildServiceSpec(homeDir, options));
  setAutopilotEnabled(true, homeDir); // Only now: a failed install must not start automatic replies.
  console.log('Replies:    sent automatically. To approve them first, choose it at the top of "agentmesh ui".');
}

export async function installAndReport(manager: ServiceManager, spec: ServiceSpec): Promise<void> {
  const result = await manager.install(spec);

  console.log(`Service:    ${spec.name} — ${describeState(result.state)}`);
  console.log(`Definition: ${result.definitionPath}`);
  console.log(`Node:       ${spec.nodePath}`);
  console.log(`Claude:     ${spec.environment.AGENTMESH_CLAUDE_BIN}`);
  console.log(`Logs:       ${manager.logHint}`);
  for (const warning of result.warnings) console.log(`Warning:    ${warning}`);
  if (!result.state.running) {
    throw new Error(`The service was installed but is not running. Check the logs: ${manager.logHint}`);
  }
}

async function uninstallService(): Promise<void> {
  const homeDir = getNodeHome();
  const removed = await createServiceManager(homeDir).uninstall();
  console.log(
    removed
      ? `Service removed. Your identity and messages in ${homeDir} were kept.`
      : "The service is not installed."
  );
}

export function registerServiceCommands(program: Command): void {
  const service = program
    .command("service")
    .description("Run autopilot in the background with systemd (Linux) or launchd (macOS)");

  service
    .command("install")
    .description("Install or update the service, then start it. It restarts after a crash or reboot")
    .option("--model <model>", "Optional Claude model override")
    .option("--swarm-readonly", "Let TRUSTED_SWARM peers read files in the current folder", false)
    .option("--no-catchup", "Skip unanswered questions that are already in the inbox")
    .action(installService);

  service
    .command("uninstall")
    .description("Stop and remove the service. Keeps your identity and messages")
    .action(uninstallService);

  service
    .command("status")
    .description("Show whether the service is installed and running")
    .action(() => {
      const manager = createServiceManager(getNodeHome());
      console.log(`Service: ${describeState(manager.state())}`);
      console.log(`Logs:    ${manager.logHint}`);
    });
}
