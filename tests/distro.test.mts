import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assembleDistroCas } from '../scripts/assemble-cas.mts';
import { parsePpmP6, verifyBootFrame } from '../scripts/verify-qemu-frame.mts';
import { createInstallerCapability, planAwesomeOsInstall } from '../installer/installer.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('assembleDistroCas ingests all capabilities into OCI-CAS and generates capabilities.lock', () => {
  const { rootfsDir, lockfile } = assembleDistroCas(root);
  assert.equal(lockfile.distro, 'Awesome-OS');
  assert.ok(lockfile.capabilities.length >= 3);
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.ttfx-bootloader'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.kernel-linux'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.cap-wm'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.cap-desktop'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.edition-desktop'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.edition-forensic-lab'));
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as {
    requires: string[];
  };
  assert.ok(manifest.requires.includes('io.github.awesome-os.cap-wm'));
  assert.ok(manifest.requires.includes('io.github.awesome-os.cap-desktop'));
  assert.ok(manifest.requires.includes('io.github.awesome-os.edition-desktop'));
  assert.ok(manifest.requires.includes('io.github.awesome-os.edition-forensic-lab'));
  assert.ok(existsSync(join(rootfsDir, 'etc', 'osmium', 'capabilities.lock')));
  assert.ok(existsSync(join(rootfsDir, 'cas', 'manifests', 'io.github.awesome-os.ttfx-bootloader.json')));
});

test('cap.system.installer plans GPT ESP + A/B OCI-CAS root and refuses unconfirmed live wipes', () => {
  const plan = planAwesomeOsInstall({
    targetDevice: '/dev/nvme0n1',
    generation: '0.0.0-t11111111.22222222.33333333.0',
  });
  assert.equal(plan.partitions.length, 2);
  assert.equal(plan.partitions[0].name, '/dev/nvme0n1p1');
  assert.equal(plan.partitions[0].gptType, 'EF00');
  assert.equal(plan.partitions[1].name, '/dev/nvme0n1p2');
  assert.equal(plan.partitions[1].label, 'AWESOME_OS_ROOT');
  assert.ok(plan.commands.some((c) => c.includes('efibootmgr')));

  const installer = createInstallerCapability();
  const dry = installer['installer.install']({
    targetDevice: '/dev/vda',
    generation: '0.0.0-t11111111.22222222.33333333.0',
    dryRun: true,
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.ok(dry.executedSteps.length >= 10);

  // Live wipe without confirmWipe must throw
  assert.throws(
    () =>
      installer['installer.install']({
        targetDevice: '/dev/vda',
        generation: '0.0.0-t11111111.22222222.33333333.0',
        dryRun: false,
      }),
    /confirmWipe/,
  );

  const prebuilt = readFileSync(join(root, 'prebuilt', 'manifest'), 'utf8');
  assert.match(prebuilt, /^abi=[a-f0-9]{8}$/m);
});

function buildPpmP6(width: number, height: number, fillRgb: [number, number, number]): Uint8Array {
  const header = Buffer.from(`P6\n# Sunrise Mist test frame\n${width} ${height}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = fillRgb[0];
    pixels[i + 1] = fillRgb[1];
    pixels[i + 2] = fillRgb[2];
  }
  return Buffer.concat([header, pixels]);
}

test('parsePpmP6 and verifyBootFrame validate Sunrise Mist framebuffer and reject all-black frame', () => {
  // Sunrise Mist warm tint (#f5ebe0 -> 245, 235, 224) at 640x400
  const sunrisePpm = buildPpmP6(640, 400, [245, 235, 224]);
  const parsedSunrise = parsePpmP6(sunrisePpm);
  assert.equal(parsedSunrise.width, 640);
  assert.equal(parsedSunrise.height, 400);
  assert.equal(parsedSunrise.totalPixels, 256000);
  assert.equal(parsedSunrise.nonBlackPixels, 256000);
  assert.equal(parsedSunrise.nonBlackRatio, 1);
  assert.deepEqual(parsedSunrise.avgRgb, { r: 245, g: 235, b: 224 });

  const verifiedSunrise = verifyBootFrame(sunrisePpm);
  assert.equal(verifiedSunrise.valid, true);
  assert.equal(verifiedSunrise.width, 640);
  assert.equal(verifiedSunrise.height, 400);
  assert.equal(verifiedSunrise.nonBlackPixels, 256000);
  assert.equal(verifiedSunrise.nonBlackRatio, 1);

  // All-black framebuffer must fail verification
  const blackPpm = buildPpmP6(640, 400, [0, 0, 0]);
  const parsedBlack = parsePpmP6(blackPpm);
  assert.equal(parsedBlack.width, 640);
  assert.equal(parsedBlack.height, 400);
  assert.equal(parsedBlack.nonBlackPixels, 0);
  assert.equal(parsedBlack.nonBlackRatio, 0);
  assert.deepEqual(parsedBlack.avgRgb, { r: 0, g: 0, b: 0 });

  const verifiedBlack = verifyBootFrame(blackPpm);
  assert.equal(verifiedBlack.valid, false);
  assert.equal(verifiedBlack.nonBlackPixels, 0);

  // Undersized framebuffer (< 320x200) must also fail verification
  const tinyPpm = buildPpmP6(160, 120, [245, 235, 224]);
  const verifiedTiny = verifyBootFrame(tinyPpm);
  assert.equal(verifiedTiny.valid, false);
});
