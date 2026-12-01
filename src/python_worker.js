const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

/**
 * Resolves a working Python executable across Windows, macOS, Linux, and virtualenvs.
 */
function resolvePythonBin(backendDir) {
  const candidates = [];
  if (process.env.PYTHON_BIN) candidates.push(process.env.PYTHON_BIN);
  if (backendDir) {
    candidates.push(path.join(backendDir, '.venv', 'bin', 'python'));
    candidates.push(path.join(backendDir, '.venv', 'Scripts', 'python.exe'));
  }
  if (process.platform === 'win32') {
    candidates.push('python', 'python3');
  } else {
    candidates.push('python3', 'python');
  }

  for (const bin of candidates) {
    try {
      if (path.isAbsolute(bin) && !fs.existsSync(bin)) continue;
      execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 2000 });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Persistent Python JSON-RPC worker manager.
 * Keeps the Python simulation engine warm in memory and automatically recovers from crashes.
 */
function createPythonWorkerManager(backendDir) {
  let child = null;
  let startingPromise = null;
  let resolvedBin = null;
  let nextReqId = 1;
  let lineBuffer = '';
  let restarts = 0;
  let totalRequests = 0;
  let totalLatencyMs = 0;
  let lastError = null;
  let shuttingDown = false;
  const pending = new Map();

  function failAllPending(err) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      pending.delete(id);
    }
  }

  function handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.ready) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    totalLatencyMs += Date.now() - entry.startedAt;
    if (msg.ok) {
      entry.resolve(msg.result);
    } else {
      entry.reject(new Error(msg.error || 'Python simulation error'));
    }
  }

  function ensureStarted() {
    if (shuttingDown) {
      return Promise.reject(new Error('Python worker is shutting down'));
    }
    if (child && !child.killed && child.exitCode === null) {
      return Promise.resolve(child);
    }
    if (startingPromise) return startingPromise;

    startingPromise = new Promise((resolve, reject) => {
      const workerScript = path.join(backendDir, 'app', 'twin_worker.py');
      if (!fs.existsSync(workerScript)) {
        startingPromise = null;
        return reject(new Error('Python simulation worker script not found.'));
      }

      if (!resolvedBin) resolvedBin = resolvePythonBin(backendDir);
      if (!resolvedBin) {
        startingPromise = null;
        return reject(new Error('Python interpreter not found on this system.'));
      }

      const proc = spawn(resolvedBin, ['-u', '-m', 'app.twin_worker'], {
        cwd: backendDir,
        env: { ...process.env, PYTHONPATH: backendDir, PYTHONUNBUFFERED: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let readySettled = false;
      let startupBuffer = '';
      let stderrTail = '';

      const startupTimer = setTimeout(() => {
        if (!readySettled) {
          readySettled = true;
          startingPromise = null;
          try { proc.kill(); } catch {}
          reject(new Error('Python worker startup timed out'));
        }
      }, 15000);

      proc.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        if (!readySettled) {
          startupBuffer += text;
          const nlIdx = startupBuffer.indexOf('\n');
          if (nlIdx !== -1) {
            const firstLine = startupBuffer.slice(0, nlIdx).trim();
            const remainder = startupBuffer.slice(nlIdx + 1);
            try {
              const hello = JSON.parse(firstLine);
              if (hello.ready) {
                readySettled = true;
                clearTimeout(startupTimer);
                child = proc;
                startingPromise = null;
                lineBuffer = remainder;
                resolve(proc);
                return;
              }
            } catch {
              // Ignore non-JSON preamble
            }
          }
          return;
        }

        lineBuffer += text;
        let idx;
        while ((idx = lineBuffer.indexOf('\n')) !== -1) {
          const line = lineBuffer.slice(0, idx);
          lineBuffer = lineBuffer.slice(idx + 1);
          handleLine(line);
        }
      });

      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1000);
      });

      proc.on('error', (err) => {
        lastError = err.message;
        if (!readySettled) {
          readySettled = true;
          clearTimeout(startupTimer);
          startingPromise = null;
          reject(err);
        }
      });

      proc.on('exit', (code, signal) => {
        if (child === proc) {
          child = null;
          if (!shuttingDown) restarts += 1;
        }
        const reason = new Error(
          stderrTail.trim() || `Python worker exited (${code ?? signal ?? 'unknown'})`
        );
        lastError = reason.message;
        if (!readySettled) {
          readySettled = true;
          clearTimeout(startupTimer);
          startingPromise = null;
          reject(reason);
        }
        failAllPending(reason);
      });
    });

    return startingPromise;
  }

  async function exec(mode, payload = {}, timeoutMs = 10000) {
    const proc = await ensureStarted();
    const id = nextReqId++;
    totalRequests += 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Python worker timed out on ${mode}`));
      }, timeoutMs);

      pending.set(id, { resolve, reject, timer, startedAt: Date.now() });
      try {
        proc.stdin.write(`${JSON.stringify({ id, mode, ...payload })}\n`);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  function shutdown() {
    failAllPending(new Error('Python worker stopped'));
    if (child && child.exitCode === null) {
      const proc = child;
      child = null;
      try {
        proc.stdin.end();
        proc.kill();
      } catch {}
    }
  }

  function getStats() {
    return {
      ready: Boolean(child && child.exitCode === null),
      pid: child && child.exitCode === null ? child.pid : null,
      pythonBin: resolvedBin,
      totalRequests,
      avgLatencyMs: totalRequests > 0 ? Math.round(totalLatencyMs / totalRequests) : 0,
      restarts,
      lastError,
    };
  }

  return { exec, ensureStarted, shutdown, getStats };
}

/**
 * Optional managed FastAPI Digital Twin sidecar supervisor.
 * Keeps `uvicorn app.main:app` alive when enabled and shuts it down cleanly with the Node server.
 */
function createFastApiSidecar(backendDir, options = {}) {
  const port = Number(options.port || process.env.TWIN_API_PORT || 8000);
  const host = options.host || '127.0.0.1';
  let child = null;
  let stopped = false;
  let restartTimer = null;
  let restarts = 0;

  async function isAlreadyRunning() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 800);
    try {
      const res = await fetch(`http://${host}:${port}/api/ponds`, { signal: ctrl.signal });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async function start() {
    if (stopped) return false;
    if (await isAlreadyRunning()) {
      return true;
    }
    const pythonBin = resolvePythonBin(backendDir);
    if (!pythonBin || !fs.existsSync(path.join(backendDir, 'app', 'main.py'))) {
      return false;
    }

    child = spawn(
      pythonBin,
      ['-m', 'uvicorn', 'app.main:app', '--host', host, '--port', String(port)],
      {
        cwd: backendDir,
        env: { ...process.env, PYTHONPATH: backendDir, PYTHONUNBUFFERED: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    child.stdout.on('data', (d) => {
      if (process.env.DEBUG_TWIN === '1') process.stdout.write(`[twin-api] ${d}`);
    });
    child.stderr.on('data', (d) => {
      if (process.env.DEBUG_TWIN === '1') process.stderr.write(`[twin-api] ${d}`);
    });

    child.on('exit', () => {
      child = null;
      if (!stopped && restarts < 5) {
        restarts += 1;
        restartTimer = setTimeout(() => start().catch(() => {}), 3000 * restarts);
      }
    });

    return true;
  }

  function stop() {
    stopped = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child && child.exitCode === null) {
      try { child.kill(); } catch {}
      child = null;
    }
  }

  return { start, stop, getStatus: () => ({ running: Boolean(child && child.exitCode === null), port, restarts }) };
}

module.exports = {
  resolvePythonBin,
  createPythonWorkerManager,
  createFastApiSidecar,
};
