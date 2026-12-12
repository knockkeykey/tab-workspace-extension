// Fully restart ONLY the independently launched Ego process used by the existing recovery suite.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const executable = process.argv[2] || '/Applications/ego lite.app/Contents/MacOS/ego lite';
const reportPath = resolve(process.env.TABSPACE_REPORT || 'outputs/native-followup/ego-restart.json');
await mkdir(dirname(reportPath), { recursive: true });
const report = { startedAt: new Date().toISOString(), executable,
  isolation: 'Separate temporary user-data-dir, named Ego service, no interaction with daily Ego process',
  launchReference: 'https://github.com/citrolabs/ego-lite/issues/150', cases: [] };
try {
  for (const recovery of [false, true]) {
    const name = recovery ? 'without-native-session' : 'with-native-session';
    const logfile = resolve(dirname(reportPath), `ego-${name}.txt`);
    const args = [fileURLToPath(new URL('./persistence.browser.mjs', import.meta.url)), executable, '--restart-only',
      ...(recovery ? ['--extension-recovery'] : [])];
    const env = { ...process.env, TABSPACE_HEADED: '1', TABSPACE_SHUTDOWN_TIMEOUT: '15000', TABSPACE_TERMINATE_GRACEFULLY: '1', TABSPACE_ALLOW_RECOVERY_FALLBACK: '1', TABSPACE_RESTORE_TIMEOUT: '100000', TABSPACE_BROWSER_ARGS: JSON.stringify([
      `--startup-ego-browser-service=tabspace-recovery-${process.pid}-${name}`,
    ]) };
    try {
      const { stdout, stderr } = await execute(process.execPath, args, { env, maxBuffer: 8_000_000 });
      await writeFile(logfile, stdout + stderr);
      const passes = stdout.split('\n').filter(line => line.startsWith('PASS '));
      assert.ok(passes.some(line => /relaunch|reconstructs/.test(line)), 'Full process restart must be verified');
      report.cases.push({ id: recovery ? 'M11b' : 'M11a', name, status: 'passed', assertions: passes, logfile,
        nativeSessionFallback: stdout.includes('RESTORE_FALLBACK:') });
      console.log(`PASS ${name}: ${passes.length} recovery checks`);
    } catch (error) {
      await writeFile(logfile, (error.stdout || '') + (error.stderr || '') + '\n' + error.stack);
      report.cases.push({ id: recovery ? 'M11b' : 'M11a', name, status: 'failed', logfile, error: error.message });
      throw error;
    }
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  process.exitCode = 1;
  console.error(error.message);
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Report: ${reportPath}`);
}
