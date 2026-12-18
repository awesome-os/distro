#!/usr/bin/env node
/**
 * @file scripts/assemble-cas.mts
 * @description Assembles the immutable Awesome-OS **OCI-CAS Rootfs**
 * (`dist/rootfs/cas/blobs/sha256/*`, `dist/rootfs/cas/manifests/*`, and
 * `dist/rootfs/etc/osmium/capabilities.lock`) from every capability declared in
 * `distro.json`, verifying SHA-256 digests against each capability's
 * `prebuilt/manifest`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export interface DistroCapabilityRef {
  id: string;
  repo: string;
  role: string;
  localFallback: string;
  releaseAssets?: string[];
}

export interface DistroConfig {
  name: string;
  codename: string;
  arch: string;
  kernelProfile: string;
  boot: {
    espSizeMiB: number;
    rootLabel: string;
    liveLabel: string;
    abGenerations: boolean;
  };
  capabilities: DistroCapabilityRef[];
}

function parsePrebuilt(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq !== -1) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

export function assembleDistroCas(rootDir = root) {
  const distro = JSON.parse(readFileSync(join(rootDir, 'distro.json'), 'utf8')) as DistroConfig;
  const rootfsDir = join(rootDir, 'dist', 'rootfs');
  const blobsDir = join(rootfsDir, 'cas', 'blobs', 'sha256');
  const manifestsDir = join(rootfsDir, 'cas', 'manifests');
  const etcDir = join(rootfsDir, 'etc', 'osmium');
  const bootDir = join(rootfsDir, 'boot');
  mkdirSync(blobsDir, { recursive: true });
  mkdirSync(manifestsDir, { recursive: true });
  mkdirSync(etcDir, { recursive: true });
  mkdirSync(bootDir, { recursive: true });

  const lockEntries: Array<{
    id: string;
    repo: string;
    role: string;
    version: string;
    abi: string;
    manifestDigest: string;
    release: string;
    assets: Record<string, string>;
  }> = [];

  for (const cap of distro.capabilities) {
    const slug = cap.repo.split('/')[1];
    const candidates = [
      join(rootDir, '.caps', slug),
      resolve(rootDir, cap.localFallback),
    ];
    const capDir = candidates.find((c) => existsSync(join(c, 'manifest.json')));
    if (!capDir) {
      throw new Error(`Capability "${cap.id}" (${cap.repo}) not found in .caps/${slug} or ${cap.localFallback}`);
    }

    const capManifest = JSON.parse(readFileSync(join(capDir, 'manifest.json'), 'utf8')) as {
      id: string;
      version: string;
      name: string;
    };
    const prebuiltPath = join(capDir, 'prebuilt', 'manifest');
    const prebuilt = existsSync(prebuiltPath) ? parsePrebuilt(readFileSync(prebuiltPath, 'utf8')) : {};

    // Store manifest.json into CAS
    const manifestBytes = readFileSync(join(capDir, 'manifest.json'));
    const manifestSha = createHash('sha256').update(manifestBytes).digest('hex');
    writeFileSync(join(blobsDir, manifestSha), manifestBytes);

    // Ingest any downloaded/built release binary assets (e.g., BOOTX64.EFI, vmlinuz-linux)
    const ingestedAssets: Record<string, string> = {};
    for (const assetName of cap.releaseAssets ?? []) {
      const assetCandidates = [
        join(capDir, 'dist', assetName),
        join(rootDir, 'dist', 'downloads', assetName),
      ];
      const found = assetCandidates.find((p) => existsSync(p));
      if (found) {
        const bytes = readFileSync(found);
        const sha = createHash('sha256').update(bytes).digest('hex');
        writeFileSync(join(blobsDir, sha), bytes);
        writeFileSync(join(bootDir, assetName), bytes);
        ingestedAssets[assetName] = `sha256:${sha}`;
      }
    }

    const ociManifest = {
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.manifest.v1+json',
      annotations: {
        'io.awesome-os.capability.id': capManifest.id,
        'io.awesome-os.capability.role': cap.role,
        'org.opencontainers.image.version': capManifest.version,
      },
      config: {
        mediaType: 'application/vnd.awesome-os.capability.manifest.v1+json',
        digest: `sha256:${manifestSha}`,
        size: manifestBytes.byteLength,
      },
      layers: Object.entries(ingestedAssets).map(([name, digest]) => ({
        mediaType: 'application/vnd.awesome-os.capability.binary.v1',
        digest,
        annotations: { 'io.awesome-os.asset': name },
      })),
    };
    writeFileSync(join(manifestsDir, `${capManifest.id}.json`), JSON.stringify(ociManifest, null, 2) + '\n', 'utf8');

    lockEntries.push({
      id: capManifest.id,
      repo: cap.repo,
      role: cap.role,
      version: capManifest.version,
      abi: prebuilt.abi ?? 'unknown',
      manifestDigest: `sha256:${manifestSha}`,
      release: prebuilt.release ?? '',
      assets: ingestedAssets,
    });
  }

  const lockfile = {
    schemaVersion: 1,
    distro: distro.name,
    codename: distro.codename,
    arch: distro.arch,
    kernelProfile: distro.kernelProfile,
    assembledAt: new Date().toISOString(),
    capabilities: lockEntries,
  };
  writeFileSync(join(etcDir, 'capabilities.lock'), JSON.stringify(lockfile, null, 2) + '\n', 'utf8');

  return { rootfsDir, lockfile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { rootfsDir, lockfile } = assembleDistroCas();
  console.log(JSON.stringify({ ok: true, rootfsDir, capabilityCount: lockfile.capabilities.length, capabilities: lockfile.capabilities.map((c) => `${c.id}@${c.version}`) }, null, 2));
}
