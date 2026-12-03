import { describe, it, expect, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  IFRAME_POPUP_SHIELD_SANDBOX,
  ADGUARD_DNS_HOST,
  BRAVE_DOWNLOAD_URL,
  getPopupShieldMode,
  setPopupShieldMode,
  resolveIframeSandbox,
  detectAdShieldPlatform,
} from "../src/utils/adShield";
import { sourceSupportsSandbox, SANDBOX_RECOMMENDED_SOURCE } from "../src/utils/api";
import WebAdBlockBanner, { ADBLOCK_EXTENSION_URL } from "../src/components/WebAdBlockBanner";
import BlockedStatsModal from "../src/components/BlockedStatsModal";
import { storage, STORAGE_KEYS } from "../src/utils/storage";

describe("Smart Popup Shield (iframe sandbox) & cross-platform ad protection", () => {
  beforeEach(() => {
    storage.remove(STORAGE_KEYS.POPUP_SHIELD_MODE);
    storage.remove(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED);
  });

  it("applies popup-blocking sandbox selectively in auto mode and universally in strict mode", () => {
    expect(sourceSupportsSandbox("vidfast")).toBe(true);
    expect(sourceSupportsSandbox("vidsrc")).toBe(true);
    expect(sourceSupportsSandbox("vidrift")).toBe(false);
    expect(SANDBOX_RECOMMENDED_SOURCE).toBe("vidfast");

    // Auto mode: protects sandbox-friendly sources & custom iframes, skips anti-sandbox vidrift
    expect(
      resolveIframeSandbox({ mode: "auto", sourceId: "vidfast" }),
    ).toBe(IFRAME_POPUP_SHIELD_SANDBOX);
    expect(
      resolveIframeSandbox({ mode: "auto", sourceId: "vidsrc" }),
    ).toBe(IFRAME_POPUP_SHIELD_SANDBOX);
    expect(
      resolveIframeSandbox({ mode: "auto", sourceId: "vidrift" }),
    ).toBeUndefined();
    expect(
      resolveIframeSandbox({ mode: "auto", sourceId: "vidrift", usingCustomVideo: true }),
    ).toBe(IFRAME_POPUP_SHIELD_SANDBOX);

    // Strict mode: protects every web embed iframe
    expect(
      resolveIframeSandbox({ mode: "strict", sourceId: "vidrift" }),
    ).toBe(IFRAME_POPUP_SHIELD_SANDBOX);

    // Off mode / Electron / NativeHlsPlayer: never sets sandbox
    expect(
      resolveIframeSandbox({ mode: "off", sourceId: "vidfast" }),
    ).toBeUndefined();
    expect(
      resolveIframeSandbox({ mode: "strict", sourceId: "vidfast", isElectron: true }),
    ).toBeUndefined();
    expect(
      resolveIframeSandbox({ mode: "strict", sourceId: "vidfast", usingNativeHls: true }),
    ).toBeUndefined();

    // Ensure allow-popups and allow-top-navigation are NEVER included in sandbox string
    expect(IFRAME_POPUP_SHIELD_SANDBOX).not.toContain("allow-popups");
    expect(IFRAME_POPUP_SHIELD_SANDBOX).not.toContain("allow-top-navigation");
  });

  it("persists popup shield mode in storage and detects mobile/desktop platforms accurately", () => {
    expect(getPopupShieldMode()).toBe("auto");
    setPopupShieldMode("strict");
    expect(getPopupShieldMode()).toBe("strict");
    setPopupShieldMode("off");
    expect(getPopupShieldMode()).toBe("off");
    setPopupShieldMode("invalid_value");
    expect(getPopupShieldMode()).toBe("auto");

    expect(
      detectAdShieldPlatform(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0",
      ),
    ).toBe("android");
    expect(
      detectAdShieldPlatform(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15",
      ),
    ).toBe("ios");
    expect(
      detectAdShieldPlatform(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0",
      ),
    ).toBe("desktop");
  });

  it("renders platform-tailored guidance in WebAdBlockBanner and BlockedStatsModal", () => {
    const androidBanner = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        platform: "android",
        sandboxActive: false,
        canSwitchToSafeServer: true,
        onSwitchToSafeServer: () => {},
      }),
    );
    expect(androidBanner).toContain(ADGUARD_DNS_HOST);
    expect(androidBanner).toContain("Popup-гүй сервер");

    const iosBanner = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        platform: "ios",
        sandboxActive: true,
      }),
    );
    expect(iosBanner).toContain("Popup хаагч идэвхтэй");
    expect(iosBanner).toContain(BRAVE_DOWNLOAD_URL);

    const desktopModal = renderToStaticMarkup(
      React.createElement(BlockedStatsModal, {
        isElectron: false,
        initialPlatform: "desktop",
        sandboxActive: true,
        onClose: () => {},
      }),
    );
    expect(desktopModal).toContain(ADBLOCK_EXTENSION_URL);
    expect(desktopModal).toContain("Тоглуулагчийн Popup Хаагч (Sandbox)");

    const androidModal = renderToStaticMarkup(
      React.createElement(BlockedStatsModal, {
        isElectron: false,
        initialPlatform: "android",
        onClose: () => {},
      }),
    );
    expect(androidModal).toContain(ADGUARD_DNS_HOST);
    expect(androidModal).toContain("Private DNS");
  });
});
