// Modified for Zhijian: standalone local tree and read-only session support.
/** Validate the loopback Host header before serving any local data. */
const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i

/**
 * True if `host` (the request's Host header) is a loopback name.
 *
 * A DNS-rebinding request reaches 127.0.0.1 but still carries the attacker's
 * hostname in Host, so rejecting anything else closes that hole. The port is
 * not checked: it adds nothing against rebinding, and an SSH tunnel such as
 * `-L 8080:127.0.0.1:3001` legitimately arrives as `localhost:8080`.
 */
export function isLoopbackHost(host: string | undefined): boolean {
  return typeof host === 'string' && LOOPBACK_HOST_RE.test(host)
}
