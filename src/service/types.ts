export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a command without a shell. Injected so tests never touch the real supervisor. */
export type CommandRunner = (command: string, args: string[]) => CommandResult;

/** Each role is its own background service. */
export type ServiceRole = "autopilot" | "worker";

/** Everything a supervisor needs to start a service. All paths are absolute. */
export interface ServiceSpec {
  /** systemd unit name (without ".service") or launchd label. */
  name: string;
  description: string;
  nodePath: string;
  cliPath: string;
  cliArgs: string[];
  workingDirectory: string;
  environment: Record<string, string>;
  /** Used on macOS only. systemd logs to the journal, which rotates by itself. */
  logPath: string;
}

export interface ServiceState {
  installed: boolean;
  running: boolean;
  pid?: number;
}

export interface InstallResult {
  definitionPath: string;
  state: ServiceState;
  warnings: string[];
}

export interface ServiceManager {
  readonly definitionPath: string;
  readonly logHint: string;
  install(spec: ServiceSpec): Promise<InstallResult>;
  /** Resolves to false when there was nothing to remove. */
  uninstall(): Promise<boolean>;
  state(): ServiceState;
}

export interface ManagerDeps {
  run: CommandRunner;
  sleep: (ms: number) => Promise<void>;
  userHome: string;
  uid: number;
}
