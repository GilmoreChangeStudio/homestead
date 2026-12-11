import UserNotifications

/// Runs on the phone for each notification before it shows. For a locked
/// household the words arrive sealed; this opens them with the household keys
/// from the Keychain. If it can't, the plain words the server sent show instead
/// ("Something changed in your household").
class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var best: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        best = content
        if let words = NoteOpener.words(userInfo: content.userInfo, ring: { RingStore.load(fid: $0) }) {
            content.title = words.title
            content.body = words.body
        }
        contentHandler(content)
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let best { contentHandler(best) }
    }
}
