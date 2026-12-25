import fs from "node:fs";
import path from "node:path";
import {
  assertManagedOrAbsent,
  assertSingleLine,
  MANAGED_MARKER,
  runOrThrow,
  writeDefinition,
} from "./runtime.js";
import type {
  InstallResult,
  ManagerDeps,
  ServiceManager,
  ServiceSpec,
  ServiceState,
} from "./types.js";

/** "%" starts a specifier in every systemd setting. */
function escapeSpecifiers(value: string): string {
  return assertSingleLine(value).replace(/%/g, "%%");
}

function quote(value: string): string {
  return `"${escapeSpecifiers(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** ExecStart also expands $VAR, which Environment= does not. */
function quoteExecArg(value: string): string {
  return quote(value).replace(/\$/g, "$$$$");
}

export function renderSystemdUnit(spec: ServiceSpec): string {
  const command = [spec.nodePath, spec.cliPath, ...spec.cliArgs].map(quoteExecArg).join(" ");
  const environment = Object.entries(spec.environment).map(
    ([key, value]) => `Environment=${quote(`${key}=${value}`)}`
  );
  return [
    `# ${MANAGED_MARKER}`,
    "[Unit]",
    `Description=${escapeSpecifiers(spec.description)}`,
    "",
    "[Service]",
    `ExecStart=${command}`,
    `WorkingDirectory=${escapeSpecifiers(spec.workingDirectory)}`,
    ...environment,
    "Restart=always",
    "RestartSec=5",
    "UMask=0077",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export class SystemdManager implements ServiceManager {
  readonly definitionPath: string;
  readonly logHint: string;
  private readonly unit: string;

  constructor(name: string, private readonly deps: ManagerDeps) {
    this.unit = `${name}.service`;
    const configHome = process.env.XDG_CONFIG_HOME || path.join(deps.userHome, ".config");
    this.definitionPath = path.join(configHome, "systemd", "user", this.unit);
    this.logHint = `journalctl --user -u ${this.unit} -f`;
  }

  async install(spec: ServiceSpec): Promise<InstallResult> {
    assertManagedOrAbsent(this.definitionPath);
    this.systemctl("show-environment"); // Fail before writing if there is no user manager.
    writeDefinition(this.definitionPath, renderSystemdUnit(spec));
    this.systemctl("daemon-reload");
    this.systemctl("enable", this.unit);
    this.systemctl("restart", this.unit);
    await this.deps.sleep(2_000); // Long enough to see an immediate crash.
    return {
      definitionPath: this.definitionPath,
      state: this.state(),
      warnings: this.lingerWarnings(),
    };
  }

  async uninstall(): Promise<boolean> {
    if (!fs.existsSync(this.definitionPath)) return false;
    assertManagedOrAbsent(this.definitionPath);
    this.systemctl("disable", "--now", this.unit);
    fs.rmSync(this.definitionPath);
    this.systemctl("daemon-reload");
    this.deps.run("systemctl", ["--user", "reset-failed", this.unit]);
    return true;
  }

  state(): ServiceState {
    const installed = fs.existsSync(this.definitionPath);
    const result = this.deps.run("systemctl", [
      "--user", "show", this.unit, "--property=ActiveState", "--property=MainPID",
    ]);
    const pid = Number(/^MainPID=(\d+)$/m.exec(result.stdout)?.[1] ?? 0);
    const running = /^ActiveState=active$/m.test(result.stdout) && pid > 0;
    return running ? { installed, running, pid } : { installed, running };
  }

  private systemctl(...args: string[]): void {
    runOrThrow(this.deps.run, "systemctl", ["--user", ...args]);
  }

  /** Without lingering, user services stop at logout and do not start at boot. */
  private lingerWarnings(): string[] {
    const result = this.deps.run("loginctl", [
      "show-user", String(this.deps.uid), "--property=Linger",
    ]);
    if (result.stdout.trim() === "Linger=yes") return [];
    return [
      "The service stops when you log out and will not start at boot. To fix that, run: loginctl enable-linger",
    ];
  }
}
