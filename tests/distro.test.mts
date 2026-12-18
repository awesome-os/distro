import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assembleDistroCas } from '../scripts/assemble-cas.mts';
import { createInstallerCapability, planAwesomeOsInstall } from '../installer/installer.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('assembleDistroCas ingests all capabilities into OCI-CAS and generates capabilities.lock', () => {
  const { rootfsDir, lockfile } = assembleDistroCas(root);
  assert.equal(lockfile.distro, 'Awesome-OS');
  assert.ok(lockfile.capabilities.length >= 3);
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.ttfx-bootloader'));
  assert.ok(lockfile.capabilities.some((c) => c.id === 'io.github.awesome-os.kernel-linux'));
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
