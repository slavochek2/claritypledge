import AppKit
import Darwin
import Foundation

private let initialPpid: pid_t = getppid()
private let maxStdinBytes = 32768

if initialPpid <= 1 {
    Darwin.exit(0)
}

private struct HudPayload: Decodable {
    let key: String?
    let is_approval: Bool?
    let title: String?
    let harness: String?
    let model: String?
    let session: String?
    let reason: String?
    let branch: String?
    let repo: String?
    let worktree: String?
    let cwd: String?
    let caller: String?
    let ancestry: String?
    let agent_tty: String?
}

private final class NonActivatingPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

private func readSingleLineFromStdin() -> Data? {
    var data = Data()
    data.reserveCapacity(1024)
    var byte: UInt8 = 0
    while data.count < maxStdinBytes {
        let n = Darwin.read(STDIN_FILENO, &byte, 1)
        if n == 1 {
            if byte == 0x0A { // '\n'
                return data
            }
            data.append(byte)
        } else if n == 0 {
            return nil
        } else {
            if errno == EINTR {
                continue
            }
            return nil
        }
    }
    return nil
}

private func writeReadyLine() {
    let msg: [UInt8] = Array("READY\n".utf8)
    var offset = 0
    while offset < msg.count {
        let written = msg.withUnsafeBytes { ptr -> Int in
            guard let base = ptr.baseAddress else { return -1 }
            return Darwin.write(STDOUT_FILENO, base.advanced(by: offset), msg.count - offset)
        }
        if written > 0 {
            offset += written
        } else if written < 0 && errno == EINTR {
            continue
        } else {
            break
        }
    }
}

private func makeLabel(
    _ text: String,
    font: NSFont,
    color: NSColor,
    maxLines: Int = 1,
    width: CGFloat? = nil
) -> NSTextField {
    let field = NSTextField(labelWithString: text)
    field.font = font
    field.textColor = color
    field.lineBreakMode = .byTruncatingTail
    field.maximumNumberOfLines = maxLines
    field.usesSingleLineMode = (maxLines == 1)
    field.isSelectable = false
    field.isEditable = false
    field.drawsBackground = false
    field.isBezeled = false
    if let w = width {
        field.preferredMaxLayoutWidth = w
    }
    return field
}

private func makeDivider() -> NSView {
    let line = NSView()
    line.wantsLayer = true
    line.layer?.backgroundColor = NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.12).cgColor
    line.translatesAutoresizingMaskIntoConstraints = false
    line.heightAnchor.constraint(equalToConstant: 1).isActive = true
    return line
}

private func makeKeyValueRow(
    label: String,
    value: String,
    valueColor: NSColor,
    valueFont: NSFont,
    maxLines: Int = 1,
    valueWidth: CGFloat
) -> NSStackView {
    let k = makeLabel(
        label,
        font: NSFont.systemFont(ofSize: 11, weight: .medium),
        color: NSColor(srgbRed: 0.64, green: 0.69, blue: 0.78, alpha: 1.0),
        maxLines: 1
    )
    k.translatesAutoresizingMaskIntoConstraints = false
    k.widthAnchor.constraint(equalToConstant: 66).isActive = true

    let v = makeLabel(
        value.isEmpty ? "—" : value,
        font: valueFont,
        color: valueColor,
        maxLines: maxLines,
        width: valueWidth
    )
    v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    v.setContentHuggingPriority(.defaultLow, for: .horizontal)

    let row = NSStackView(views: [k, v])
    row.orientation = .horizontal
    row.alignment = .firstBaseline
    row.spacing = 8
    row.translatesAutoresizingMaskIntoConstraints = false
    return row
}

private func nonEmpty(_ s: String?) -> String? {
    guard let trimmed = s?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
        return nil
    }
    return trimmed
}

private func buildPanel(payload: HudPayload, screen: NSScreen) -> NonActivatingPanel {
    let visible = screen.visibleFrame
    // Narrow card pinned top-right so it never sits under the centred macOS
    // keychain dialog (founder report 2026-12-11: had to drag the dialog aside).
    let cardWidth = min(CGFloat(440), max(CGFloat(320), visible.width - 32))
    let padding: CGFloat = 14
    let innerWidth = cardWidth - padding * 2
    let valueWidth = innerWidth - 74

    let isApproval = payload.is_approval ?? false
    let displayKey = isApproval ? "GATE OVERRIDE APPROVAL" : (nonEmpty(payload.key) ?? "?")

    let givenReason = nonEmpty(payload.reason).flatMap { $0 == "(no reason given)" ? nil : $0 }
    let missingReason = (givenReason == nil)
    // No stated reason: show what we can infer, clearly marked, instead of a bare dash.
    let reasonText: String = givenReason ?? {
        if let c = nonEmpty(payload.caller), c != "?" { return "NONE GIVEN — caller: \(c)" }
        return "NONE GIVEN — ask the session why before allowing"
    }()

    let repoLabel: String = {
        let repo = nonEmpty(payload.repo)
        let wt = nonEmpty(payload.worktree)
        let branch = nonEmpty(payload.branch)
        var parts: [String] = []
        if let r = repo {
            if let w = wt {
                parts.append("\(r) (\(w))")
            } else {
                parts.append(r)
            }
        } else if let w = wt {
            parts.append(w)
        }
        if let b = branch, b != "?" {
            parts.append(b)
        }
        if parts.isEmpty, let cwd = nonEmpty(payload.cwd) {
            return cwd
        }
        return parts.joined(separator: " · ")
    }()

    // The session's title is its objective: give it its own prominent line.
    let objectiveText = nonEmpty(payload.title) ?? "(untitled session)"
    let sessionLabel: String = {
        var parts: [String] = []
        if let h = nonEmpty(payload.harness) { parts.append(h) }
        if let m = nonEmpty(payload.model) { parts.append(m) }
        if let s = nonEmpty(payload.session), !parts.contains(s) { parts.append(s) }
        if let t = nonEmpty(payload.agent_tty) { parts.append(t) }
        return parts.joined(separator: " · ")
    }()

    let ancestryText = nonEmpty(payload.ancestry) ?? "?"
    let callerText = nonEmpty(payload.caller) ?? "?"

    // Banner row: advisory badge + prominent key name
    let badgeContainer = NSView()
    badgeContainer.wantsLayer = true
    badgeContainer.layer?.backgroundColor = NSColor(srgbRed: 0.22, green: 0.28, blue: 0.39, alpha: 0.95).cgColor
    badgeContainer.layer?.cornerRadius = 5
    badgeContainer.translatesAutoresizingMaskIntoConstraints = false

    let badgeLabel = makeLabel(
        "Request context (advisory)",
        font: NSFont.systemFont(ofSize: 10.5, weight: .semibold),
        color: NSColor(srgbRed: 0.85, green: 0.91, blue: 1.0, alpha: 1.0),
        maxLines: 1
    )
    badgeLabel.translatesAutoresizingMaskIntoConstraints = false
    badgeContainer.addSubview(badgeLabel)
    NSLayoutConstraint.activate([
        badgeLabel.leadingAnchor.constraint(equalTo: badgeContainer.leadingAnchor, constant: 7),
        badgeLabel.trailingAnchor.constraint(equalTo: badgeContainer.trailingAnchor, constant: -7),
        badgeLabel.topAnchor.constraint(equalTo: badgeContainer.topAnchor, constant: 3),
        badgeLabel.bottomAnchor.constraint(equalTo: badgeContainer.bottomAnchor, constant: -3),
    ])

    let keyLabel = makeLabel(
        displayKey,
        font: NSFont.monospacedSystemFont(ofSize: 15, weight: .bold),
        color: NSColor.white,
        maxLines: 1,
        width: innerWidth
    )

    let reminderLabel = makeLabel(
        "Allow (never Always Allow) only if you expect this request.",
        font: NSFont.systemFont(ofSize: 11, weight: .regular),
        color: NSColor(srgbRed: 0.95, green: 0.84, blue: 0.56, alpha: 1.0),
        maxLines: 2,
        width: innerWidth
    )

    let procHeader = makeLabel(
        "PROCESS / REPO (collected by keychain.py)",
        font: NSFont.systemFont(ofSize: 10, weight: .bold),
        color: NSColor(srgbRed: 0.52, green: 0.78, blue: 0.95, alpha: 1.0),
        maxLines: 1,
        width: innerWidth
    )
    let rowAncestry = makeKeyValueRow(
        label: "Ancestry",
        value: ancestryText,
        valueColor: NSColor(srgbRed: 0.93, green: 0.95, blue: 0.98, alpha: 1.0),
        valueFont: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular),
        maxLines: 1,
        valueWidth: valueWidth
    )
    let rowRepo = makeKeyValueRow(
        label: "Repo",
        value: repoLabel,
        valueColor: NSColor(srgbRed: 0.93, green: 0.95, blue: 0.98, alpha: 1.0),
        valueFont: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular),
        maxLines: 1,
        valueWidth: valueWidth
    )
    let rowCaller = makeKeyValueRow(
        label: "Caller",
        value: callerText,
        valueColor: NSColor(srgbRed: 0.93, green: 0.95, blue: 0.98, alpha: 1.0),
        valueFont: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular),
        maxLines: 1,
        valueWidth: valueWidth
    )

    let claimedHeader = makeLabel(
        "CLAIMED (session / caller)",
        font: NSFont.systemFont(ofSize: 10, weight: .bold),
        color: NSColor(srgbRed: 0.96, green: 0.76, blue: 0.45, alpha: 1.0),
        maxLines: 1,
        width: innerWidth
    )
    let rowObjective = makeKeyValueRow(
        label: "Objective",
        value: objectiveText,
        valueColor: NSColor.white,
        valueFont: NSFont.systemFont(ofSize: 13, weight: .bold),
        maxLines: 2,
        valueWidth: valueWidth
    )
    let rowSession = makeKeyValueRow(
        label: "Session",
        value: sessionLabel,
        valueColor: NSColor(srgbRed: 0.95, green: 0.96, blue: 0.99, alpha: 1.0),
        valueFont: NSFont.systemFont(ofSize: 12, weight: .medium),
        maxLines: 1,
        valueWidth: valueWidth
    )
    let rowReason = makeKeyValueRow(
        label: "Reason",
        value: reasonText,
        valueColor: missingReason
            ? NSColor(srgbRed: 1.0, green: 0.48, blue: 0.36, alpha: 1.0)
            : NSColor(srgbRed: 0.96, green: 0.97, blue: 1.0, alpha: 1.0),
        valueFont: NSFont.systemFont(ofSize: 13, weight: .bold),
        maxLines: 3,
        valueWidth: valueWidth
    )

    let div1 = makeDivider()
    let div2 = makeDivider()

    let stack = NSStackView(views: [
        badgeContainer,
        keyLabel,
        claimedHeader,
        rowObjective,
        rowReason,
        rowSession,
        div1,
        procHeader,
        rowRepo,
        rowCaller,
        rowAncestry,
        div2,
        reminderLabel,
    ])
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 5
    stack.setCustomSpacing(6, after: badgeContainer)
    stack.setCustomSpacing(8, after: keyLabel)
    stack.setCustomSpacing(8, after: rowSession)
    stack.setCustomSpacing(6, after: div1)
    stack.setCustomSpacing(8, after: rowAncestry)
    stack.setCustomSpacing(6, after: div2)
    stack.translatesAutoresizingMaskIntoConstraints = false

    let card = NSView()
    card.wantsLayer = true
    card.layer?.backgroundColor = NSColor(srgbRed: 0.10, green: 0.11, blue: 0.14, alpha: 0.96).cgColor
    card.layer?.cornerRadius = 12
    card.layer?.borderWidth = 1.5
    card.layer?.borderColor = (missingReason
        ? NSColor(srgbRed: 0.95, green: 0.45, blue: 0.32, alpha: 0.85)
        : NSColor(srgbRed: 0.42, green: 0.56, blue: 0.78, alpha: 0.80)
    ).cgColor
    card.translatesAutoresizingMaskIntoConstraints = false
    card.addSubview(stack)

    NSLayoutConstraint.activate([
        card.widthAnchor.constraint(equalToConstant: cardWidth),
        stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: padding),
        stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -padding),
        stack.topAnchor.constraint(equalTo: card.topAnchor, constant: padding),
        stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -padding),
        div1.widthAnchor.constraint(equalToConstant: innerWidth),
        div2.widthAnchor.constraint(equalToConstant: innerWidth),
        rowAncestry.widthAnchor.constraint(equalToConstant: innerWidth),
        rowRepo.widthAnchor.constraint(equalToConstant: innerWidth),
        rowCaller.widthAnchor.constraint(equalToConstant: innerWidth),
        rowSession.widthAnchor.constraint(equalToConstant: innerWidth),
        rowObjective.widthAnchor.constraint(equalToConstant: innerWidth),
        reminderLabel.widthAnchor.constraint(equalToConstant: innerWidth),
        rowReason.widthAnchor.constraint(equalToConstant: innerWidth),
    ])

    card.layoutSubtreeIfNeeded()
    let maxAllowedHeight = min(CGFloat(340), max(CGFloat(150), floor(visible.height * 0.38)))
    let cardHeight = min(maxAllowedHeight, max(CGFloat(150), ceil(card.fittingSize.height)))
    let heightConstraint = card.heightAnchor.constraint(equalToConstant: cardHeight)
    heightConstraint.priority = .defaultHigh
    heightConstraint.isActive = true
    let originX = floor(visible.maxX - cardWidth - 14.0)
    let originY = floor(visible.maxY - cardHeight - 14.0)
    let frame = NSRect(x: originX, y: originY, width: cardWidth, height: cardHeight)

    let container = NSView(frame: NSRect(x: 0, y: 0, width: cardWidth, height: cardHeight))
    container.wantsLayer = true
    container.layer?.masksToBounds = true
    container.layer?.cornerRadius = 12
    container.addSubview(card)
    NSLayoutConstraint.activate([
        card.leadingAnchor.constraint(equalTo: container.leadingAnchor),
        card.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        card.topAnchor.constraint(equalTo: container.topAnchor),
    ])
    let bottomConstraint = card.bottomAnchor.constraint(equalTo: container.bottomAnchor)
    bottomConstraint.priority = .defaultHigh
    bottomConstraint.isActive = true

    let panel = NonActivatingPanel(
        contentRect: frame,
        styleMask: [.borderless, .nonactivatingPanel],
        backing: .buffered,
        defer: false
    )
    // Set isFloatingPanel BEFORE level: in AppKit, isFloatingPanel = true
    // resets panel.level back to .floating (layer 3), which SecurityAgent can occlude.
    panel.isFloatingPanel = true
    panel.level = .popUpMenu
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.becomesKeyOnlyIfNeeded = true
    panel.hidesOnDeactivate = false
    panel.worksWhenModal = true
    panel.canHide = false
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.isMovableByWindowBackground = false
    panel.contentView = container
    panel.setFrame(frame, display: true)
    return panel
}

// Keep strong references to dispatch sources and panel for the app lifetime.
private var activePanel: NonActivatingPanel?
private var keepAliveSources: [Any] = []

private func shutdown() {
    activePanel?.orderOut(nil)
    Darwin.exit(0)
}

// 1. Read single-line JSON payload from stdin before touching AppKit.
guard let lineData = readSingleLineFromStdin(),
      let payload = try? JSONDecoder().decode(HudPayload.self, from: lineData) else {
    Darwin.exit(1)
}

// 2. Configure AppKit as accessory BEFORE creating any window.
let app = NSApplication.shared
app.setActivationPolicy(.accessory)

guard let screen = NSScreen.main ?? NSScreen.screens.first else {
    Darwin.exit(2)
}

// 3. Build and order panel front without stealing focus.
private let panel = buildPanel(payload: payload, screen: screen)
activePanel = panel
panel.orderFrontRegardless()

// 4. Switch stdin to non-blocking and watch for EOF (parent close or SIGKILL).
let curFlags = fcntl(STDIN_FILENO, F_GETFL)
if curFlags >= 0 {
    _ = fcntl(STDIN_FILENO, F_SETFL, curFlags | O_NONBLOCK)
}

let stdinSource = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
stdinSource.setEventHandler {
    var buf = [UInt8](repeating: 0, count: 256)
    while true {
        let n = Darwin.read(STDIN_FILENO, &buf, buf.count)
        if n == 0 {
            shutdown()
        } else if n < 0 {
            if errno == EAGAIN || errno == EWOULDBLOCK {
                return
            }
            if errno == EINTR {
                continue
            }
            shutdown()
        }
    }
}
stdinSource.resume()
keepAliveSources.append(stdinSource)

// 5. Watch parent PID every 250ms in case stdin FD was somehow inherited.
let ppidTimer = DispatchSource.makeTimerSource(queue: .main)
ppidTimer.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250))
ppidTimer.setEventHandler {
    if getppid() != initialPpid {
        shutdown()
    }
}
ppidTimer.resume()
keepAliveSources.append(ppidTimer)

// 6. Handle SIGTERM / SIGINT cleanly.
for sig in [SIGTERM, SIGINT] {
    Darwin.signal(sig, SIG_IGN)
    let sigSource = DispatchSource.makeSignalSource(signal: sig, queue: .main)
    sigSource.setEventHandler {
        shutdown()
    }
    sigSource.resume()
    keepAliveSources.append(sigSource)
}

// 7. Signal readiness to keychain.py ONLY after panel is front and watchdogs are armed.
writeReadyLine()

app.run()
