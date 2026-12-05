<?php

declare(strict_types=1);

namespace MyInvoice\Tests\Unit\Infrastructure\Config;

use PHPUnit\Framework\TestCase;

/**
 * Odchozí TLS má preferovat X25519MLKEM768 přes OpenSSL, ne přes cipher
 * string v nginx. nginx v image TLS neukončuje.
 */
final class DockerfileHybridGroupsTest extends TestCase
{
    public function testRuntimeImagesPinAnOpenSslThatOffersTheHybrid(): void
    {
        $debian = $this->dockerfile('Dockerfile');
        $alpine = $this->dockerfile('Dockerfile.alpine');

        self::assertMatchesRegularExpression(
            '/^FROM php:8\.5-apache-trixie AS runtime$/m',
            $debian,
        );
        self::assertMatchesRegularExpression(
            '/^FROM php:8\.5-fpm-alpine3\.24 AS runtime$/m',
            $alpine,
        );
        self::assertDoesNotMatchRegularExpression('/^FROM php:8\.5-apache$/m', $debian);
        self::assertDoesNotMatchRegularExpression('/^FROM php:8\.5-fpm-alpine$/m', $alpine);

        foreach ([$debian, $alpine] as $contents) {
            self::assertStringContainsString('docker/openssl-hybrid-groups.sh', $contents);
            self::assertMatchesRegularExpression(
                '/^ENV OPENSSL_CONF=\/usr\/local\/etc\/myucto\/openssl\.cnf$/m',
                $contents,
            );
        }
    }

    public function testNginxDoesNotSetTlsCiphersOrGroups(): void
    {
        $nginx = file_get_contents(dirname(__DIR__, 5) . '/docker/nginx.conf');
        self::assertIsString($nginx);
        self::assertDoesNotMatchRegularExpression('/ssl_ciphers|ssl_protocols|ssl_ecdh_curve|X25519MLKEM768/i', $nginx);
    }

    private function dockerfile(string $name): string
    {
        $path = dirname(__DIR__, 5) . '/' . $name;
        self::assertFileExists($path);
        $contents = file_get_contents($path);
        self::assertIsString($contents);

        return $contents;
    }
}
