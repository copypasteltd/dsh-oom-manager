$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $exe
[pscustomobject]@{ status = [string]$signature.Status; subject = $signature.SignerCertificate.Subject; issuer = $signature.SignerCertificate.Issuer; thumbprint = $signature.SignerCertificate.Thumbprint; signatureType = [string]$signature.SignatureType; path = $signature.Path } | ConvertTo-Json -Compress
