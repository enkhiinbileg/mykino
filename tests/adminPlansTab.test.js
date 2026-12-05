import React, { useState, act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mockPlans = [
  {
    id: "88c1ed37-b288-4435-beb9-d8a5753cfcbd",
    title: "1 Сар Secret",
    price: 9000,
    duration_value: 1,
    duration_unit: "months",
    features: ["Бүх 18+ Хентай"],
    is_recommended: false,
    is_nsfw: true,
    order_index: 10,
  },
  {
    id: "c442a6c3-acab-41fb-bd01-93fa7319d609",
    title: "1 Сар VIP",
    price: 6000,
    duration_value: 1,
    duration_unit: "months",
    features: ["Бүх кино"],
    is_recommended: false,
    is_nsfw: false,
    order_index: 1,
  },
];

const fetchPricingPlansMock = vi.fn();
const adminSavePricingPlanMock = vi.fn();
const adminDeletePricingPlanMock = vi.fn();

vi.mock("../src/utils/auth", () => ({
  fetchPricingPlans: (...args) => fetchPricingPlansMock(...args),
  adminSavePricingPlan: (...args) => adminSavePricingPlanMock(...args),
  adminDeletePricingPlan: (...args) => adminDeletePricingPlanMock(...args),
  isSecretPlan: (p) => Boolean(p?.is_nsfw) || /secret|18\+|nsfw/i.test(String(p?.title || "")),
}));

import AdminPlansTab from "../src/components/AdminPlansTab.jsx";

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("AdminPlansTab", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchPricingPlansMock.mockReset();
    adminSavePricingPlanMock.mockReset();
    adminDeletePricingPlanMock.mockReset();
    fetchPricingPlansMock.mockResolvedValue(mockPlans);
    adminSavePricingPlanMock.mockResolvedValue({ ok: true, plan: mockPlans[0] });
    adminDeletePricingPlanMock.mockResolvedValue({ ok: true });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("loads plans once and renders editors even when parent passes inline onPlansUpdated that triggers re-render", async () => {
    function ParentWrapper() {
      const [, setParentPlans] = useState([]);
      return React.createElement(AdminPlansTab, {
        onToast: () => {},
        onPlansUpdated: (list) => {
          if (Array.isArray(list)) setParentPlans(list);
        },
      });
    }

    await act(async () => {
      root.render(React.createElement(ParentWrapper));
    });
    await flush();
    await flush();

    // Must NOT loop!
    expect(fetchPricingPlansMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain("Багцуудыг ачааллаж байна");
    expect(container.textContent).toContain("9,000₮");
    expect(container.textContent).toContain("6,000₮");
  });

  it("allows editing a plan price and saving without re-entering loading loop", async () => {
    const onToast = vi.fn();
    let currentPlans = mockPlans.map((p) => ({ ...p }));
    fetchPricingPlansMock.mockImplementation(async () => currentPlans);
    adminSavePricingPlanMock.mockImplementation(async (draft) => {
      currentPlans = currentPlans.map((p) =>
        p.id === draft.id ? { ...p, price: Number(draft.price) } : p,
      );
      return { ok: true, plan: currentPlans[0] };
    });

    await act(async () => {
      root.render(React.createElement(AdminPlansTab, { onToast }));
    });
    await flush();

    const priceInputs = Array.from(container.querySelectorAll('input[type="number"]')).filter(
      (el) => el.getAttribute("min") === "100",
    );
    expect(priceInputs.length).toBeGreaterThanOrEqual(2);
    expect(priceInputs[0].checkValidity()).toBe(true);

    // Update price of first card (Secret 1m) to 12000
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;

    await act(async () => {
      nativeInputValueSetter.call(priceInputs[0], "12000");
      priceInputs[0].dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(priceInputs[0].checkValidity()).toBe(true);

    const saveButtons = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent.includes("Хадгалах"),
    );
    await act(async () => {
      saveButtons[0].click();
    });
    await flush();

    expect(adminSavePricingPlanMock).toHaveBeenCalledTimes(1);
    expect(adminSavePricingPlanMock.mock.calls[0][0].price).toBe("12000");
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining("12,000₮"));
    expect(fetchPricingPlansMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("12,000₮");
  });

  it("keeps create-plan price input valid for standard prices like 10000", async () => {
    await act(async () => {
      root.render(React.createElement(AdminPlansTab, { onToast: vi.fn() }));
    });
    await flush();

    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Шинэ багц нэмэх"),
    );
    await act(async () => {
      addBtn.click();
    });

    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    const formPriceInput = form.querySelector('input[type="number"][min="100"]');
    expect(formPriceInput).not.toBeNull();
    expect(formPriceInput.value).toBe("10000");
    expect(formPriceInput.checkValidity()).toBe(true);
  });
});
