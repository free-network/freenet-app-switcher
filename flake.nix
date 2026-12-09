{
  description = "Freenet App Switcher: browser extension + e2e test environment";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      # ponytail: Linux only; nixpkgs' Playwright browser bundle is Linux-first.
      # On other OSes use `npx playwright install` and a freenet binary on PATH.
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system} system);

      # Prebuilt static (musl) release binary from freenet.org's GitHub releases.
      # Hashes come from the release's SHA256SUMS.txt. Bump all three together.
      freenetVersion = "0.2.174";
      freenetHashes = {
        x86_64-linux = "01a1e22525a3e98fc25d40d48c5eac14c3277f4e3bf53d3ede8fe0228d1b3238";
        aarch64-linux = "3c0bcd2de0cc6e4dec0de6400c20f7694144ff27ac08da8c53cdbe64c235b807";
      };
      freenetFor =
        pkgs: system:
        let
          arch = builtins.head (builtins.split "-" system);
        in
        pkgs.stdenvNoCC.mkDerivation {
          pname = "freenet-bin";
          version = freenetVersion;
          src = pkgs.fetchurl {
            url = "https://github.com/freenet/freenet-core/releases/download/v${freenetVersion}/freenet-${arch}-unknown-linux-musl.tar.gz";
            sha256 = freenetHashes.${system};
          };
          sourceRoot = ".";
          installPhase = "install -Dm755 freenet $out/bin/freenet";
          doInstallCheck = true;
          installCheckPhase = "$out/bin/freenet --version | grep -F ${freenetVersion}";
          meta.mainProgram = "freenet";
        };
    in
    {
      packages = forAll (pkgs: system: { freenet = freenetFor pkgs system; });

      devShells = forAll (
        pkgs: system: {
          default = pkgs.mkShell {
            packages = [
              pkgs.nodejs
              pkgs.web-ext
              (freenetFor pkgs system)
            ];
            # Browsers matching the pinned @playwright/test (package.json must
            # use exactly this version; playwright.config.mjs checks it).
            PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
            PLAYWRIGHT_NIX_VERSION = pkgs.playwright-driver.version;
          };
        }
      );
    };
}
