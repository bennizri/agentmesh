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

const BOOTSTRAP_ATTEMPTS = 10;

function xmlString(value: string): string {
  const escaped = assertSingleLine(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<string>${escaped}</string>`;
}

function plistEntry(key: string, value: string): string {
  return `  <key>${key}</key>\n  ${value}`;
}

export function renderLaunchdPlist(spec: ServiceSpec): string {
  const command = [spec.nodePath, spec.cliPath, ...spec.cliArgs].map(xmlString).join("\n    ");
  const environment = Object.entries(spec.environment)
    .map(([key, value]) => `<key>${key}</key>\n    ${xmlString(value)}`)
    .join("\n    ");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    `<!-- ${MANAGED_MARKER} -->`,
    '<plist version="1.0">',
    "<dict>",
    plistEntry("Label", xmlString(spec.name)),
    plistEntry("ProgramArguments", `<array>\n    ${command}\n  </array>`),
    plistEntry("EnvironmentVariables", `<dict>\n    ${environment}\n  </dict>`),
    plistEntry("WorkingDirectory", xmlString(spec.workingDirectory)),
    plistEntry("RunAtLoad", "<true/>"),
    plistEntry("KeepAlive", "<true/>"),
    plistEntry("ThrottleInterval", "<integer>5</integer>"), // Same delay as RestartSec=5 on Linux.
    plistEntry("Umask", `<integer>${0o077}</integer>`),
    plistEntry("StandardOutPath", xmlString(spec.logPath)),
    plistEntry("StandardErrorPath", xmlString(spec.logPath)),
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export class LaunchdManager implements ServiceManager {
  readonly definitionPath: string;
  readonly logHint: string;
  private readonly domain: string;
  private readonly target: string;

  constructor(label: string, logPath: string, private readonly deps: ManagerDeps) {
    this.domain = `gui/${deps.uid}`;
    this.target = `${this.domain}/${label}`;
    this.definitionPath = path.join(deps.userHome, "Library", "LaunchAgents", `${label}.plist`);
    this.logHint = `tail -f "${logPath}"`;
  }

  async install(spec: ServiceSpec): Promise<InstallResult> {
    assertManagedOrAbsent(this.definitionPath);
    // The log holds message text, so create it private before launchd opens it.
    fs.closeSync(fs.openSync(spec.logPath, "a", 0o600));
    writeDefinition(this.definitionPath, renderLaunchdPlist(spec));
    this.deps.run("launchctl", ["bootout", this.target]); // Fails when not loaded; that is fine.
    runOrThrow(this.deps.run, "launchctl", ["enable", this.target]);
    await this.bootstrap();
    await this.deps.sleep(2_000); // Long enough to see an immediate crash.
    return {
      definitionPath: this.definitionPath,
      state: this.state(),
      warnings: ["The service runs only while you are logged in, and pauses while the Mac sleeps."],
    };
  }

  async uninstall(): Promise<boolean> {
    if (!fs.existsSync(this.definitionPath)) return false;
    assertManagedOrAbsent(this.definitionPath);
    const result = this.deps.run("launchctl", ["bootout", this.target]);
    if (result.code !== 0 && this.isLoaded()) {
      throw new Error(`launchctl could not stop ${this.target}: ${result.stderr.trim()}`);
    }
    fs.rmSync(this.definitionPath);
    return true;
  }

  state(): ServiceState {
    const installed = fs.existsSync(this.definitionPath);
    const result = this.deps.run("launchctl", ["print", this.target]);
    const pid = Number(/^\s*pid = (\d+)$/m.exec(result.stdout)?.[1] ?? 0);
    return result.code === 0 && pid > 0
      ? { installed, running: true, pid }
      : { installed, running: false };
  }

  private isLoaded(): boolean {
    return this.deps.run("launchctl", ["print", this.target]).code === 0;
  }

  /** bootout returns before the old job is gone, and bootstrap fails until it is. */
  private async bootstrap(): Promise<void> {
    const args = ["bootstrap", this.domain, this.definitionPath];
    for (let attempt = 1; attempt < BOOTSTRAP_ATTEMPTS; attempt += 1) {
      if (this.deps.run("launchctl", args).code === 0) return;
      await this.deps.sleep(500);
    }
    runOrThrow(this.deps.run, "launchctl", args);
  }
}
