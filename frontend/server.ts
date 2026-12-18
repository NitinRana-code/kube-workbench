import 'dotenv/config';
import { spawn, type ChildProcess } from 'child_process';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';

const PORT = 3000;
const PYTHON_HOST = '127.0.0.1';
const PYTHON_PORT = Number(process.env.PYTHON_BACKEND_PORT || 8001);

function resolvePythonBin(): string {
  const venvPython = path.resolve(process.cwd(), '.venv', 'bin', 'python');
  if (fs.existsSync(venvPython)) {
    return venvPython;
  }
  return process.env.PYTHON_BIN || 'python3';
}

function startPythonBackend(): ChildProcess {
  const pythonBin = resolvePythonBin();
  const backendDir = path.resolve(process.cwd(), 'k8s-mcp-backend');
  const child = spawn(
    pythonBin,
    ['-m', 'uvicorn', 'k8s_mcp_backend.api:app', '--host', PYTHON_HOST, '--port', String(PYTHON_PORT)],
    {
      cwd: backendDir,
      env: {
        ...process.env,
        PYTHONPATH: backendDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  child.stdout?.on('data', (chunk: Buffer) => {
    process.stdout.write(`[k8s-mcp-backend] ${chunk.toString()}`);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(`[k8s-mcp-backend] ${chunk.toString()}`);
  });

  child.on('exit', (code, signal) => {
    if (signal !== 'SIGTERM' && signal !== 'SIGINT') {
      console.error(`[k8s-mcp-backend] exited unexpectedly (code=${code}, signal=${signal})`);
    }
  });

  return child;
}

async function waitForPythonHealth(timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const req = http.get(
          {
            host: PYTHON_HOST,
            port: PYTHON_PORT,
            path: '/api/health',
            timeout: 1000,
          },
          (res) => {
            res.resume();
            resolve(res.statusCode === 200);
          }
        );
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
      });
      if (ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`k8s-mcp-backend did not respond on ${PYTHON_HOST}:${PYTHON_PORT} within ${timeoutMs}ms`);
}

async function startServer() {
  // const pythonProc = startPythonBackend();

  // const cleanup = () => {
  //   if (!pythonProc.killed) {
  //     pythonProc.kill('SIGTERM');
  //   }
  // };
  // process.on('SIGINT', () => {
  //   cleanup();
  //   process.exit(0);
  // });
  // process.on('SIGTERM', () => {
  //   cleanup();
  //   process.exit(0);
  // });
  // process.on('exit', cleanup);

  // await waitForPythonHealth();
  // console.log(`k8s-mcp-backend ready on http://${PYTHON_HOST}:${PYTHON_PORT}`);

  const app = express();

  // Reverse proxy all /api/* requests to the standalone k8s-mcp-backend project
  app.use('/api', (req, res) => {
    const targetPath = req.originalUrl;
    const proxyReq = http.request(
      {
        host: PYTHON_HOST,
        port: PYTHON_PORT,
        path: targetPath,
        method: req.method,
        headers: {
          ...req.headers,
          host: `${PYTHON_HOST}:${PYTHON_PORT}`,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res, { end: true });
      }
    );

    proxyReq.on('error', (err) => {
      console.error('[API Proxy Error]', err.message);
      if (!res.headersSent) {
        res.status(502).json({ error: `k8s-mcp-backend unreachable: ${err.message}` });
      }
    });

    req.pipe(proxyReq, { end: true });
  });

  // Vite middleware for dev or static dist for production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KubeContext web host listening on http://0.0.0.0:${PORT} -> k8s-mcp-backend :${PYTHON_PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KubeContext server:', err);
  process.exit(1);
});
