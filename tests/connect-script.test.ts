import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const SCRIPT = path.resolve("scripts/connect.sh");

/** Stands in for npm. "run build" copies version.txt into the app, or fails when told to. */
const FAKE_NPM = `#!/bin/sh
echo "$*" >> "$NPM_LOG"
case "$*" in
  install*) mkdir -p node_modules ;;
  "run build")
    [ -n "$FAIL_BUILD" ] && { echo "build failed" >&2; exit 1; }
    mkdir -p dist
    echo "console.log('running ' + '$(cat version.txt)')" > dist/cli.js ;;
esac
`;

describe("connect.sh updates", () => {
  let root: string;
  let origin: string;

  const git = (...args: string[]) =>
    execFileSync("git", ["-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);

  const release = (version: string) => {
    fs.writeFileSync(path.join(origin, "version.txt"), version);
    git("add", "-A");
    git("commit", "-qm", version);
  };

  const connect = (env: NodeJS.ProcessEnv = {}) => {
    const log = path.join(root, "npm.log");
    fs.writeFileSync(log, "");
    const result = spawnSync("bash", [SCRIPT, "agentmesh://pair/test"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
        NPM_LOG: log,
        AGENTMESH_INSTALL_DIR: path.join(root, "app"),
        AGENTMESH_REPO_URL: `file://${origin}`,
        ...env,
      },
    });
    return { ...result, built: fs.readFileSync(log, "utf8").includes("run build") };
  };

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-connect-"));
    origin = path.join(root, "origin");
    fs.mkdirSync(origin);
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(path.join(root, "bin", "npm"), FAKE_NPM, { mode: 0o755 });
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(origin, ".gitignore"), "dist/\nnode_modules/\n");
    release("v1");
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("builds only when needed, and builds again after a failed build", () => {
    assert.match(connect().stdout, /running v1/);
    assert.equal(connect().built, false);

    release("v2");
    const failed = connect({ FAIL_BUILD: "1" });
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.stdout, /running/);

    assert.match(connect().stdout, /running v2/);
  });

  it("says so when the update fails, and continues with the installed version", () => {
    fs.renameSync(origin, `${origin}-gone`);
    const result = connect();
    assert.match(result.stderr, /Warning: could not update AgentMesh/);
    assert.match(result.stdout, /running v2/);
  });
});
