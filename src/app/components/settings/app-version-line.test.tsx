import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __resetStoreAppForTests, refreshStoreAppVersion } from "@/lib/store-app";
import { AppVersionLine } from "./app-version-line";

type W = { Capacitor?: unknown };

function reset() {
  sessionStorage.clear();
  delete (window as unknown as W).Capacitor;
  __resetStoreAppForTests();
}

function insideApp(version: unknown) {
  (window as unknown as W).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { StoreShell: { getInfo: async () => ({ version }) } },
  };
}

describe("AppVersionLine", () => {
  beforeEach(reset);
  afterEach(reset);

  it("shows nothing on the website", () => {
    const { container } = render(<AppVersionLine />);
    expect(container).toBeEmptyDOMElement();
  });

  it("appears once the Android app has named its version, and can be selected", async () => {
    insideApp("1.6");
    const { container } = render(<AppVersionLine />);
    expect(container).toBeEmptyDOMElement();
    await act(async () => { await refreshStoreAppVersion(); });
    expect(screen.getByText("ClarityPledge for Android 1.6")).toHaveClass("select-text");
  });

  it("shows nothing when the app gives no usable version", async () => {
    insideApp(undefined);
    const { container } = render(<AppVersionLine />);
    await act(async () => { await refreshStoreAppVersion(); });
    expect(container).toBeEmptyDOMElement();
  });
});
