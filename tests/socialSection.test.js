import { describe, expect, it, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../src/utils/auth.jsx";
import Sidebar from "../src/components/Sidebar.jsx";
import SocialPage from "../src/pages/SocialPage.jsx";
import { parseRoutePath, routeToPath } from "../src/utils/router.js";
import { FACEBOOK_PAGE_URL, SOCIAL_LINKS } from "../src/utils/socialLinks.js";

describe("Social section & Facebook integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete window.electron;
  });

  it("exposes the exact Facebook profile URL and supports /social routing", () => {
    expect(FACEBOOK_PAGE_URL).toBe(
      "https://www.facebook.com/profile.php?id=61596990104913",
    );
    expect(SOCIAL_LINKS.some((s) => s.id === "facebook" && s.url === FACEBOOK_PAGE_URL)).toBe(
      true,
    );
    expect(parseRoutePath("/social")).toEqual({ page: "social" });
    expect(routeToPath({ page: "social" })).toBe("/social");
  });

  it("shows Сошиал link in Sidebar navbar and mobile category sheet footer", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onNavigate = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(Sidebar, {
              page: "home",
              activeCategory: "all",
              onSelectCategory: vi.fn(),
              onNavigate,
              onSearch: vi.fn(),
              onOpenVip: vi.fn(),
              savedList: [],
            }),
          ),
        );
      });

      const socialBtn = Array.from(container.querySelectorAll(".kat-nav-link")).find(
        (b) => b.textContent?.trim() === "Сошиал",
      );
      expect(socialBtn).toBeTruthy();

      await act(async () => {
        socialBtn.click();
      });
      expect(onNavigate).toHaveBeenCalledWith("social");

      // Mobile category sheet footer includes direct Facebook link
      const catTab = Array.from(
        container.querySelectorAll(".kat-mobile-bottom-nav button"),
      ).find((b) => b.textContent?.includes("Ангилал"));
      await act(async () => {
        catTab.click();
      });
      const fbSheetLink = document.body.querySelector(".kat-sheet-social-fb");
      expect(fbSheetLink?.getAttribute("href")).toBe(FACEBOOK_PAGE_URL);
      expect(fbSheetLink?.getAttribute("target")).toBe("_blank");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("renders SocialPage with Facebook CTA link and delegates to Electron openExternal when present", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onBack = vi.fn();
    const onOpenSupport = vi.fn();

    try {
      await act(async () => {
        root.render(
          React.createElement(SocialPage, {
            onBack,
            onOpenSupport,
          }),
        );
      });

      expect(container.textContent).toContain("Сошиал");
      expect(container.textContent).toContain("Facebook");
      const fbAnchor = container.querySelector(".kat-social-primary-btn");
      expect(fbAnchor).toBeTruthy();
      expect(fbAnchor.getAttribute("href")).toBe(FACEBOOK_PAGE_URL);
      expect(fbAnchor.getAttribute("target")).toBe("_blank");
      expect(fbAnchor.getAttribute("rel")).toContain("noopener");

      // Electron openExternal fallback
      const openExternal = vi.fn();
      window.electron = { openExternal };
      await act(async () => {
        fbAnchor.click();
      });
      expect(openExternal).toHaveBeenCalledWith(FACEBOOK_PAGE_URL);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
