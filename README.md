# Awesome-OS Distribution (`@awesome-os/distro`)

Bootable & installable Linux-kernel distribution assembling **Awesome-OS Native Capabilities** into an immutable **OCI-CAS** rootfs, hybrid **UEFI Live ISO** (`awesome-os-live.iso`), and A/B atomic generations.

## Composed Upstream Capabilities
- [`awesome-os/buildchain`](https://github.com/awesome-os/buildchain) — Clang + LLD cross-toolchain & SemVer-Triplet manifest engine
- [`awesome-os/ttfx-bootloader`](https://github.com/awesome-os/ttfx-bootloader) — Freestanding UEFI GOP bootloader (`BOOTX64.EFI` / `BOOTAA64.EFI`)
- [`awesome-os/kernel-linux`](https://github.com/awesome-os/kernel-linux) — Official Arch `linux` mainline & `linux-lts` kernel (`vmlinuz-linux` with EFISTUB, DRM/KMS, `io_uring`, `overlayfs`, `erofs`, VirtIO)
- `installer/` (`io.github.awesome-os.installer`) — Lease-gated GPT partitioner, `/cas/` copier, and UEFI NVRAM installer capability

## Quick Start

```powershell
# Assemble local OCI-CAS rootfs & capabilities.lock
npm run assemble

# Sync SemVer-Triplet manifests
npm run build:prebuilt

# Run tests (including safe dry-run installer verification)
npm test
```

## License

Copyright 2027 AwesomeOs contributors — Licensed under the **Apache License 2.0** (`LICENSE`).
