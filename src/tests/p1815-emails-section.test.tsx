import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { EmailsSection } from "@/app/components/settings/emails-section";
import * as svc from "@/app/data/email-preferences-service";
import * as chat from "@/app/data/chat-service";
import { toast } from "sonner";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";
import { i18n } from "@/i18n/i18n";

vi.mock("@/app/data/email-preferences-service");
vi.mock("@/app/data/chat-service");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mocked = vi.mocked(svc);

function setup(stopped: svc.EmailPreference[] = [], muted: string[] = [], newsletter: svc.NewsletterStatus | Error = { member: false }, chats: Awaited<ReturnType<typeof chat.getMyChats>> = [
  { conversationId: "c1", kind: "event", event: { id: "e", slug: "s", title: "Doi Suthep hike", datetime: "" } } as never,
]) {
  if (newsletter instanceof Error) mocked.getNewsletterStatus.mockRejectedValueOnce(newsletter);
  else mocked.getNewsletterStatus.mockResolvedValue(newsletter);
  mocked.setNewsletterSubscribed.mockImplementation(async (on) => ({ member: true, subscribed: on }));
  mocked.getStoppedEmailKinds.mockResolvedValue(stopped);
  mocked.getMutedChats.mockResolvedValue(muted.map((conversationId) => ({ conversationId })));
  mocked.setEmailPreference.mockResolvedValue();
  mocked.unmuteChat.mockResolvedValue();
  vi.mocked(chat.getMyChats).mockResolvedValue(chats);
  return render(<MemoryRouter><EmailsSection userId="u1" /></MemoryRouter>);
}

describe("P1815 EmailsSection", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders both switches on, the newsletter link, the service line and the empty muted list", async () => {
    setup();
    const messages = await screen.findByRole("switch", { name: "New messages" });
    expect(messages).toHaveAttribute("aria-checked", "true");
    expect(messages).toHaveAccessibleDescription(/you miss their call/); // P1946: the same switch stops missed-call emails
    expect(screen.getByRole("switch", { name: "Your events" })).toHaveAttribute("aria-checked", "true");
    // Founder 2026-12-10: the blog link landed logged out, so it is gone; a non-member sees no newsletter row.
    expect(screen.queryByRole("link", { name: "Change on the blog" })).not.toBeInTheDocument();
    await waitFor(() => expect(mocked.getNewsletterStatus).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Newsletter" })).not.toBeInTheDocument();
    expect(screen.getByText(/Changes and cancellations always arrive\./)).toBeInTheDocument();
    // Founder 2026-12-09: nothing a person cannot change is listed in Settings.
    expect(screen.queryByText(/are always sent/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Email notifications" })).toBeInTheDocument();
    // Founder 2026-12-09: no muted chats means no Muted chats heading and no explainer line.
    await waitFor(() => expect(mocked.getMutedChats).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Muted chats" })).not.toBeInTheDocument();
    expect(screen.queryByText(/No muted chats/)).not.toBeInTheDocument();
  });

  it("a Ghost member sees the newsletter switch and toggling it saves their own subscription", async () => {
    setup([], [], { member: true, subscribed: true });
    const sw = await screen.findByRole("switch", { name: "Newsletter" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    expect(mocked.setNewsletterSubscribed).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Newsletter" })).toHaveAttribute("aria-checked", "false"));
  });

  it("a failed newsletter save rolls back and says so", async () => {
    setup([], [], { member: true, subscribed: false });
    mocked.setNewsletterSubscribed.mockRejectedValue(new Error("x"));
    fireEvent.click(await screen.findByRole("switch", { name: "Newsletter" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("switch", { name: "Newsletter" })).toHaveAttribute("aria-checked", "false");
  });

  it("Ghost unreachable hides the newsletter row, says so with Try again, and the rest still works", async () => {
    setup([], [], new Error("down"));
    expect(await screen.findByRole("switch", { name: "New messages" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Newsletter" })).not.toBeInTheDocument();
    expect(await screen.findByText("Could not load all of your notification settings.")).toBeInTheDocument();
    mocked.getNewsletterStatus.mockResolvedValue({ member: true, subscribed: true });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("switch", { name: "Newsletter" })).toBeInTheDocument();
  });

  it("shows a stopped kind as off", async () => {
    setup(["event_reminders"]);
    expect(await screen.findByRole("switch", { name: "Your events" })).toHaveAttribute("aria-checked", "false");
  });

  it("toggling calls the service with the right args", async () => {
    setup();
    fireEvent.click(await screen.findByRole("switch", { name: "New messages" }));
    expect(mocked.setEmailPreference).toHaveBeenCalledWith("messages", false);
    await waitFor(() => expect(screen.getByRole("switch", { name: "New messages" })).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(screen.getByRole("switch", { name: "New messages" }));
    expect(mocked.setEmailPreference).toHaveBeenLastCalledWith("messages", true);
  });

  it("rolls back and shows an error when saving fails", async () => {
    setup();
    mocked.setEmailPreference.mockRejectedValue(new Error("x"));
    fireEvent.click(await screen.findByRole("switch", { name: "New messages" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("switch", { name: "New messages" })).toHaveAttribute("aria-checked", "true");
  });

  it("a failed load says so and Try again loads again", async () => {
    setup();
    mocked.getStoppedEmailKinds.mockRejectedValueOnce(new Error("offline"));
    render(<MemoryRouter><EmailsSection userId="u2" /></MemoryRouter>);
    expect(await screen.findByText("Could not load all of your notification settings.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Could not load all of your notification settings.")).not.toBeInTheDocument());
    expect(mocked.getStoppedEmailKinds).toHaveBeenLastCalledWith("u2");
  });

  it("a second tap while a save is in flight is ignored, and a failed save rolls back only its own kind", async () => {
    setup();
    let failMessages: (e: Error) => void = () => {};
    mocked.setEmailPreference.mockImplementation((key) =>
      key === "messages" ? new Promise((_, reject) => { failMessages = reject; }) : Promise.resolve());
    const messages = await screen.findByRole("switch", { name: "New messages" });
    fireEvent.click(messages);
    fireEvent.click(messages);
    expect(mocked.setEmailPreference).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("switch", { name: "Your events" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Your events" })).toHaveAttribute("aria-checked", "false"));
    failMessages(new Error("x"));
    await waitFor(() => expect(screen.getByRole("switch", { name: "New messages" })).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("switch", { name: "Your events" })).toHaveAttribute("aria-checked", "false");
  });

  it("a failed unmute puts back only that chat, even while another unmute succeeds", async () => {
    mocked.getStoppedEmailKinds.mockResolvedValue([]);
    mocked.getMutedChats.mockResolvedValue([{ conversationId: "c1" }, { conversationId: "c2" }]);
    vi.mocked(chat.getMyChats).mockResolvedValue([
      { conversationId: "c1", kind: "event", event: { id: "e", slug: "s", title: "Doi Suthep hike", datetime: "" } } as never,
      { conversationId: "c2", kind: "event", event: { id: "f", slug: "t", title: "Mae Kampong walk", datetime: "" } } as never,
    ]);
    let failC2: (e: Error) => void = () => {};
    mocked.unmuteChat.mockImplementation((_u, id) =>
      id === "c2" ? new Promise((_, reject) => { failC2 = reject; }) : Promise.resolve());
    render(<MemoryRouter><EmailsSection userId="u3" /></MemoryRouter>);
    expect(await screen.findByText("Mae Kampong walk")).toBeInTheDocument();
    const [unmuteC1, unmuteC2] = screen.getAllByRole("button", { name: "Unmute" });
    fireEvent.click(unmuteC2);
    fireEvent.click(unmuteC1);
    await waitFor(() => expect(screen.queryByText("Doi Suthep hike")).not.toBeInTheDocument());
    failC2(new Error("x"));
    expect(await screen.findByText("Mae Kampong walk")).toBeInTheDocument();
    expect(screen.queryByText("Doi Suthep hike")).not.toBeInTheDocument();
  });

  it("a muted chat without a title of its own follows a language change", async () => {
    // c1 has no event title, and c9 is not in the person's chat list: both names are the app's own words.
    setup([], ["c1", "c9"], undefined, [{ conversationId: "c1", kind: "event", event: null } as never]);
    expect(await screen.findByText("Event")).toBeInTheDocument();
    expect(screen.getByText("A chat")).toBeInTheDocument();
    try {
      act(() => i18n.loadAndActivate({ locale: "de", messages: { [generateMessageId("Event")]: ["Veranstaltung"], [generateMessageId("A chat")]: ["Ein Chat"] } }));
      expect(screen.getByText("Veranstaltung")).toBeInTheDocument();
      expect(screen.getByText("Ein Chat")).toBeInTheDocument();
    } finally {
      act(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
    }
  });

  it("lists muted chats by title and Unmute deletes the row", async () => {
    setup([], ["c1"]);
    expect(await screen.findByText("Doi Suthep hike")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(mocked.unmuteChat).toHaveBeenCalledWith("u1", "c1");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Muted chats" })).not.toBeInTheDocument());
  });
});
