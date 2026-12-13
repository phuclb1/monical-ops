const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

export async function screenshotEmailHtml(
  html: string,
  env: { CF_ACCOUNT_ID?: string; CF_API_TOKEN?: string },
): Promise<string> {
  const accountId = env.CF_ACCOUNT_ID?.trim() || "";
  const token = env.CF_API_TOKEN?.trim() || "";
  if (!accountId || !token || !html.trim()) return "";

  const page = wrapEmailHtml(html);
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/screenshot`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      html: page,
      viewport: { width: MOBILE_WIDTH, height: MOBILE_HEIGHT, deviceScaleFactor: 2, isMobile: true },
      gotoOptions: { waitUntil: "networkidle0", timeout: 25000 },
      screenshotOptions: { type: "jpeg", quality: 55, fullPage: true },
    }),
  });
  if (!response.ok) {
    const err = await response.text().catch(() => "");
    console.log(JSON.stringify({ screenshot: false, status: response.status, error: err.slice(0, 300) }));
    return "";
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) return "";
  const base64 = bytesToBase64(bytes);
  console.log(JSON.stringify({ screenshot: true, bytes: bytes.length, chars: base64.length }));
  return base64.slice(0, 900_000);
}

function wrapEmailHtml(html: string) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${MOBILE_WIDTH}, initial-scale=1" />
  <style>
    html, body { margin: 0; padding: 0; background: #fff; }
    body { width: ${MOBILE_WIDTH}px; max-width: ${MOBILE_WIDTH}px; overflow-x: hidden; }
    img { max-width: 100% !important; height: auto !important; }
    table { max-width: 100% !important; }
  </style>
</head>
<body>${html}</body>
</html>`;
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}
