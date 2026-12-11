import Foundation
import Security

/// The household keys that open notifications, kept in the iPhone's Keychain.
///
/// The app saves them here (HomesteadKeysPlugin) whenever it gets them, and the
/// notification extension (NotificationService) reads them to open sealed
/// notes. The Keychain group is shared only between those two parts of this app.
/// "AfterFirstUnlock" lets a notification open while the phone is locked, once
/// it has been unlocked since it was turned on; "ThisDeviceOnly" keeps the keys
/// out of backups and off other devices.
enum RingStore {
    static let service = "com.gilmorechangestudio.homestead.rings"

    /// "TEAMID.com.gilmorechangestudio.homestead.shared", from the AppIdentifierPrefix in Info.plist.
    static var accessGroup: String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty, !prefix.hasPrefix("$") else { return nil }
        return prefix + "com.gilmorechangestudio.homestead.shared"
    }

    private static func query(_ account: String?) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if let account { q[kSecAttrAccount as String] = account }
        if let group = accessGroup { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    @discardableResult
    static func save(fid: String, ring: Data) -> Bool {
        SecItemDelete(query(fid) as CFDictionary)
        var q = query(fid)
        q[kSecValueData as String] = ring
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func load(fid: String) -> Data? {
        var q = query(fid)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    /// Signing out takes the keys with it.
    static func clear() {
        SecItemDelete(query(nil) as CFDictionary)
    }
}
