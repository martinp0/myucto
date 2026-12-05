#!/bin/sh
# Klientský seznam TLS skupin pro OpenSSL 3.5+.
#
# Preferuje hybrid X25519MLKEM768 (stejné pořadí a key share jako vestavěný
# DEFAULT v OpenSSL 3.5) a klasické skupiny nechává, dokud protistrana hybrid
# sama nevyjedná. Když tenhle OpenSSL skupinu neumí, soubor se nezapíše:
# vymyšlený seznam by rozbil každé odchozí TLS.
#
# Použití: openssl-hybrid-groups.sh /cesta/openssl.cnf
# Volá se z Dockerfile až po ověření, že v image je OpenSSL CLI.
set -eu

dest=${1:?chybí cesta k openssl.cnf}

if ! openssl list -tls-groups 2>/dev/null | grep -q 'X25519MLKEM768'; then
    echo "Tento OpenSSL nenabízí X25519MLKEM768 — seznam skupin nezapisuji." >&2
    openssl version >&2 || true
    exit 1
fi

mkdir -p "$(dirname "$dest")"

# Uvozovky kolem Groups jsou nutné: bez nich parser konfigurace sežere `?`
# a OpenSSL pak odmítne SSL_CTX (config_diagnostics = 1).
cat > "$dest" << 'EOF'
HOME = .
openssl_conf = openssl_init
config_diagnostics = 1

[openssl_init]
ssl_conf = myucto_ssl_sect

[myucto_ssl_sect]
system_default = myucto_system_default

[myucto_system_default]
Groups = "?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072"
EOF

# Rozbitá konfigurace shodí každé další volání knihovny. Ověř ji teď.
OPENSSL_CONF="$dest" openssl list -tls-groups | grep -q 'X25519MLKEM768'
