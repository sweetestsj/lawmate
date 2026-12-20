import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const AUTO_DEPLOY_SCRIPT = join(REPO_ROOT, 'scripts', 'mac-auto-deploy.sh');
const INSTALL_SCRIPT = join(REPO_ROOT, 'scripts', 'install-mac-autodeploy.sh');
const ISO_TS_RE = /\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\]/;

const tempDirs: string[] = [];

function makeTempDir(prefix = 'lawmate-autodeploy-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutable(filePath: string, content: string): void {
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o755 });
  chmodSync(filePath, 0o755);
}

function readLogLines(logFile: string): string[] {
  if (!existsSync(logFile)) return [];
  const raw = readFileSync(logFile, 'utf8').trim();
  return raw ? raw.split('\n') : [];
}

function getSystemBinary(name: string): string {
  const result = spawnSync('which', [name], { encoding: 'utf8' });
  const binPath = result.stdout.trim();
  if (result.status !== 0 || !binPath) {
    throw new Error(`Required test utility not found: ${name}`);
  }
  return binPath;
}

function getDeadPid(): number {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const child = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
    const pid = child.pid;
    if (typeof pid === 'number' && pid > 0) {
      try {
        process.kill(pid, 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
          return pid;
        }
      }
    }
  }
  throw new Error('Could not obtain a confirmed dead PID for stale-lock test');
}

function createFakeRepo(root: string, name = 'lawmate'): string {
  const repoDir = join(root, name);
  mkdirSync(join(repoDir, '.git'), { recursive: true });
  return repoDir;
}

function createShims(
  binDir: string,
  callLog: string,
  options: {
    dockerInfoExit?: number;
    fetchExit?: number;
    pullExit?: number;
    composeExit?: number;
    localSha?: string;
    remoteSha?: string;
    postPullSha?: string;
  } = {},
): void {
  mkdirSync(binDir, { recursive: true });
  const localSha = options.localSha ?? '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const remoteSha = options.remoteSha ?? '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const postPullSha = options.postPullSha ?? remoteSha;
  const stateFile = join(binDir, 'git-head-state');
  writeFileSync(stateFile, localSha, 'utf8');

  writeExecutable(
    join(binDir, 'git'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'git %s\\n' "$*" >> "${callLog}"
if [ "$1" = "fetch" ]; then
  exit ${options.fetchExit ?? 0}
fi
if [ "$1" = "rev-parse" ] && [ "\${2:-}" = "HEAD" ]; then
  cat "${stateFile}"
  printf '\\n'
  exit 0
fi
if [ "$1" = "rev-parse" ] && [[ "\${2:-}" == origin/* ]]; then
  printf '%s\\n' "${remoteSha}"
  exit 0
fi
if [ "$1" = "pull" ]; then
  if [ ${options.pullExit ?? 0} -ne 0 ]; then
    exit ${options.pullExit ?? 0}
  fi
  printf '%s' "${postPullSha}" > "${stateFile}"
  exit 0
fi
exit 99
`,
  );

  writeExecutable(
    join(binDir, 'docker'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'docker %s\\n' "$*" >> "${callLog}"
if [ "\${1:-}" = "info" ]; then
  exit ${options.dockerInfoExit ?? 0}
fi
if [ "\${1:-}" = "compose" ]; then
  exit ${options.composeExit ?? 0}
fi
exit 99
`,
  );
}

function createPlistXmlParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    trimValues: false,
  });
}

function extractPlistDict(xml: string): Record<string, unknown> {
  expect(XMLValidator.validate(xml)).toBe(true);
  const parsed = createPlistXmlParser().parse(xml) as {
    plist?: { dict?: { key?: string | string[]; string?: string | string[]; integer?: string | string[]; array?: { string?: string[] }; dict?: { key?: string[]; string?: string[] }; 'true'?: unknown } };
  };
  const dict = parsed.plist?.dict;
  expect(dict).toBeDefined();
  return (dict ?? {}) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('macOS auto-deploy scripts syntax & permissions', () => {
  it.each([
    ['mac-auto-deploy.sh', AUTO_DEPLOY_SCRIPT],
    ['install-mac-autodeploy.sh', INSTALL_SCRIPT],
  ])('%s passes bash -n and is executable', (_name, scriptPath) => {
    const syntax = spawnSync('bash', ['-n', scriptPath], { encoding: 'utf8' });
    expect(syntax.status, syntax.stderr).toBe(0);

    const mode = statSync(scriptPath).mode;
    expect(mode & 0o111).toBe(0o111);
  });
});

describe('scripts/mac-auto-deploy.sh', () => {
  it('exits 0 gracefully when LAWMATE_DIR does not exist without calling docker or creating lockdir', () => {
    const root = makeTempDir();
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog);

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: join(root, 'missing-repo'),
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('does not exist');
    expect(readLogLines(callLog)).toEqual([]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 gracefully when LAWMATE_DIR is not a git repository', () => {
    const root = makeTempDir();
    const repoDir = join(root, 'not-a-repo');
    mkdirSync(repoDir, { recursive: true });
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog);

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('not a git repository');
    expect(readLogLines(callLog)).toEqual([]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 gracefully when docker binary is missing', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const isolatedBin = join(root, 'isolated-bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    mkdirSync(isolatedBin, { recursive: true });
    symlinkSync(getSystemBinary('date'), join(isolatedBin, 'date'));
    writeExecutable(
      join(isolatedBin, 'git'),
      `#!/usr/bin/env bash
printf 'git %s\\n' "$*" >> "${callLog}"
exit 0
`,
    );

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        LAWMATE_PATH: isolatedBin,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('docker binary not found');
    expect(readLogLines(callLog)).toEqual([]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 gracefully when git binary is missing', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const isolatedBin = join(root, 'isolated-bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    mkdirSync(isolatedBin, { recursive: true });
    symlinkSync(getSystemBinary('date'), join(isolatedBin, 'date'));
    writeExecutable(
      join(isolatedBin, 'docker'),
      `#!/usr/bin/env bash
printf 'docker %s\\n' "$*" >> "${callLog}"
exit 0
`,
    );

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        LAWMATE_PATH: isolatedBin,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('git binary not found');
    expect(readLogLines(callLog)).toEqual([]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 gracefully without crashing inside log() even when LAWMATE_PATH is empty', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const lockDir = join(root, 'deploy.lock');

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        LAWMATE_PATH: '',
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('[unknown-time]');
    expect(result.stdout).toContain('git binary not found');
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 gracefully when docker info fails without calling git fetch or pull', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog, { dockerInfoExit: 1 });

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('Docker daemon not ready');
    expect(readLogLines(callLog)).toEqual(['docker info']);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 quietly without pulling or deploying when HEAD equals origin/main', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    const sameSha = 'abcdef1234567890abcdef1234567890abcdef12';
    createShims(binDir, callLog, { localSha: sameSha, remoteSha: sameSha });

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
    expect(readLogLines(callLog)).toEqual([
      'docker info',
      'git fetch origin main --quiet',
      'git rev-parse HEAD',
      'git rev-parse origin/main',
    ]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('exits 0 with warning when git fetch fails transiently', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog, { fetchExit: 128 });

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('git fetch origin main failed');
    expect(readLogLines(callLog)).toEqual(['docker info', 'git fetch origin main --quiet']);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('pulls and rebuilds/recreates docker compose when origin/main advances', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog, {
      localSha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      remoteSha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      postPullSha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    });

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain('1111111 -> 2222222');
    expect(result.stdout).toContain('Deploy complete');
    expect(readLogLines(callLog)).toEqual([
      'docker info',
      'git fetch origin main --quiet',
      'git rev-parse HEAD',
      'git rev-parse origin/main',
      'git pull --ff-only origin main',
      'docker compose up -d --build --force-recreate',
      'git rev-parse HEAD',
    ]);
    expect(existsSync(lockDir)).toBe(false);
  });

  it('skips cleanly and preserves lockdir when an active live PID owns the lock', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'pid'), `${process.pid}\n`, 'utf8');
    createShims(binDir, callLog);

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(ISO_TS_RE);
    expect(result.stdout).toContain(`pid=${process.pid}`);
    expect(readLogLines(callLog)).toEqual([]);
    expect(existsSync(lockDir)).toBe(true);
    expect(readFileSync(join(lockDir, 'pid'), 'utf8').trim()).toBe(`${process.pid}`);
  });

  it('removes a stale lockdir with a dead PID and completes the deploy', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    const deadPid = getDeadPid();
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'pid'), `${deadPid}\n`, 'utf8');
    createShims(binDir, callLog);

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Removing stale lock directory (pid=${deadPid}`);
    expect(readLogLines(callLog)).toContain('git pull --ff-only origin main');
    expect(readLogLines(callLog)).toContain('docker compose up -d --build --force-recreate');
    expect(existsSync(lockDir)).toBe(false);
  });

  it('removes a corrupt lockdir without a pid file and completes the deploy', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    mkdirSync(lockDir, { recursive: true });
    createShims(binDir, callLog);

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Removing stale lock directory (pid=unknown');
    expect(readLogLines(callLog)).toContain('docker compose up -d --build --force-recreate');
    expect(existsSync(lockDir)).toBe(false);
  });

  it('releases lockdir via EXIT trap when git pull fails', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const lockDir = join(root, 'deploy.lock');
    createShims(binDir, callLog, { pullExit: 1 });

    const result = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(1);
    expect(readLogLines(callLog)).toContain('git pull --ff-only origin main');
    expect(readLogLines(callLog)).not.toContain('docker compose up -d --build --force-recreate');
    expect(existsSync(lockDir)).toBe(false);
  });

  it('fails closed for unsafe lock paths and invalid branch names', () => {
    const root = makeTempDir();
    const repoDir = createFakeRepo(root);
    const binDir = join(root, 'bin');
    const callLog = join(root, 'calls.log');
    const regularFile = join(root, 'not-a-dir-lock');
    writeFileSync(regularFile, 'keep me', 'utf8');
    createShims(binDir, callLog);

    const rootLockResult = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: '/',
      },
    });
    expect(rootLockResult.status).toBe(2);

    const fileLockResult = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_LOCK_DIR: regularFile,
      },
    });
    expect(fileLockResult.status).toBe(2);
    expect(readFileSync(regularFile, 'utf8')).toBe('keep me');

    const badBranchResult = spawnSync('bash', [AUTO_DEPLOY_SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        LAWMATE_DIR: repoDir,
        LAWMATE_BRANCH: '--upload-pack=bad',
        LAWMATE_LOCK_DIR: join(root, 'deploy.lock'),
      },
    });
    expect(badBranchResult.status).toBe(1);
    expect(readLogLines(callLog)).toEqual([]);
  });
});

describe('scripts/install-mac-autodeploy.sh', () => {
  function setupInstallerEnv(repoSubdir = 'projects/lawmate', logsSubdir = 'Library/Logs') {
    const home = makeTempDir('lawmate-install-test-');
    const repoDir = join(home, repoSubdir);
    const launchAgentsDir = join(home, 'Library/LaunchAgents');
    const logsDir = join(home, logsSubdir);
    const binDir = join(home, 'bin');
    const callLog = join(home, 'launchctl.log');

    mkdirSync(join(repoDir, 'scripts'), { recursive: true });
    // Intentionally write without +x to verify installer enforces executable bit.
    writeFileSync(join(repoDir, 'scripts', 'mac-auto-deploy.sh'), '#!/usr/bin/env bash\nexit 0\n', {
      encoding: 'utf8',
      mode: 0o644,
    });
    mkdirSync(binDir, { recursive: true });
    writeExecutable(
      join(binDir, 'launchctl'),
      `#!/usr/bin/env bash
printf 'launchctl %s\\n' "$*" >> "${callLog}"
exit 0
`,
    );

    const env = {
      ...process.env,
      HOME: home,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      LAWMATE_DIR: repoDir,
      LAWMATE_LAUNCH_AGENTS_DIR: launchAgentsDir,
      LAWMATE_LOGS_DIR: logsDir,
    };

    const plistPath = join(launchAgentsDir, 'com.lawmate.autodeploy.plist');
    const logPath = join(logsDir, 'lawmate-autodeploy.log');
    const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
    const guiDomain = `gui/${uid}`;

    return { home, repoDir, launchAgentsDir, logsDir, callLog, env, plistPath, logPath, guiDomain };
  }

  it('installs a valid LaunchAgent plist, enforces +x, and calls launchctl bootout then bootstrap', () => {
    const ctx = setupInstallerEnv();

    const result = spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });

    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(ctx.plistPath)).toBe(true);
    expect(existsSync(ctx.logsDir)).toBe(true);
    expect(readdirSync(ctx.launchAgentsDir)).toEqual(['com.lawmate.autodeploy.plist']);

    const deployMode = statSync(join(ctx.repoDir, 'scripts', 'mac-auto-deploy.sh')).mode;
    expect(deployMode & 0o111).toBe(0o111);

    const xml = readFileSync(ctx.plistPath, 'utf8');
    const dict = extractPlistDict(xml);
    const keys = dict.key as string[];
    const strings = dict.string as string[];
    expect(keys).toEqual([
      'Label',
      'ProgramArguments',
      'WorkingDirectory',
      'EnvironmentVariables',
      'RunAtLoad',
      'StartInterval',
      'StandardOutPath',
      'StandardErrorPath',
    ]);
    expect(strings).toEqual([
      'com.lawmate.autodeploy',
      ctx.repoDir,
      ctx.logPath,
      ctx.logPath,
    ]);
    expect((dict.array as { string: string[] }).string).toEqual([
      '/bin/bash',
      join(ctx.repoDir, 'scripts', 'mac-auto-deploy.sh'),
    ]);
    const envVars = dict.dict as { key: string[]; string: string[] };
    expect(envVars.key).toEqual(['PATH', 'LAWMATE_DIR']);
    expect(envVars.string).toEqual([
      '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      ctx.repoDir,
    ]);
    expect(dict).toHaveProperty('true');
    expect(dict.integer).toBe('60');

    expect(readLogLines(ctx.callLog)).toEqual([
      `launchctl bootout ${ctx.guiDomain} ${ctx.plistPath}`,
      `launchctl bootstrap ${ctx.guiDomain} ${ctx.plistPath}`,
    ]);
    expect(result.stdout).toContain(ctx.plistPath);
    expect(result.stdout).toContain(ctx.logPath);
    expect(result.stdout).toContain('tail -f');
    expect(result.stdout).toContain('--uninstall');
  });

  it('XML-escapes special characters in paths cleanly and round-trips through XMLParser', () => {
    const ctx = setupInstallerEnv("A&B <Law> 'Proj' \"1\"", 'Logs & More');

    const result = spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });

    expect(result.status, result.stderr).toBe(0);
    const xml = readFileSync(ctx.plistPath, 'utf8');
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&lt;Law&gt;');
    expect(xml).toContain('&apos;Proj&apos;');
    expect(xml).toContain('&quot;1&quot;');

    const dict = extractPlistDict(xml);
    const strings = dict.string as string[];
    const envVars = dict.dict as { key: string[]; string: string[] };
    expect(strings[1]).toBe(ctx.repoDir);
    expect(strings[2]).toBe(ctx.logPath);
    expect(strings[3]).toBe(ctx.logPath);
    expect((dict.array as { string: string[] }).string[1]).toBe(
      join(ctx.repoDir, 'scripts', 'mac-auto-deploy.sh'),
    );
    expect(envVars.string[1]).toBe(ctx.repoDir);
  });

  it('is idempotent when run multiple times', () => {
    const ctx = setupInstallerEnv();

    const first = spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });
    expect(first.status, first.stderr).toBe(0);
    const firstXml = readFileSync(ctx.plistPath, 'utf8');

    const second = spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });
    expect(second.status, second.stderr).toBe(0);
    expect(readFileSync(ctx.plistPath, 'utf8')).toBe(firstXml);
    expect(readdirSync(ctx.launchAgentsDir)).toEqual(['com.lawmate.autodeploy.plist']);

    expect(readLogLines(ctx.callLog)).toEqual([
      `launchctl bootout ${ctx.guiDomain} ${ctx.plistPath}`,
      `launchctl bootstrap ${ctx.guiDomain} ${ctx.plistPath}`,
      `launchctl bootout ${ctx.guiDomain} ${ctx.plistPath}`,
      `launchctl bootstrap ${ctx.guiDomain} ${ctx.plistPath}`,
    ]);
  });

  it('uninstalls cleanly with --uninstall and is safe to repeat', () => {
    const ctx = setupInstallerEnv();
    spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });
    writeFileSync(ctx.callLog, '', 'utf8');

    const uninstall = spawnSync('bash', [INSTALL_SCRIPT, '--uninstall'], {
      encoding: 'utf8',
      env: ctx.env,
    });
    expect(uninstall.status, uninstall.stderr).toBe(0);
    expect(existsSync(ctx.plistPath)).toBe(false);
    expect(uninstall.stdout).toContain('Uninstalled com.lawmate.autodeploy');
    expect(readLogLines(ctx.callLog)).toEqual([
      `launchctl bootout ${ctx.guiDomain} ${ctx.plistPath}`,
    ]);

    const repeat = spawnSync('bash', [INSTALL_SCRIPT, '--uninstall'], {
      encoding: 'utf8',
      env: ctx.env,
    });
    expect(repeat.status).toBe(0);
  });

  it('prints usage for -h/--help and rejects unknown flags without touching launchctl or plist', () => {
    const ctx = setupInstallerEnv();

    for (const flag of ['-h', '--help']) {
      const help = spawnSync('bash', [INSTALL_SCRIPT, flag], { encoding: 'utf8', env: ctx.env });
      expect(help.status).toBe(0);
      expect(help.stdout).toContain('Usage:');
      expect(help.stdout).toContain('--uninstall');
    }

    const bad = spawnSync('bash', [INSTALL_SCRIPT, '--unknown-flag'], {
      encoding: 'utf8',
      env: ctx.env,
    });
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain('Unknown option: --unknown-flag');
    expect(bad.stderr).toContain('Usage:');

    const mixed = spawnSync('bash', [INSTALL_SCRIPT, '--uninstall', '--bogus'], {
      encoding: 'utf8',
      env: ctx.env,
    });
    expect(mixed.status).not.toBe(0);
    expect(existsSync(ctx.plistPath)).toBe(false);
    expect(readLogLines(ctx.callLog)).toEqual([]);
  });

  it('fails closed when mac-auto-deploy.sh is missing without writing a plist', () => {
    const ctx = setupInstallerEnv();
    rmSync(join(ctx.repoDir, 'scripts', 'mac-auto-deploy.sh'));

    const result = spawnSync('bash', [INSTALL_SCRIPT], { encoding: 'utf8', env: ctx.env });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Deploy script not found');
    expect(existsSync(ctx.plistPath)).toBe(false);
    expect(readLogLines(ctx.callLog)).toEqual([]);
  });
});
