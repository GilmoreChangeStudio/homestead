import CryptoKit
import Foundation

/// Opens a locked household's sealed notification notes and words them.
///
/// This is the iPhone app's copy of openSealed() and composeOpened() in
/// public/sw.js (the web app's notification handler). The two must agree:
/// CI checks this file against tests/fixtures/sealed-notes.json, which the
/// web tests make from public/sw.js.
public struct OpenedNote: Equatable {
    public let type: String
    public let kind: String
    public let name: String
    public let who: String
}

public enum NoteOpener {
    static let verbs: [String: String] = [
        "groceries:added": "added to groceries",
        "groceries:got": "picked up",
        "todos:added": "added a to-do",
        "todos:done": "finished",
        "meals:planned": "planned dinner",
        "events:added": "added to Coming up",
        "notes:added": "left a note",
    ]
    static let emoji: [String: String] = ["groceries": "🛒", "todos": "✅", "meals": "🍽️", "events": "📅", "notes": "📝"]

    private static func text(_ v: Any?) -> String {
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return ""
    }

    /// One note: AES-GCM with the household key named in it; 12-byte nonce first, 16-byte tag last.
    public static func open(ring: Data, fid: String, note: [String: Any]) -> OpenedNote? {
        guard let ringObj = try? JSONSerialization.jsonObject(with: ring) as? [String: Any],
              let keys = ringObj["keys"] as? [String: Any],
              let k = note["k"] as? String,
              let raw = keys[k] as? String, let keyData = Data(base64Encoded: raw),
              let e = note["e"] as? String, let sealed = Data(base64Encoded: e), sealed.count > 28 else { return nil }
        do {
            let bytes = [UInt8](sealed)
            let nonce = try AES.GCM.Nonce(data: Data(bytes[0..<12]))
            let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: Data(bytes[12..<(bytes.count - 16)]), tag: Data(bytes[(bytes.count - 16)...]))
            let plain = try AES.GCM.open(box, using: SymmetricKey(data: keyData), authenticating: Data("note:\(fid):\(k)".utf8))
            guard let body = try JSONSerialization.jsonObject(with: plain) as? [String: Any] else { return nil }
            return OpenedNote(type: text(note["t"]), kind: text(note["kind"]), name: text(body["name"]), who: text(body["who"]))
        } catch {
            return nil
        }
    }

    static func clip(_ s: String, _ n: Int = 40) -> String {
        guard s.count > n else { return s }
        var cut = String(s.prefix(n - 1))
        while let last = cut.last, last.isWhitespace { cut.removeLast() }
        return cut + "…"
    }

    static func cap(_ s: String) -> String {
        guard let first = s.first else { return s }
        return String(first).uppercased() + s.dropFirst()
    }

    static func list(_ names: [String], max: Int = 3) -> String {
        var seen = Set<String>()
        let uniq = names.filter { !$0.isEmpty && seen.insert($0).inserted }
        if uniq.count <= max {
            if uniq.count > 1 { return uniq.dropLast().joined(separator: ", ") + " and " + uniq[uniq.count - 1] }
            return uniq.first ?? ""
        }
        return uniq.prefix(max).joined(separator: ", ") + " and \(uniq.count - max) more"
    }

    /// The same words as composeOpened() in public/sw.js.
    public static func compose(_ notes: [OpenedNote], more: Int = 0) -> (title: String, body: String)? {
        // A reminder always comes on its own.
        if notes.count == 1, notes[0].kind == "due" {
            guard !notes[0].name.isEmpty else { return nil }
            return (title: "Reminder", body: clip(notes[0].name, 160))
        }
        var order: [String] = []
        var groups: [String: [String]] = [:]
        var types: [String: String] = [:]
        var who: [String] = []
        for n in notes {
            let key = "\(n.type):\(n.kind)"
            guard verbs[key] != nil, !n.name.isEmpty else { continue }
            if groups[key] == nil { order.append(key); groups[key] = [] }
            groups[key]!.append(clip(n.name))
            types[key] = n.type
            who.append(n.who.isEmpty ? "Someone" : n.who)
        }
        guard !order.isEmpty else { return nil }
        let people = list(who, max: 2)
        let tail = more > 0 ? "\n…and \(more) more" : ""
        if order.count == 1 {
            let key = order[0]
            let v = verbs[key]!
            let verb = v == "added a to-do" && groups[key]!.count > 1 ? "added to-dos" : v
            return ("\(people) \(verb)", cap(list(groups[key]!)) + tail)
        }
        let lines = order.map { "\(emoji[types[$0]!] ?? "") \(cap(list(groups[$0]!)))" }
        return ("\(people) updated the household", lines.joined(separator: "\n") + tail)
    }

    /// Everything the extension does with one push: open what it can, word it.
    public static func words(userInfo: [AnyHashable: Any], ring: (String) -> Data?) -> (title: String, body: String)? {
        guard let fid = userInfo["fid"] as? String, let notes = userInfo["notes"] as? [[String: Any]], let keys = ring(fid) else { return nil }
        let more = (userInfo["more"] as? NSNumber)?.intValue ?? 0
        return compose(notes.compactMap { open(ring: keys, fid: fid, note: $0) }, more: more)
    }
}
