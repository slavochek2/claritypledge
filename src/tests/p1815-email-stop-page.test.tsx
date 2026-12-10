import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { EmailStopPage } from "@/app/pages/email-stop-page";
import * as svc from "@/app/data/email-preferences-service";

vi.mock("@/app/data/email-preferences-service");
const authState = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/auth", () => ({ useAuth: () => authState }));
const mocked = vi.mocked(svc);

const DESCRIPTION: svc.StopDescription = {
  preferences: [
    { key: "messages", stopped: false },
    { key: "event_reminders", stopped: false },
  ],
  chats: [{ id: "c1", title: "Doi Suthep hike" }],
};

const EXPIRED_TEXT = /This link has expired\./;

function renderPage(url = "/emails/stop?ticket=tok") {
  return render(<MemoryRouter initialEntries={[url]}><EmailStopPage /></MemoryRouter>);
}

describe("P1815 EmailStopPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = null;
    mocked.describeEmailStop.mockResolvedValue({ ok: true, description: DESCRIPTION });
  });

  it("takes the ticket out of the address once read, and still uses it", async () => {
    let seen = "";
    function Where() {
      seen = useLocation().search;
      return null;
    }
    render(<MemoryRouter initialEntries={["/emails/stop?ticket=tok&utm_source=email"]}><EmailStopPage /><Where /></MemoryRouter>);
    await screen.findByRole("button", { name: "Stop the checked emails" });
    expect(seen).toBe("?utm_source=email");
    expect(mocked.describeEmailStop).toHaveBeenCalledWith("tok");
    mocked.stopEmails.mockResolvedValue({ ok: true, stopped: ["messages", "event_reminders"], muted: [] });
    fireEvent.click(screen.getByRole("button", { name: "Stop the checked emails" }));
    await waitFor(() => expect(mocked.stopEmails).toHaveBeenCalledWith("tok", ["messages", "event_reminders"], []));
  });

  it("a press answered expired (spent or expired between opening and pressing) shows the expired page", async () => {
    mocked.stopEmails.mockResolvedValue({ ok: false, reason: "expired" });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Stop the checked emails" }));
    expect(await screen.findByText(EXPIRED_TEXT)).toBeInTheDocument();
  });

  it("a press that fails keeps the form and its checks, says so, and shows Stopping while in flight", async () => {
    let fail: (e: Error) => void = () => {};
    mocked.stopEmails.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    renderPage();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Event reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop the checked emails" }));
    expect(await screen.findByRole("button", { name: "Stopping…" })).toBeInTheDocument();
    fail(new Error("network"));
    expect(await screen.findByText("Something went wrong. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop the checked emails" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Event reminders" })).not.toBeChecked();
  });

  it("describes on mount and never stops until the button is pressed", async () => {
    renderPage();
    await screen.findByText("Unsubscribe or choose emails");
    await screen.findByRole("button", { name: "Stop the checked emails" });
    expect(mocked.describeEmailStop).toHaveBeenCalledWith("tok");
    expect(mocked.stopEmails).not.toHaveBeenCalled();
  });

  it("checks kinds by default and leaves chats unchecked", async () => {
    renderPage();
    expect(await screen.findByRole("checkbox", { name: "Messages" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Event reminders" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: 'Only mute "Doi Suthep hike"' })).not.toBeChecked();
    // The blog's account page lands people logged out, so the page no longer links to it.
    expect(screen.queryByRole("link", { name: "Unsubscribe from the newsletter" })).toBeNull();
    expect(screen.getByText("Sign-in links, registration confirmations and changes to your events are always sent.")).toBeInTheDocument();
  });

  it("leaves an unchecked kind out of the stop call and shows the done copy", async () => {
    mocked.stopEmails.mockResolvedValue({ ok: true, stopped: ["messages"], muted: [] });
    renderPage();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Event reminders" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop the checked emails" }));
    await waitFor(() => expect(mocked.stopEmails).toHaveBeenCalledWith("tok", ["messages"], []));
    expect(await screen.findByText(/Done\. Message emails are off\. Turn them back on in/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings#emails");
  });

  it("sends checked chats and words a chat-only stop", async () => {
    mocked.stopEmails.mockResolvedValue({ ok: true, stopped: [], muted: ["c1"] });
    renderPage();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Messages" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Event reminders" }));
    fireEvent.click(screen.getByRole("checkbox", { name: 'Only mute "Doi Suthep hike"' }));
    fireEvent.click(screen.getByRole("button", { name: "Stop the checked emails" }));
    await waitFor(() => expect(mocked.stopEmails).toHaveBeenCalledWith("tok", [], ["c1"]));
    expect(await screen.findByText(/Done\. That chat is muted\. Unmute it in/)).toBeInTheDocument();
  });

  it("with nothing checked the button stays enabled and says so, without calling stop", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Messages" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Event reminders" }));
    const button = screen.getByRole("button", { name: "Stop the checked emails" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText("Nothing is checked.")).toBeInTheDocument();
    expect(mocked.stopEmails).not.toHaveBeenCalled();
  });

  it("shows the expired copy when the link is refused", async () => {
    mocked.describeEmailStop.mockResolvedValue({ ok: false, reason: "expired" });
    renderPage();
    expect(await screen.findByText("This link has expired. Choose your emails in Settings.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to choose emails" })).toHaveAttribute(
      "href",
      "/login?redirect=/settings%23emails",
    );
  });

  it("a signed-in person on an expired link is sent to Settings, not to sign in", async () => {
    authState.user = { id: "u1" };
    mocked.describeEmailStop.mockResolvedValue({ ok: false, reason: "expired" });
    renderPage();
    expect(await screen.findByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#emails");
    expect(screen.queryByRole("link", { name: "Sign in to choose emails" })).not.toBeInTheDocument();
  });

  it("a failed describe (server or network) is not called expired: it offers a retry that describes again", async () => {
    mocked.describeEmailStop.mockRejectedValueOnce(new Error("Failed to send a request to the Edge Function"));
    renderPage();
    expect(await screen.findByText("Something went wrong. Try again.")).toBeInTheDocument();
    expect(screen.queryByText("This link has expired. Choose your emails in Settings.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Stop the checked emails" });
    expect(mocked.describeEmailStop).toHaveBeenCalledTimes(2);
    expect(mocked.stopEmails).not.toHaveBeenCalled();
  });

  it("keeps the ticket when a full page load remounts the page after it left the address, for that history entry only", async () => {
    // Measured on the dev server: on a full load the page mounts, takes the ticket out of the address, and is mounted
    // again ~250ms later with an address that no longer has it. React Router numbers each history entry (idx); a
    // replace keeps the number.
    window.history.replaceState({ usr: null, key: "first", idx: 7 }, "");
    try {
      const first = renderPage();
      await screen.findByRole("button", { name: "Stop the checked emails" });
      first.unmount();
      const again = renderPage("/emails/stop");
      expect(await screen.findByRole("button", { name: "Stop the checked emails" })).toBeInTheDocument();
      expect(mocked.describeEmailStop).toHaveBeenLastCalledWith("tok");
      again.unmount();
      window.history.replaceState({ usr: null, key: "other", idx: 8 }, "");
      renderPage("/emails/stop");
      expect(await screen.findByText(EXPIRED_TEXT)).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, "");
    }
  });

  it("shows the expired copy without calling anything when there is no ticket", async () => {
    renderPage("/emails/stop");
    expect(await screen.findByText("This link has expired. Choose your emails in Settings.")).toBeInTheDocument();
    expect(mocked.describeEmailStop).not.toHaveBeenCalled();
  });
});
