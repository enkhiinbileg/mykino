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
import WebAdBlockBanner, { ADBLOCK_EXTENSION_URL } from "../src/components/WebAdBlockBanner";
import BlockedStatsModal from "../src/components/BlockedStatsModal";
import { storage, STORAGE_KEYS } from "../src/utils/storage";

describe("Opt-in Sandbox Shield & cross-platform ad protection", () => {
  beforeEach(() => {
    storage.remove(STORAGE_KEYS.POPUP_SHIELD_MODE);
    storage.remove(STORAGE_KEYS.ADBLOCK_HINT_DISMISSED);
  });

  it("defaults to off so anti-sandbox embeds never break, and supports custom/strict opt-in", () => {
    // Default (off) and legacy "auto" both resolve to undefined (no sandbox)
    expect(resolveIframeSandbox({ mode: "off" })).toBeUndefined();
    expect(resolveIframeSandbox({ mode: "auto" })).toBeUndefined();

    // Custom mode only sandboxes custom embed iframes
    expect(
      resolveIframeSandbox({ mode: "custom", usingCustomVideo: false }),
    ).toBeUndefined();
    expect(
      resolveIframeSandbox({ mode: "custom", usingCustomVideo: true }),
    ).toBe(IFRAME_POPUP_SHIELD_SANDBOX);

    // Strict opt-in sandboxes all web embeds, never Electron or NativeHlsPlayer
    expect(resolveIframeSandbox({ mode: "strict" })).toBe(
      IFRAME_POPUP_SHIELD_SANDBOX,
    );
    expect(
      resolveIframeSandbox({ mode: "strict", isElectron: true }),
    ).toBeUndefined();
    expect(
      resolveIframeSandbox({ mode: "strict", usingNativeHls: true }),
    ).toBeUndefined();

    // Ensure allow-popups and allow-top-navigation are NEVER included
    expect(IFRAME_POPUP_SHIELD_SANDBOX).not.toContain("allow-popups");
    expect(IFRAME_POPUP_SHIELD_SANDBOX).not.toContain("allow-top-navigation");
  });

  it("persists popup shield mode in storage and detects mobile/desktop platforms accurately", () => {
    expect(getPopupShieldMode()).toBe("off");
    setPopupShieldMode("custom");
    expect(getPopupShieldMode()).toBe("custom");
    setPopupShieldMode("strict");
    expect(getPopupShieldMode()).toBe("strict");
    setPopupShieldMode("auto");
    expect(getPopupShieldMode()).toBe("off");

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

  it("renders platform-tailored guidance and 1-click Sandbox disable button when active", () => {
    const androidBanner = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        platform: "android",
        sandboxActive: false,
      }),
    );
    expect(androidBanner).toContain(ADGUARD_DNS_HOST);

    const shieldedBanner = renderToStaticMarkup(
      React.createElement(WebAdBlockBanner, {
        platform: "ios",
        sandboxActive: true,
      }),
    );
    expect(shieldedBanner).toContain("Sandbox унтраах");
    expect(shieldedBanner).toContain(BRAVE_DOWNLOAD_URL);

    const desktopModal = renderToStaticMarkup(
      React.createElement(BlockedStatsModal, {
        isElectron: false,
        initialPlatform: "desktop",
        sandboxActive: false,
        onClose: () => {},
      }),
    );
    expect(desktopModal).toContain(ADBLOCK_EXTENSION_URL);
    expect(desktopModal).toContain("Тоглуулагчийн Sandbox горим");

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
