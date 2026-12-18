/**
 * @file installer/installer.mts
 * @description First-class **Awesome-OS System Installer** Native Capability
 * (`io.github.awesome-os.installer`).
 *
 * Plans and executes bare-metal & VM disk installations:
 *   - Partition 1: 512 MiB FAT32 EFI System Partition (`EF00`, label `AWESOME_ESP`)
 *   - Partition 2: Remaining disk ext4 (`8300`, label `AWESOME_OS_ROOT`) hosting:
 *       - `/cas/blobs/sha256/*` & `/cas/manifests/*` (immutable OCI-CAS store)
 *       - `/boot/generations/<triplet>` (A/B atomic boot generations)
 *       - `/projects/` & `/home/` (persistent Antigravity & user data)
 *
 * Supports `dryRun: true` (default) so every step is deterministically testable
 * without touching host disks.
 */
import { execFileSync } from 'node:child_process';

export interface TargetDisk {
  device: string;
  model: string;
  sizeBytes: number;
  removable: boolean;
}

export interface PartitionSpec {
  index: number;
  name: string;
  gptType: 'EF00' | '8300';
  filesystem: 'fat32' | 'ext4';
  label: string;
  sizeMiB: number | 'rest';
  mountPoint: string;
}

export interface InstallPlan {
  targetDevice: string;
  generation: string;
  partitions: PartitionSpec[];
  commands: string[];
  uefiBootEntry: {
    label: string;
    loader: string;
  };
}

export interface InstallExecutionResult {
  ok: boolean;
  dryRun: boolean;
  plan: InstallPlan;
  executedSteps: string[];
}

export function planAwesomeOsInstall(opts: {
  targetDevice: string;
  generation: string;
  espSizeMiB?: number;
  rootLabel?: string;
}): InstallPlan {
  if (!opts.targetDevice.startsWith('/dev/')) {
    throw new Error(`Invalid target block device: "${opts.targetDevice}" (expected /dev/...)`);
  }
  const espSizeMiB = opts.espSizeMiB ?? 512;
  const rootLabel = opts.rootLabel ?? 'AWESOME_OS_ROOT';
  const partPrefix = /nvme|mmcblk|loop/.test(opts.targetDevice) ? `${opts.targetDevice}p` : opts.targetDevice;
  const p1 = `${partPrefix}1`;
  const p2 = `${partPrefix}2`;

  const partitions: PartitionSpec[] = [
    {
      index: 1,
      name: p1,
      gptType: 'EF00',
      filesystem: 'fat32',
      label: 'AWESOME_ESP',
      sizeMiB: espSizeMiB,
      mountPoint: '/mnt/awesome/boot/efi',
    },
    {
      index: 2,
      name: p2,
      gptType: '8300',
      filesystem: 'ext4',
      label: rootLabel,
      sizeMiB: 'rest',
      mountPoint: '/mnt/awesome',
    },
  ];

  const commands = [
    `sgdisk --zap-all ${opts.targetDevice}`,
    `sgdisk -n 1:0:+${espSizeMiB}M -t 1:EF00 -c 1:AWESOME_ESP ${opts.targetDevice}`,
    `sgdisk -n 2:0:0 -t 2:8300 -c 2:${rootLabel} ${opts.targetDevice}`,
    `mkfs.fat -F 32 -n AWESOME_ESP ${p1}`,
    `mkfs.ext4 -F -L ${rootLabel} ${p2}`,
    `mkdir -p /mnt/awesome/boot/efi /mnt/awesome/cas /mnt/awesome/boot/generations/${opts.generation} /mnt/awesome/projects /mnt/awesome/home`,
    `mount ${p2} /mnt/awesome`,
    `mount ${p1} /mnt/awesome/boot/efi`,
    `cp -a /cas/. /mnt/awesome/cas/`,
    `cp /boot/efi/EFI/BOOT/BOOTX64.EFI /mnt/awesome/boot/efi/EFI/BOOT/BOOTX64.EFI`,
    `cp /boot/vmlinuz-linux /mnt/awesome/boot/efi/boot/vmlinuz-linux`,
    `cp /boot/initramfs.cpio.gz /mnt/awesome/boot/efi/boot/initramfs.cpio.gz`,
    `efibootmgr --create --disk ${opts.targetDevice} --part 1 --label "Awesome-OS (${opts.generation})" --loader "\\EFI\\BOOT\\BOOTX64.EFI"`,
  ];

  return {
    targetDevice: opts.targetDevice,
    generation: opts.generation,
    partitions,
    commands,
    uefiBootEntry: {
      label: `Awesome-OS (${opts.generation})`,
      loader: '\\EFI\\BOOT\\BOOTX64.EFI',
    },
  };
}

export function createInstallerCapability() {
  return {
    'installer.listDisks': (): TargetDisk[] => {
      if (process.platform !== 'linux') {
        return [
          { device: '/dev/vda', model: 'Simulated VirtIO Disk', sizeBytes: 32 * 1024 ** 3, removable: false },
        ];
      }
      try {
        const out = execFileSync('lsblk', ['-Jbdo', 'NAME,MODEL,SIZE,RM'], { encoding: 'utf8' });
        const parsed = JSON.parse(out) as { blockdevices?: Array<{ name: string; model?: string; size: number; rm: boolean }> };
        return (parsed.blockdevices ?? []).map((d) => ({
          device: `/dev/${d.name}`,
          model: (d.model ?? 'Unknown Disk').trim(),
          sizeBytes: Number(d.size) || 0,
          removable: Boolean(d.rm),
        }));
      } catch {
        return [];
      }
    },

    'installer.planPartition': (opts: { targetDevice: string; generation: string; espSizeMiB?: number }) =>
      planAwesomeOsInstall(opts),

    'installer.install': (opts: {
      targetDevice: string;
      generation: string;
      dryRun?: boolean;
      confirmWipe?: boolean;
    }): InstallExecutionResult => {
      const plan = planAwesomeOsInstall(opts);
      const dryRun = opts.dryRun !== false;
      if (!dryRun && !opts.confirmWipe) {
        throw new Error('Refusing live disk wipe without explicit confirmWipe: true');
      }
      if (dryRun) {
        return { ok: true, dryRun: true, plan, executedSteps: [...plan.commands] };
      }
      if (process.platform !== 'linux') {
        throw new Error('Live installation can only execute inside the Awesome-OS Linux environment');
      }
      const executedSteps: string[] = [];
      for (const cmd of plan.commands) {
        execFileSync('/bin/sh', ['-eu', '-c', cmd], { stdio: 'inherit' });
        executedSteps.push(cmd);
      }
      return { ok: true, dryRun: false, plan, executedSteps };
    },
  };
}
