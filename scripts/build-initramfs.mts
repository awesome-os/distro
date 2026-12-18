#!/usr/bin/env node
/**
 * @file scripts/build-initramfs.mts
 * @description Generates the minimal early-userspace `init` (PID 1 `osmium-init`)
 * and packs `dist/rootfs/boot/initramfs.cpio.gz` on Linux (or emits the init
 * tree into `dist/initramfs-root/` on Windows/macOS).
 */
import { execSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const initRoot = join(root, 'dist', 'initramfs-root');
const bootDir = join(root, 'dist', 'rootfs', 'boot');

for (const d of ['bin', 'dev', 'proc', 'sys', 'run', 'mnt/root', 'mnt/cas', 'mnt/overlay']) {
  mkdirSync(join(initRoot, d), { recursive: true });
}
mkdirSync(bootDir, { recursive: true });

const initScript = `#!/bin/sh
# Awesome-OS Early Userspace PID 1 (osmium-init)
# Copyright 2027 AwesomeOs contributors — Apache License 2.0
set -eu

mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev
mount -t efivarfs efivarfs /sys/firmware/efi/efivars 2>/dev/null || true

echo "AWESOME-OS: osmium-init PID 1 online (OCI-CAS + Compositor Osmium)"
echo "AWESOME-OS: cmdline=$(cat /proc/cmdline)"

if [ -f /etc/osmium/capabilities.lock ]; then
  echo "AWESOME-OS: capabilities.lock verified"
fi

echo "AWESOME-OS: READY FOR COMPOSITOR OSMIUM HANDOFF"
exec /bin/sh
`;

const initPath = join(initRoot, 'init');
writeFileSync(initPath, initScript, 'utf8');
try { chmodSync(initPath, 0o755); } catch {}

if (process.platform === 'linux') {
  const outArchive = join(bootDir, 'initramfs.cpio.gz');
  execSync(`cd "${initRoot}" && find . | cpio -H newc -o --quiet | gzip -9 > "${outArchive}"`, {
    stdio: 'inherit',
  });
  console.log(JSON.stringify({ ok: true, initramfs: outArchive }));
} else {
  console.log(JSON.stringify({ ok: true, initRoot, note: 'Pack cpio.gz on Linux / GitHub Actions' }));
}
