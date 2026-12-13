# tailnet-go

Userspace Tailscale for the DSH Android app, built as a gomobile AAR and loaded
by `core/tailnet`.

- `tsnet` runs a userspace WireGuard node (gVisor netstack): no root, no
  `VpnService`, no whole-device VPN.
- `socks.go` exposes a loopback SOCKS5 listener; only requests whose origin is
  in the tailnet range (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) go through it.
- `android_net.go` supplies the interface fallback Android apps need: the kernel
  denies `NETLINK_ROUTE` to app UIDs, so `net.Interfaces` fails and netmon would
  never start. The fallback synthesizes one interface from the source address of
  a UDP dial, mirroring Tailscale's own androidbin path.
- `preparePaths` must run before tsnet: Android gives apps no `TMPDIR`, `HOME`
  is unset, and cwd is `/`, so `logpolicy.LogsDir` ends up in `MkdirTemp("/tmp")`
  and panics with `no safe place found to store log state`, aborting the app.
  It points `TS_LOGS_DIR`/`TMPDIR`/`HOME` and `paths.AppSharedDir` at the private
  state dir.
- Login is interactive by default. Kotlin reads the approval URL from the
  tsnet log and shows it in settings; `AuthKey` stays an advanced option in the
  Go API (`Start(dir, hostname, authKey)`).

## Rebuilding the AAR

Toolchain used here: Go 1.27.5, JDK 21, Android SDK 36, NDK 28.2.13676358.

```sh
export PATH=/home/user/Zcode/.tooling/go/bin:/home/user/go/bin:/home/user/Zcode/.tooling/jdk-21.0.2/bin:$PATH
export ANDROID_HOME=/home/user/Zcode/.tooling/android-sdk
export ANDROID_NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358

cd android/tailnet-go
go test ./...                                  # SOCKS5 unit tests, no tailnet needed
gomobile bind -target=android/amd64,android/arm64 -androidapi 26 \
  -javapkg=dev.dsh.mobile.tailnet \
  -o ../local-maven/dev/dsh/tailnet/tailnet/1.0.0/tailnet-1.0.0.aar dsh.local/tailnet
```

The AAR is published as a local Maven module (`dev.dsh.tailnet:tailnet:1.0.0`)
so AGP can bundle it into lint models; keep the sibling `.pom` in that directory.

`android/amd64` maps to `x86_64` (emulator), `android/arm64` to real phones.
The debug APK filters to `x86_64`; release filters to `arm64-v8a`, so a single
multi-ABI AAR serves both and only the matching `.so` is packaged.

`tailscale.com` is pinned to the same pre-release the upstream `tailcat-host`
uses; `go.mod` also carries a `tool golang.org/x/mobile/cmd/gobind` directive,
required by current gomobile bind.

## State

The node's state lives in the app's private `filesDir/tailnet`. Deleting it
makes the device join again as a new machine; the app never clears it on
unpair. Only one node per app process is supported.
