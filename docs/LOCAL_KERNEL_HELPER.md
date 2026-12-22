# Local supervisor kernel helper (Stage 1)

This document describes the source-controlled Linux helper and its Node build manager. It is not connected to the active Node supervisor or local service state.

## Interface

`scripts/local-kernel.c` implements only these operations:

| Operation | Effect |
|---|---|
| `signal PID 15` | Opens a pidfd and sends SIGTERM through that descriptor. Other signals are refused. |
| `gate [--pidfd PID:FD ...] -- EXEC ARG...` | Opens designated pidfds before waiting for exactly one `1` byte on stdin, maps them to fixed descriptors, then calls `execv`. EOF or any other byte exits without executing the target. |
| `lock DIRECTORY` | Opens a directory without following a symlink, takes a nonblocking exclusive `flock`, and holds it until stdin closes. |
| `xattr-get PATH` | Reads only `user.salonsathi` using a no-follow operation. |
| `xattr-create PATH VALUE` | Creates only `user.salonsathi` with `XATTR_CREATE`, never replacing an existing stamp. |
| `xattr-set PATH VALUE` | Updates only `user.salonsathi`. |
| `rename-noreplace FROM TO` | Calls `renameat2` with `RENAME_NOREPLACE`; it has no rename fallback. |

The helper does not select service commands or interpret supervisor configuration. The future Node supervisor remains responsible for those decisions.

## Build and artifact lifecycle

`scripts/local-kernel.cjs` uses only `/usr/bin/cc`, invoked with `spawn()` and a fixed argument array (`shell: false`). It accepts only recognized GCC/Clang-style version output resolving under `/usr/bin`. There are no downloads or PATH-discovered executables.

The caller supplies a checkout root and private tool directory. The manager requires the tool directory to be inside the checkout and owned by the current user with mode `0700`. It builds in a `0700` temporary subdirectory, applies fixed PIE/stack-protection/format-security flags, validates the little-endian ELF machine for the current architecture, and verifies source stability during compilation. The executable is mode `0700`; the manifest is mode `0600` and records source digest, compiler path/resolved path/version, flags, platform, architecture and artifact digest.

Publication uses exclusive hard links in the same filesystem. Existing destinations are never replaced. The artifact is linked first and the manifest last; consumers must require both and validate them. A crash between the two leaves an incomplete artifact that fails closed and requires explicit review/cleanup; the manager does not overwrite or silently repair it. The artifact is generated from tracked source and is never downloaded or accepted from another location.

The digests detect accidental corruption and mismatched builds. They do not defend against a malicious process with the same account that can rewrite both artifact and manifest. The current API does not yet persist to `.local/salonsathi`; Stage 1 tests use temporary directories only.

## Compatibility and failure behavior

Supported targets are Linux x86_64 and aarch64, little-endian ELF, glibc, a recognized system GCC or Clang at `/usr/bin/cc`, and kernels with `pidfd_open`/`pidfd_send_signal` (Linux 5.3 or newer; `pidfd_open` first appeared in 5.3). The filesystem must support user xattrs and `renameat2(RENAME_NOREPLACE)`. Each operation returns failure when unsupported. There is no PID-only signal, ordinary rename, alternate xattr file, or external executable fallback. [Ubuntu `pidfd_open(2)` manual](https://manpages.ubuntu.com/manpages/noble/man2/pidfd_open.2.html)

Missing compiler/helper, corrupt artifact, incompatible architecture, incorrect permissions, missing syscalls, unsupported xattrs, or unsupported rename flags block the operation. Existing records and data must remain untouched for manual review.

## Security assumptions and limitations

- The checkout and helper source are trusted and owned by the invoking account.
- A same-UID attacker can modify the source and artifacts; the digest manifest is integrity checking, not a signature or privilege boundary.
- The helper is not setuid and never elevates privileges.
- The launch gate consumes only a one-byte release token and fixed descriptor mappings. The future supervisor must create and durably publish the ownership record before sending that byte.
- pidfds prevent PID-reuse signaling races. The helper still relies on the Node supervisor to verify process identity before requesting a signal.
- `renameat2(RENAME_NOREPLACE)` depends on filesystem support. Failure is final for that operation.
- Stage 1 does not integrate the helper with the supervisor, service commands, or `.local` state.

## Offline tests

With Node 24 and `/usr/bin/cc` available, run:

```sh
node --test scripts/test-local-kernel.cjs
```

Tests compile only into temporary directories and use temporary files/directories and synthetic Node children. They do not invoke the local supervisor, inspect `.local/salonsathi`, connect to databases, or start project services.
