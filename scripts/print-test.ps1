Param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [string]$OrderJson = ""
)

# Simple Windows print test for non-fiscal receipt printers.
# It formats a small ticket and sends plain text to the selected printer.

if (-not (Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue)) {
  Write-Host "Printer '$PrinterName' not found. Available printers:" -ForegroundColor Yellow
  Get-Printer | Select-Object Name, DriverName, PortName
  exit 1
}

# Default sample order; you can override by passing a JSON file via -OrderJson
$order = @{
  orderId  = "TEST-1234"
  status   = "CONFIRMED"
  customer = "Cliente Teste"
  phone    = "(11) 99999-9999"
  address  = "Rua Exemplo, 123 - Centro"
  notes    = "Sem cebola"
  items    = @(
    @{ name = "Pizza Calabresa"; qty = 1; price = 49.90 },
    @{ name = "Refrigerante Lata"; qty = 2; price = 7.50 }
  )
}

if ($OrderJson -and (Test-Path $OrderJson)) {
  try {
    $order = Get-Content $OrderJson -Raw | ConvertFrom-Json
  } catch {
    Write-Host "Failed to parse JSON file $OrderJson" -ForegroundColor Red
    exit 1
  }
}

$width = 32
function PadLine($text) {
  $t = [string]$text
  if ($t.Length -gt $width) { $t = $t.Substring(0, $width) }
  return $t.PadRight($width)
}

$lines = @()
$lines += PadLine("*** DELIVERYHUB TEST ***")
$lines += PadLine("Pedido: $($order.orderId)")
$lines += PadLine("Status: $($order.status)")
$lines += PadLine("Cliente: $($order.customer)")
if ($order.phone) { $lines += PadLine("Fone: $($order.phone)") }
if ($order.address) { $lines += PadLine("End: $($order.address)") }
$lines += PadLine("-" * $width)

foreach ($item in $order.items) {
  $qty = [int]$item.qty
  $name = [string]$item.name
  $price = [decimal]$item.price
  $lineLeft = ("{0}x {1}" -f $qty, $name)
  $lineRight = ("R$ {0:N2}" -f ($price * $qty))
  $space = $width - $lineRight.Length
  if ($space -lt $lineLeft.Length) { $lineLeft = $lineLeft.Substring(0, $space) }
  $lines += ($lineLeft.PadRight($space) + $lineRight)
}

if ($order.notes) {
  $lines += PadLine("-" * $width)
  $lines += PadLine("Obs: $($order.notes)")
}

$total = 0
foreach ($i in $order.items) { $total += ([decimal]$i.price * [int]$i.qty) }
$lines += PadLine("-" * $width)
$totalLine = ("TOTAL R$ {0:N2}" -f $total)
$lines += $totalLine.PadLeft($width)
$lines += PadLine("*** TESTE ***")
$lines += ""  # blank line
$lines += ""  # blank line

try {
  $lines | Out-Printer -Name $PrinterName
  Write-Host "Ticket sent to printer '$PrinterName'." -ForegroundColor Green
} catch {
  Write-Host "Failed to print: $_" -ForegroundColor Red
  exit 1
}
