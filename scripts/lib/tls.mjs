// Which TLS versions a server accepts (the header check, scripts/check-headers.mjs). SSL Labs caps the grade at B
// for a server that still accepts TLS 1.0 or 1.1, so the lab's domain must refuse both and offer TLS 1.2 and 1.3
// (docs/CLOUDFLARE.md, section 7).
import tls from 'node:tls';

export const TLS_NAMES = { TLSv1: 'TLS 1.0', 'TLSv1.1': 'TLS 1.1', 'TLSv1.2': 'TLS 1.2', 'TLSv1.3': 'TLS 1.3' };

/**
 * Tries to open a connection that allows exactly one TLS version. Answers
 *  - "accepted": the server agreed to that version;
 *  - "refused": the server answered with a TLS alert (it does not speak that version);
 *  - "unknown": no answer that tells either way (no network, a timeout, a dropped line). A check that needs
 *    "refused" fails on "unknown", so a network fault can never pass for a refusal.
 * Only the version matters here: the certificate is checked by every other request of the header check.
 * Old versions need OpenSSL's lowest security level on this side, or this computer itself would refuse them.
 */
export function tlsVersion(host, port, version, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result, detail) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ result, detail });
    };
    const socket = tls.connect({
      host,
      port,
      servername: /^[\d.]+$|:/.test(host) ? undefined : host,
      minVersion: version,
      maxVersion: version,
      ciphers: 'DEFAULT@SECLEVEL=0',
      rejectUnauthorized: false,
      ALPNProtocols: ['http/1.1'],
    });
    socket.setTimeout(timeoutMs, () => finish('unknown', `no answer within ${timeoutMs / 1000} s`));
    socket.once('secureConnect', () => {
      const got = socket.getProtocol();
      finish(got === version ? 'accepted' : 'unknown', `agreed on ${TLS_NAMES[got] || got}`);
    });
    socket.once('error', (e) => {
      const code = e.code || '';
      // the server's own TLS alert ("protocol version", "handshake failure") or a reply in another version
      const alert = /^ERR_SSL_(TLSV1_ALERT_PROTOCOL_VERSION|SSLV3_ALERT_HANDSHAKE_FAILURE|UNSUPPORTED_PROTOCOL|WRONG_VERSION_NUMBER|TLSV1_ALERT_INSUFFICIENT_SECURITY)$/;
      finish(alert.test(code) ? 'refused' : 'unknown', code || e.message);
    });
  });
}
