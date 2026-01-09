import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const API_URL = process.env.DH_API_URL || 'http://localhost:4000';
const API_TOKEN = process.env.DH_API_TOKEN || '';
const POLL_MS = Number(process.env.DH_POLL_MS || 2000);
const AGENT_PORT = Number(process.env.DH_AGENT_PORT || 43110);

if (!API_TOKEN) {
  console.error('Missing env DH_API_TOKEN');
  process.exit(1);
}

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
    $p = Get-Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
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

const printToPrinter = async (text, printerName) => {
  const dir = path.join(os.tmpdir(), 'deliveryhub-print-agent');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `job_${Date.now()}_${Math.random().toString(16).slice(2)}.txt`);
  await fs.writeFile(file, text, { encoding: 'utf8' });
  try {
    if (printerName) {
      // If the printer name was renamed/removed, fall back to default printer.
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

    // Prefer .NET PrintDocument to honor printer driver paper size (58/80mm) and avoid "tiny line" issues.
    // Falls back to Out-Printer if PrintDocument fails for any reason.
    const psPrint = `
$ErrorActionPreference = 'Stop'
$filePath = ${psQuoteSingle(file)}
$printerName = ${printerName ? psQuoteSingle(printerName) : "''"}

try {
  Add-Type -AssemblyName System.Drawing | Out-Null
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  if ($printerName -and $printerName.Trim()) { $doc.PrinterSettings.PrinterName = $printerName }

  # Pick the narrowest available paper size (typical for receipt printers) to match driver configuration.
  try {
    $sizes = @($doc.PrinterSettings.PaperSizes | Sort-Object Width)
    if ($sizes.Count -gt 0) {
      $w = [int]$sizes[0].Width
      # Use a large height to avoid pagination/cut issues on receipt printers (continuous paper).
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
        # Heuristics for emphasizing important fields/headers.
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
  # Fallback to Out-Printer (text mode).
  if ($printerName -and $printerName.Trim()) {
    Get-Content -Path $filePath -Encoding UTF8 | Out-Printer -Name $printerName
  } else {
    Get-Content -Path $filePath -Encoding UTF8 | Out-Printer
  }
}
`;
    await ps(psPrint);
    await tryCutPaper(printerName);
    return;
  } finally {
    await fs.unlink(file).catch(() => {});
  }
};

const apiFetch = async (url, options = {}) => {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${API_TOKEN}`
    }
  });
  return res;
};

const getPrinters = async () => {
  const cmd = `Get-Printer | Select Name,Default,PrinterStatus | Sort-Object Default -Descending, Name | ConvertTo-Json -Depth 3`;
  const { stdout } = await ps(cmd);
  const parsed = stdout?.trim() ? JSON.parse(stdout) : [];
  const list = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
  const printers = list
    .filter((p) => p && p.Name)
    .map((p) => ({
      name: String(p.Name),
      isDefault: p.Default === true,
      status: p.PrinterStatus != null ? String(p.PrinterStatus) : undefined
    }));
  const defaultPrinterName = printers.find((p) => p.isDefault)?.name || null;
  return { printers, defaultPrinterName };
};

const sseClients = new Set();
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
      } catch (e) {
        reject(new Error('invalid json body'));
      }
    });
  });

const ack = async (id, ok, error) => {
  await apiFetch(`${API_URL}/print/jobs/${encodeURIComponent(id)}/ack`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ok, error })
  });
};

console.log(`[print-agent] API_URL=${API_URL} poll=${POLL_MS}ms`);
try {
  const { defaultPrinterName } = await getPrinters();
  console.log(`[print-agent] default printer: ${defaultPrinterName || '(none)'}`);
} catch (e) {
  console.log('[print-agent] could not read default printer', e?.message || e);
}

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

      req.on('close', () => {
        sseClients.delete(res);
      });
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

server.listen(AGENT_PORT, '127.0.0.1', () => {
  console.log(`[print-agent] local server listening http://127.0.0.1:${AGENT_PORT}`);
});

// Keep printers list "real-time" for UI by polling Windows printers and broadcasting changes.
let lastPrintersJson = '';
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

let emptyCount = 0;
while (true) {
  try {
    const res = await apiFetch(`${API_URL}/print/jobs/next`);
    if (res.status === 204) {
      emptyCount++;
      if (emptyCount % 15 === 0) console.log('[print-agent] no jobs');
      await sleep(POLL_MS);
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      console.error(`[print-agent] next failed: ${res.status} ${text}`);
      await sleep(POLL_MS);
      continue;
    }

    const job = await res.json();
    emptyCount = 0;
    console.log(`[print-agent] claimed job=${job?.id} kind=${job?.kind} company=${job?.companyId} order=${job?.orderId}`);
    const lines = job?.payload?.ticket?.lines;
    const content = Array.isArray(lines) ? lines.join('\r\n') : '';
    if (!content) {
      await ack(job.id, false, 'missing ticket lines');
      continue;
    }

    try {
      let printerName = null;
      // Prefer printer config embedded in the job payload to avoid extra API calls and any tenant ambiguity.
      printerName = job?.payload?.company?.printPrinterName || null;

      await printToPrinter(content, printerName);
      await ack(job.id, true);
      console.log(`[print-agent] printed job=${job.id} order=${job.orderId}`);
    } catch (e) {
      console.error(`[print-agent] print failed job=${job.id}:`, e?.message || e);
      await ack(job.id, false, e?.message || String(e));
    }
  } catch (e) {
    console.error('[print-agent] loop error', e?.message || e);
    await sleep(POLL_MS);
  }
}
