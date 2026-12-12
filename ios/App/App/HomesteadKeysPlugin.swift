import Capacitor
import Foundation

/// Lets the web app hand its household keys to the Keychain, so notifications
/// can be opened when the app isn't running. See src/lib/nativePush.ts.
@objc(HomesteadKeysPlugin)
public class HomesteadKeysPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HomesteadKeysPlugin"
    public let jsName = "HomesteadKeys"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveRing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearRings", returnType: CAPPluginReturnPromise),
    ]

    @objc func saveRing(_ call: CAPPluginCall) {
        guard let fid = call.getString("fid"), !fid.isEmpty, fid.count < 200,
              let ring = call.getString("ring"), let data = ring.data(using: .utf8), data.count < 64_000 else {
            call.reject("Missing household keys")
            return
        }
        if RingStore.save(fid: fid, ring: data) { call.resolve() } else { call.reject("Couldn't save to the Keychain") }
    }

    @objc func clearRings(_ call: CAPPluginCall) {
        RingStore.clear()
        call.resolve()
    }
}
