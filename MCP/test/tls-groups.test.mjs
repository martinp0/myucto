import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import tls from 'node:tls';

import { TLS_GROUPS, preferHybridGroups } from '../src/tls-groups.mjs';

const scriptPath = new URL('../../docker/openssl-hybrid-groups.sh', import.meta.url);

test('runtime image pinuje OpenSSL 3.5 a nginx skupiny nenastavuje', () => {
  const root = new URL('../../', import.meta.url);
  const debian = readFileSync(new URL('Dockerfile', root), 'utf8');
  const alpine = readFileSync(new URL('Dockerfile.alpine', root), 'utf8');
  const nginx = readFileSync(new URL('docker/nginx.conf', root), 'utf8');
  assert.match(debian, /^FROM php:8\.5-apache-trixie AS runtime$/m);
  assert.match(alpine, /^FROM php:8\.5-fpm-alpine3\.24 AS runtime$/m);
  for (const contents of [debian, alpine]) {
    assert.match(contents, /openssl-hybrid-groups\.sh/);
    assert.match(contents, /^ENV OPENSSL_CONF=\/usr\/local\/etc\/myucto\/openssl\.cnf$/m);
  }
  assert.doesNotMatch(nginx, /ssl_ciphers|ssl_protocols|ssl_ecdh_curve|X25519MLKEM768/i);
});

test('řetězec skupin je stejný jako v OpenSSL konfiguraci image', () => {
  const script = readFileSync(scriptPath, 'utf8');
  const match = script.match(/^Groups = "(.+)"$/m);
  assert.ok(match, 'docker/openssl-hybrid-groups.sh musí nastavit Groups');
  assert.equal(match[1], TLS_GROUPS);
  assert.match(TLS_GROUPS, /^\?\*X25519MLKEM768 /);
  assert.match(TLS_GROUPS, /X25519/);
  assert.match(TLS_GROUPS, /secp256r1/);
  assert.match(TLS_GROUPS, /secp384r1/);
});

test('bez podpory hybridu se výchozí křivka nepřepisuje', () => {
  const fake = {
    createSecureContext() {
      throw new Error('unknown group');
    },
    DEFAULT_ECDH_CURVE: 'auto',
  };
  assert.equal(preferHybridGroups(fake), false);
  assert.equal(fake.DEFAULT_ECDH_CURVE, 'auto');
});

test('OpenSSL skript bez hybridu soubor nezapíše', () => {
  const result = runGroupsScript(false);
  if (result.skipped) return;
  assert.notEqual(result.status, 0);
  assert.equal(result.wrote, false);
  assert.match(result.stderr, /nezapisuji/);
});

test('OpenSSL skript s hybridem zapíše seznam a ověří ho', () => {
  const result = runGroupsScript(true);
  if (result.skipped) return;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.wrote, true);
  assert.match(result.body, new RegExp(`Groups = "${TLS_GROUPS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
});

const hybridAvailable = preferHybridGroups();
const opensslCli = spawnSync('openssl', ['version'], { encoding: 'utf8' });
const canHandshake = hybridAvailable && opensslCli.status === 0;

test('klient vyjedná hybrid a zároveň klasické P-256', {
  skip: canHandshake ? false : 'tento Node nebo openssl CLI hybridní skupinu neověří',
}, async () => {
  assert.equal(tls.DEFAULT_ECDH_CURVE, TLS_GROUPS);
  const { key, cert, cleanup } = makeCert();
  try {
    const hybrid = await handshake(key, cert, 'X25519MLKEM768');
    assert.equal(hybrid.ok, true, hybrid.error);
    const classical = await handshake(key, cert, 'P-256');
    assert.equal(classical.ok, true, classical.error);
    const classicalClient = await handshake(key, cert, 'X25519MLKEM768', 'X25519:P-256:P-384');
    assert.equal(classicalClient.ok, false);
  } finally {
    cleanup();
  }
});

function runGroupsScript(offerHybrid) {
  const sh = spawnSync('sh', ['-c', 'exit 0']);
  if (sh.error || sh.status !== 0) {
    return { skipped: true };
  }
  const dir = mkdtempSync(join(tmpdir(), 'myucto-groups-'));
  const bin = join(dir, 'bin');
  const dest = join(dir, 'out', 'openssl.cnf');
  spawnSync('mkdir', ['-p', bin]);
  const offer = offerHybrid ? 'yes' : 'no';
  const fake = `#!/bin/sh
if [ "$1" = "list" ]; then
  if [ -n "\${OPENSSL_CONF:-}" ]; then
    if grep -q X25519MLKEM768 ${JSON.stringify(dest)}; then
      echo X25519MLKEM768
      exit 0
    fi
    exit 1
  fi
  if [ "${offer}" = "yes" ]; then
    echo X25519MLKEM768:x25519:secp256r1
  else
    echo secp256r1:secp384r1
  fi
  exit 0
fi
if [ "$1" = "version" ]; then
  echo "OpenSSL 0.0.0"
  exit 0
fi
exit 1
`;
  writeFileSync(join(bin, 'openssl'), fake, { mode: 0o755 });
  chmodSync(join(bin, 'openssl'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
  delete env.OPENSSL_CONF;
  delete env.LD_LIBRARY_PATH;
  const result = spawnSync('sh', [scriptPath.pathname, dest], {
    env,
    encoding: 'utf8',
  });
  let body = '';
  let wrote = false;
  try {
    body = readFileSync(dest, 'utf8');
    wrote = true;
  } catch {
    wrote = false;
  }
  rmSync(dir, { recursive: true, force: true });
  return { skipped: false, status: result.status, stderr: result.stderr ?? '', body, wrote };
}

function makeCert() {
  const dir = mkdtempSync(join(tmpdir(), 'myucto-tls-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  const generated = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert,
    '-days', '1', '-nodes', '-subj', '/CN=localhost',
  ], { encoding: 'utf8' });
  if (generated.status !== 0) {
    throw new Error(generated.stderr || 'openssl req selhal');
  }
  return {
    key: readFileSync(key),
    cert: readFileSync(cert),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function handshake(key, cert, serverCurve, clientCurve) {
  return new Promise((resolve) => {
    const server = tls.createServer({
      key,
      cert,
      minVersion: 'TLSv1.3',
      ecdhCurve: serverCurve,
    }, (socket) => socket.end('ok'));
    server.listen(0, '127.0.0.1', () => {
      const options = {
        host: '127.0.0.1',
        port: server.address().port,
        servername: 'localhost',
        rejectUnauthorized: false,
        minVersion: 'TLSv1.3',
      };
      if (clientCurve !== undefined) options.ecdhCurve = clientCurve;
      const socket = tls.connect(options, () => {
        socket.end();
        server.close();
        resolve({ ok: true });
      });
      socket.on('error', (error) => {
        server.close();
        resolve({ ok: false, error: error.message });
      });
    });
  });
}
