// Checks the iPhone notification extension's NoteOpener.swift against
// tests/fixtures/sealed-notes.json (made by tests/native-push.test.ts from the
// web app's own wording). Run on a Mac by CI:
//   swiftc ios/App/NotificationService/NoteOpener.swift tests/swift/main.swift -o notecheck && ./notecheck tests/fixtures/sealed-notes.json
import Foundation

let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "tests/fixtures/sealed-notes.json"
guard let data = FileManager.default.contents(atPath: path),
      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let cases = root["cases"] as? [[String: Any]] else {
    print("Couldn't read \(path)")
    exit(1)
}

var failures = 0
for (i, c) in cases.enumerated() {
    let ring = try! JSONSerialization.data(withJSONObject: c["ring"]!)
    var info: [AnyHashable: Any] = ["fid": c["fid"]!, "notes": c["notes"]!]
    if let more = c["more"] { info["more"] = more }
    let got = NoteOpener.words(userInfo: info, ring: { _ in ring })
    let want = c["expected"] as? [String: String]
    let ok = got?.title == want?["title"] && got?.body == want?["body"]
    print("\(ok ? "ok  " : "FAIL") case \(i): \(got.map { "\($0.title) | \($0.body)" } ?? "nil")")
    if !ok {
        print("     wanted: \(want.map { "\($0["title"]!) | \($0["body"]!)" } ?? "nil")")
        failures += 1
    }
}
exit(failures == 0 ? 0 : 1)
