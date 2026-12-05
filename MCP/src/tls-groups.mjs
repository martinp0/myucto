import tls from 'node:tls';

/**
 * Klientský seznam TLS skupin. Stejný řetězec jako `Groups` v
 * `docker/openssl-hybrid-groups.sh`: hybrid první, klasické skupiny zůstávají.
 *
 * Node předává hodnotu do OpenSSL přes `ecdhCurve` (`SSL_CTX_set1_groups_list`).
 * Samostatná volba `groups` v aktuálním tls API není.
 */
export const TLS_GROUPS = '?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072';

/**
 * Nastaví výchozí skupiny pro další `tls.connect` i `fetch`, ale jen když
 * navázaný OpenSSL tenhle seznam přijme. Jinak nechá výchozí `auto` a nic
 * nevymýšlí.
 *
 * @param {typeof tls} [tlsApi]
 * @returns {boolean}
 */
export function preferHybridGroups(tlsApi = tls) {
  try {
    tlsApi.createSecureContext({ ecdhCurve: TLS_GROUPS });
  } catch {
    return false;
  }
  tlsApi.DEFAULT_ECDH_CURVE = TLS_GROUPS;
  return true;
}
