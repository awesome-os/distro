#!/usr/bin/env node
/**
 * @file scripts/build-uefi-iso.mts
 * @description Builds a real bootable **Hybrid UEFI ISO** (`dist/awesome-os-live.iso`)
 * and FAT32 EFI System Partition (`dist/esp.img`) containing:
 *   - `/EFI/BOOT/BOOTX64.EFI` (from `awesome-os/ttfx-bootloader` Release)
 *   - `/boot/vmlinuz-linux`   (from `awesome-os/kernel-linux` Release)
 *   - `/boot/initramfs.cpio.gz`
 *   - `/cas/`                 (immutable OCI-CAS capability store)
 *   - `/etc/osmium/capabilities.lock`
 *
 * Runs on Linux (`dosfstools` + `mtools` + `xorriso`).
 */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rootfsDir = join(root, 'dist', 'rootfs');
const bootDir = join(rootfsDir, 'boot');
const espImg = join(root, 'dist', 'esp.img');
const isoOut = join(root, 'dist', 'awesome-os-live.iso');

if (process.platform !== 'linux') {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: 'UEFI ISO packing runs on Linux / GitHub Actions (xorriso + mtools)' }));
  process.exit(0);
}

const bootEfi = join(bootDir, 'BOOTX64.EFI');
const vmlinuz = join(bootDir, 'vmlinuz-linux');
const initramfs = join(bootDir, 'initramfs.cpio.gz');

if (!existsSync(bootEfi)) {
  throw new Error(`Missing ${bootEfi} — download BOOTX64.EFI from awesome-os/ttfx-bootloader Release first.`);
}

// 1. Create 64 MiB FAT32 EFI System Partition image
execFileSync('dd', ['if=/dev/zero', `of=${espImg}`, 'bs=1M', 'count=64'], { stdio: 'inherit' });
execFileSync('mkfs.fat', ['-F', '32', '-n', 'AWESOME_ESP', espImg], { stdio: 'inherit' });
execFileSync('mmd', ['-i', espImg, '::/EFI', '::/EFI/BOOT', '::/boot'], { stdio: 'inherit' });
execFileSync('mcopy', ['-i', espImg, bootEfi, '::/EFI/BOOT/BOOTX64.EFI'], { stdio: 'inherit' });
if (existsSync(vmlinuz)) {
  execFileSync('mcopy', ['-i', espImg, vmlinuz, '::/boot/vmlinuz-linux'], { stdio: 'inherit' });
}
if (existsSync(initramfs)) {
  execFileSync('mcopy', ['-i', espImg, initramfs, '::/boot/initramfs.cpio.gz'], { stdio: 'inherit' });
}

// 2. Stage esp.img inside ISO tree & generate bootable UEFI ISO via xorriso
mkdirSync(join(rootfsDir, 'EFI', 'BOOT'), { recursive: true });
execSync(`cp "${espImg}" "${join(rootfsDir, 'boot', 'esp.img')}"`);

execFileSync(
  'xorriso',
  [
    '-as', 'mkisofs',
    '-R', '-J',
    '-V', 'AWESOME_OS_LIVE',
    '-e', 'boot/esp.img',
    '-no-emul-boot',
    '-isohybrid-gpt-basdat',
    '-o', isoOut,
    rootfsDir,
  ],
  { stdio: 'inherit' },
);

const isoBytes = readFileSync(isoOut);
const isoSha256 = createHash('sha256').update(isoBytes).digest('hex');
writeFileSync(join(root, 'dist', 'ISO-SHA256SUMS.txt'), `${isoSha256}  awesome-os-live.iso\n`, 'utf8');

console.log(JSON.stringify({ ok: true, isoOut, bytes: isoBytes.byteLength, isoSha256 }));
