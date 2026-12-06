// Where a sign-in comes from, in words for the emails and the trusted-browser list (build context TFA-3, TFA-5):
// "Chrome on Windows" and "near Thiruvananthapuram". Only the browser's own description and Cloudflare's rough
// location are used; nothing is stored apart from the label of a browser the user chose to trust.

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/\b(?:Chrome|CriOS|Chromium)\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPad\b/, 'iPad'],
  [/\biPhone\b|\biPod\b/, 'iPhone'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'Mac'],
  [/\bLinux\b/, 'Linux'],
];

/** "Chrome on Windows", "Safari on iPhone", or "A browser" when the description is unknown. */
export function browserLabel(userAgent: string | null): string {
  const ua = (userAgent || '').slice(0, 512);
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return browser || (system ? `A browser on ${system}` : 'A browser');
}

/** The nearest city Cloudflare knows for the request ("Thiruvananthapuram"), else the region or country, or ''. */
export function placeOf(cf: unknown): string {
  const c = (cf || {}) as { city?: unknown; region?: unknown; country?: unknown };
  for (const v of [c.city, c.region, c.country]) {
    if (typeof v === 'string' && v.trim() && !/[\u0000-\u001f\u007f]/.test(v)) return v.trim().slice(0, 80);
  }
  return '';
}
