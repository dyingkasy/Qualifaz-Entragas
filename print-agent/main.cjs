/* eslint-disable no-console */
process.env.NODE_NO_WARNINGS = '1';
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const APP_DIR = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'DeliveryHubPrintAgent')
  : path.join(os.homedir(), '.deliveryhub-print-agent');
const CONFIG_PATH = path.join(APP_DIR, 'config.json');
const TASK_NAME = 'DeliveryHubPrintAgent';
const SERVICE_NAME = 'DeliveryHubPrintAgent';

const DEFAULTS = {
  apiUrl: 'http://localhost:4000',
  apiToken: '',
  agentPort: 43110,
  pollMs: 2000
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ps = (command) =>
  new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error(stderr || stdout || `powershell exit ${code}`));
    });
  });

const psQuoteSingle = (value) => `'${String(value ?? '').replace(/'/g, "''")}'`;

const psBytesArray = (bytes) => {
  const list = Array.isArray(bytes) ? bytes : [];
  return `@(${list.map((b) => Math.max(0, Math.min(255, Number(b) || 0))).join(',')})`;
};

const tryCutPaper = async (printerName) => {
  const psCut = `
$ErrorActionPreference = 'Stop'

function Resolve-DefaultPrinterName {
  try {
    $p = Get-CimInstance Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($p -and $p.Name) { return [string]$p.Name }
  } catch {}
  return ''
}

$printerName = ${printerName ? psQuoteSingle(printerName) : "''"}
if (-not $printerName -or -not $printerName.Trim()) {
  $printerName = Resolve-DefaultPrinterName
}
if (-not $printerName -or -not $printerName.Trim()) { exit 0 }

$bytes = ${psBytesArray([0x1d, 0x56, 0x00])}  # GS V 0 (full cut)

$signature = @"
using System;
using System.Runtime.InteropServices;

public static class RawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
  }

  [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);

  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void SendBytes(string printerName, byte[] bytes) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) { return; }
    try {
      var di = new DOCINFOA();
      di.pDocName = "DeliveryHub Cut";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) { return; }
      try {
        if (!StartPagePrinter(hPrinter)) { return; }
        try {
          int written = 0;
          IntPtr unmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
          Marshal.Copy(bytes, 0, unmanagedBytes, bytes.Length);
          try {
            WritePrinter(hPrinter, unmanagedBytes, bytes.Length, out written);
          } finally {
            Marshal.FreeCoTaskMem(unmanagedBytes);
          }
        } finally {
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
"@

try {
  Add-Type -TypeDefinition $signature -ErrorAction Stop | Out-Null
  [RawPrinter]::SendBytes($printerName, [byte[]]$bytes)
} catch {
  # Ignore cut failures (not all printers support ESC/POS or RAW mode).
}
`;
  await ps(psCut);
};

const loadConfig = async () => {
  try {
    const raw = await fs.readFile(CONFIG_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

const writeConfig = async (cfg) => {
  await fs.mkdir(APP_DIR, { recursive: true });
  await fs.writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
};

const getPrinters = async () => {
  // Prefer CIM/WMI for compatibility and to reliably read Default on more Windows installs.
  const cmd = `Get-CimInstance Win32_Printer | Select Name,Default,PrinterStatus | ConvertTo-Json -Depth 3`;
  const { stdout } = await ps(cmd);
  const parsed = stdout?.trim() ? JSON.parse(stdout) : [];
  const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const printers = list
    .filter((p) => p && p.Name)
    .map((p) => ({
      name: String(p.Name),
      isDefault: p.Default === true,
      status: p.PrinterStatus != null ? String(p.PrinterStatus) : undefined
    }))
    .sort((a, b) => {
      if (a.isDefault && !b.isDefault) return -1;
      if (!a.isDefault && b.isDefault) return 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  const defaultPrinterName = printers.find((p) => p.isDefault)?.name || null;
  return { printers, defaultPrinterName };
};

const startHidden = async (exePath, args) => {
  const argList = (args || []).map((a) => `"${String(a).replace(/\"/g, '""')}"`).join(' ');
  const cmd = `Start-Process -FilePath ${psQuoteSingle(exePath)} -ArgumentList ${psQuoteSingle(argList)} -WindowStyle Hidden`;
  await ps(cmd);
};

const tryInstallWindowsService = async (exePath) => {
  // Create a classic Windows Service (visible in services.msc). Requires admin privileges.
  // Note: service runs in Session 0; printing depends on printer being installed for all users.
  const binPath = `"${exePath}" --run`;
  const cmd = `
    $svc = ${psQuoteSingle(SERVICE_NAME)}
    try { sc.exe stop $svc | Out-Null } catch {}
    try { sc.exe delete $svc | Out-Null } catch {}
    sc.exe create $svc binPath= ${psQuoteSingle(binPath)} start= auto DisplayName= ${psQuoteSingle('DeliveryHub Print Agent')} | Out-Null
    sc.exe description $svc ${psQuoteSingle('DeliveryHub Print Agent (spooler bridge)')} | Out-Null
    sc.exe start $svc | Out-Null
  `.trim();
  await ps(cmd);
  console.log(`[setup] windows service created: ${SERVICE_NAME}`);
};

const tryInstallScheduledTask = async (exePath) => {
  // Run via PowerShell hidden to avoid showing a console window for a console-subsystem EXE.
  const launcher = `Start-Process -FilePath ${psQuoteSingle(exePath)} -ArgumentList ${psQuoteSingle('--run')} -WindowStyle Hidden`;
  const psCmd = `
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${psQuoteSingle(`-NoProfile -WindowStyle Hidden -Command ${launcher}`)};
    $trigger = New-ScheduledTaskTrigger -AtLogOn;
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Hidden;
    try { Unregister-ScheduledTask -TaskName ${psQuoteSingle(TASK_NAME)} -Confirm:$false | Out-Null } catch {}
    Register-ScheduledTask -TaskName ${psQuoteSingle(TASK_NAME)} -Action $action -Trigger $trigger -Settings $settings | Out-Null;
    Start-ScheduledTask -TaskName ${psQuoteSingle(TASK_NAME)};
  `.trim();
  await ps(psCmd);
  console.log(`[setup] scheduled task created: ${TASK_NAME}`);
};

const printToPrinter = async (text, printerName) => {
  const dir = path.join(os.tmpdir(), 'deliveryhub-print-agent');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `job_${Date.now()}_${Math.random().toString(16).slice(2)}.txt`);
  await fs.writeFile(file, text, { encoding: 'utf8' });
  try {
    if (printerName) {
      try {
        const { printers } = await getPrinters();
        const exists = printers.some((p) => p.name === printerName);
        if (!exists) {
          console.log(`[print-agent] printer not found "${printerName}", falling back to default printer`);
          printerName = null;
        }
      } catch (e) {
        console.log('[print-agent] could not validate printer name, attempting print anyway', e?.message || e);
      }
    }

    const psPrint = `
$ErrorActionPreference = 'Stop'
$filePath = ${psQuoteSingle(file)}
$printerName = ${printerName ? psQuoteSingle(printerName) : "''"}

try {
  Add-Type -AssemblyName System.Drawing | Out-Null
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  if ($printerName -and $printerName.Trim()) { $doc.PrinterSettings.PrinterName = $printerName }

  try {
    $sizes = @($doc.PrinterSettings.PaperSizes | Sort-Object Width)
    if ($sizes.Count -gt 0) {
      $w = [int]$sizes[0].Width
      $doc.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('Receipt', $w, 2000)
    }
  } catch {}

  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0,0,0,0)
  $fontName = 'Consolas'
  try { $font = New-Object System.Drawing.Font($fontName, 9) } catch { $font = New-Object System.Drawing.Font('Courier New', 9) }
  try { $fontBold = New-Object System.Drawing.Font($font.FontFamily, $font.Size, [System.Drawing.FontStyle]::Bold) } catch { $fontBold = $font }
  $lines = Get-Content -Path $filePath -Encoding UTF8
  $idx = 0

  $doc.add_PrintPage({
    param($sender, $e)
    $y = 0.0
    $lineHeight = $font.GetHeight($e.Graphics)
    $maxY = [double]$e.MarginBounds.Height
    while ($idx -lt $lines.Count -and ($y + $lineHeight) -le $maxY) {
      $line = [string]$lines[$idx]
      $trim = $line.Trim()

      $useBold = $false
      if ($trim) {
        if ($trim -match '^(PEDIDO\\b|TOTAL\\b|COZINHA\\b|ENTREGA\\b|RETIRADA\\b)$') { $useBold = $true }
        elseif ($trim -match '^(Cliente:|Fone:|Canal:|Data:|Pagamento:|Endereço:)') { $useBold = $true }
        elseif ($trim -match '^={6,}$') { $useBold = $true }
      }

      $drawFont = if ($useBold) { $fontBold } else { $font }
      $e.Graphics.DrawString($line, $drawFont, [System.Drawing.Brushes]::Black, 0, $y)
      $idx++
      $y += $lineHeight
    }
    $e.HasMorePages = $idx -lt $lines.Count
  })

  $doc.Print()
  exit 0
} catch {
  if ($printerName -and $printerName.Trim()) {
    Get-Content -Path $filePath -Encoding UTF8 | Out-Printer -Name $printerName
  } else {
    Get-Content -Path $filePath -Encoding UTF8 | Out-Printer
  }
}
`;
    await ps(psPrint);
    await tryCutPaper(printerName);
  } finally {
    await fs.unlink(file).catch(() => {});
  }
};

const startLocalServer = ({ port }) => {
  const sseClients = new Set();
  let lastPrintersJson = '';

  const broadcastSSE = (eventName, data) => {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        // ignore
      }
    }
  };

  const setCors = (req, res) => {
    const origin = req.headers.origin;
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  };

  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk.toString('utf8')));
      req.on('end', () => {
        if (!body) return resolve({});
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error('invalid json body'));
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    try {
      setCors(req, res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.url === '/health' && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.url === '/printers' && req.method === 'GET') {
        const data = await getPrinters();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(data));
        return;
      }

      if (req.url === '/printers/stream' && req.method === 'GET') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();

        sseClients.add(res);
        res.write(`event: ready\ndata: {}\n\n`);

        try {
          const data = await getPrinters();
          res.write(`event: printers\ndata: ${JSON.stringify(data)}\n\n`);
        } catch (e) {
          res.write(`event: error\ndata: ${JSON.stringify({ error: e?.message || String(e) })}\n\n`);
        }

        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.url === '/print' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const text = String(body?.text ?? '');
        const printerName = body?.printerName ? String(body.printerName) : null;
        if (!text) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'missing text' }));
          return;
        }
        await printToPrinter(text, printerName);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'not found' }));
    } catch (e) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: e?.message || String(e) }));
    }
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`[print-agent] local server listening http://127.0.0.1:${port}`);
  });

  setInterval(async () => {
    if (!sseClients.size) return;
    try {
      const data = await getPrinters();
      const json = JSON.stringify(data);
      if (json !== lastPrintersJson) {
        lastPrintersJson = json;
        broadcastSSE('printers', data);
      }
    } catch (e) {
      broadcastSSE('error', { error: e?.message || String(e) });
    }
  }, 2000).unref?.();
};

const apiFetch = async ({ apiToken }, url, options = {}) => {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${apiToken}`
    }
  });
  return res;
};

const ack = async ({ apiUrl, apiToken }, id, ok, error) => {
  await apiFetch(
    { apiToken },
    `${apiUrl}/print/jobs/${encodeURIComponent(id)}/ack`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok, error })
    }
  );
};

const runAgent = async () => {
  const cfg = await loadConfig();
  const apiUrl = process.env.DH_API_URL || cfg.apiUrl || DEFAULTS.apiUrl;
  const apiToken = process.env.DH_API_TOKEN || cfg.apiToken || DEFAULTS.apiToken;
  const pollMs = Number(process.env.DH_POLL_MS || cfg.pollMs || DEFAULTS.pollMs);
  const agentPort = Number(process.env.DH_AGENT_PORT || cfg.agentPort || DEFAULTS.agentPort);

  if (!apiToken) {
    console.error('Missing api token');
    process.exit(1);
  }

  console.log(`[print-agent] API_URL=${apiUrl} poll=${pollMs}ms`);
  try {
    const { defaultPrinterName, printers } = await getPrinters();
    console.log(`[print-agent] default printer: ${defaultPrinterName || '(none)'}`);
    if (!defaultPrinterName) {
      console.log(`[print-agent] printers found: ${printers.map((p) => p.name).join(' | ') || '(none)'}`);
    }
  } catch (e) {
    console.log('[print-agent] could not read default printer', e?.message || e);
  }

  startLocalServer({ port: agentPort });

  let emptyCount = 0;
  while (true) {
    try {
      const res = await apiFetch(
        { apiToken },
        `${apiUrl}/print/jobs/next`,
        {}
      );
      if (res.status === 204) {
        emptyCount++;
        if (emptyCount % 30 === 0) console.log('[print-agent] no jobs');
        await sleep(pollMs);
        continue;
      }
      if (!res.ok) {
        const text = await res.text();
        console.error(`[print-agent] next failed: ${res.status} ${text}`);
        await sleep(pollMs);
        continue;
      }

      const job = await res.json();
      emptyCount = 0;
      console.log(`[print-agent] claimed job=${job?.id} kind=${job?.kind} company=${job?.companyId} order=${job?.orderId}`);
      const lines = job?.payload?.ticket?.lines;
      const content = Array.isArray(lines) ? lines.join('\r\n') : '';
      if (!content) {
        await ack({ apiUrl, apiToken }, job.id, false, 'missing ticket lines');
        continue;
      }

      try {
        const printerName = job?.payload?.company?.printPrinterName || null;

        await printToPrinter(content, printerName);
        await ack({ apiUrl, apiToken }, job.id, true);
        console.log(`[print-agent] printed job=${job.id} order=${job.orderId}`);
      } catch (e) {
        console.error(`[print-agent] print failed job=${job.id}:`, e?.message || e);
        await ack({ apiUrl, apiToken }, job.id, false, e?.message || String(e));
      }
    } catch (e) {
      console.error('[print-agent] loop error', e?.message || e);
      await sleep(pollMs);
    }
  }
};

const installAutoStart = async () => {
  const exePath = process.execPath;
  const cfg = await loadConfig();
  const apiUrl = process.env.DH_API_URL || cfg.apiUrl || DEFAULTS.apiUrl;
  const apiToken = process.env.DH_API_TOKEN || cfg.apiToken || DEFAULTS.apiToken;
  const pollMs = Number(process.env.DH_POLL_MS || cfg.pollMs || DEFAULTS.pollMs);
  const agentPort = Number(process.env.DH_AGENT_PORT || cfg.agentPort || DEFAULTS.agentPort);

  await writeConfig({ apiUrl, apiToken, pollMs, agentPort });

  console.log('[setup] installing auto-start...');
  try {
    await tryInstallWindowsService(exePath);
    console.log('Installed as Windows Service. You can refresh the DeliveryHub page.');
    return;
  } catch (e) {
    console.log('[setup] windows service failed, trying scheduled task:', e?.message || e);
  }

  try {
    await tryInstallScheduledTask(exePath);
    console.log('Installed as Scheduled Task. You can refresh the DeliveryHub page.');
    return;
  } catch (e) {
    console.log('[setup] scheduled task failed, falling back to HKCU Run key:', e?.message || e);
  }

  // Last resort: HKCU Run key (no admin/no password).
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const valueName = 'DeliveryHubPrintAgent';
  const valueData = `"${exePath}" --run`;
  await new Promise((resolve, reject) => {
    const child = spawn('reg.exe', ['add', key, '/v', valueName, '/t', 'REG_SZ', '/d', valueData, '/f'], {
      windowsHide: true
    });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`reg.exe exited ${code}`))));
  });
  console.log('[setup] HKCU Run key installed');
  await startHidden(exePath, ['--run']);
  console.log('Installed. You can refresh the DeliveryHub page.');
};

const uninstallAutoStart = async () => {
  try {
    const psCmd = `try { sc.exe stop ${psQuoteSingle(SERVICE_NAME)} | Out-Null } catch {}; try { sc.exe delete ${psQuoteSingle(SERVICE_NAME)} | Out-Null } catch {}`.trim();
    await ps(psCmd);
  } catch {}
  try {
    const psCmd = `
      try { Stop-ScheduledTask -TaskName ${psQuoteSingle(TASK_NAME)} -ErrorAction SilentlyContinue | Out-Null } catch {}
      try { Unregister-ScheduledTask -TaskName ${psQuoteSingle(TASK_NAME)} -Confirm:$false | Out-Null } catch {}
    `.trim();
    await ps(psCmd);
  } catch {}
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    const valueName = 'DeliveryHubPrintAgent';
    await new Promise((resolve) => {
      const child = spawn('reg.exe', ['delete', key, '/v', valueName, '/f'], { windowsHide: true });
      child.on('close', () => resolve());
    });
  } catch {}
  console.log('Removed auto-start.');
};

const main = async () => {
  const args = new Set(process.argv.slice(2));
  if (args.has('--uninstall')) return uninstallAutoStart();
  if (args.has('--run')) return runAgent();
  // default: silent install (no prompts)
  return installAutoStart();
};

if (require.main === module) {
  main().catch((e) => {
    console.error(e?.message || e);
    process.exit(1);
  });
}
