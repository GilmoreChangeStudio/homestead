import AuthenticationServices
import Capacitor
import CryptoKit
import UIKit

/// Face ID as the key to an account, in the iPhone app. See src/lib/passkey.ts.
///
/// The web view's own passkey support doesn't work at the app's address
/// (capacitor://localhost), so the app asks iOS directly. The passkey belongs to
/// the address in App.entitlements (webcredentials), the same one the website
/// uses, so one passkey opens both. What comes back is secret key material: it
/// goes to the web view and nowhere else.
@objc(HomesteadPasskeyPlugin)
public class HomesteadPasskeyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HomesteadPasskeyPlugin"
    public let jsName = "HomesteadPasskey"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "supported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
    ]

    /// Kept while iOS shows its sheet; the controller doesn't hold on to its delegate.
    private var running: PasskeyRequest?

    // iOS 18.0 to 18.3 could lose the secret between devices.
    @objc func supported(_ call: CAPPluginCall) {
        if #available(iOS 18.4, *) { call.resolve(["supported": true]) } else { call.resolve(["supported": false]) }
    }

    @objc func create(_ call: CAPPluginCall) {
        guard #available(iOS 18.4, *) else { return call.reject("Not supported", "NotSupportedError") }
        guard let rpId = call.getString("rpId"), let name = call.getString("name"),
              let userId = data(call, "userId"), let challenge = data(call, "challenge"), let salt = data(call, "salt") else {
            return call.reject("Missing passkey details")
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
        let request = provider.createCredentialRegistrationRequest(challenge: challenge, name: name, userID: userId)
        request.userVerificationPreference = .required
        request.excludedCredentials = ids(call, "exclude")
        request.prf = .inputValues(.init(saltInput1: salt, saltInput2: data(call, "salt2")))
        run(request, call)
    }

    @objc func get(_ call: CAPPluginCall) {
        guard #available(iOS 18.4, *) else { return call.reject("Not supported", "NotSupportedError") }
        guard let rpId = call.getString("rpId"), let challenge = data(call, "challenge"), let salt = data(call, "salt") else {
            return call.reject("Missing passkey details")
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
        let request = provider.createCredentialAssertionRequest(challenge: challenge)
        request.userVerificationPreference = .required
        request.allowedCredentials = ids(call, "allow")
        request.prf = .inputValues(.init(saltInput1: salt, saltInput2: data(call, "salt2")), perCredentialInputValues: nil)
        run(request, call)
    }

    @available(iOS 18.4, *)
    private func run(_ request: ASAuthorizationRequest, _ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.running == nil else { return call.reject("Already asking", "NotAllowedError") }
            guard let window = self.bridge?.viewController?.view.window else { return call.reject("No window to ask in") }
            let running = PasskeyRequest(window: window) { [weak self] result in
                self?.running = nil
                switch result {
                case .success(let answer): call.resolve(answer)
                case .failure(let error): call.reject(error.localizedDescription, Self.code(for: error))
                }
            }
            self.running = running
            running.start(request)
        }
    }

    /// The names browsers use, so src/lib/passkey.ts explains both the same way.
    private static func code(for error: Error) -> String {
        guard let e = error as? ASAuthorizationError else { return "UnknownError" }
        if #available(iOS 18.0, *), e.code == .matchedExcludedCredential { return "InvalidStateError" }
        switch e.code {
        case .canceled: return "NotAllowedError"
        case .notHandled, .notInteractive: return "NotSupportedError"
        default: return "UnknownError"
        }
    }

    private func data(_ call: CAPPluginCall, _ key: String) -> Data? {
        call.getString(key).flatMap { Data(base64Encoded: $0) }
    }

    private func ids(_ call: CAPPluginCall, _ key: String) -> [ASAuthorizationPlatformPublicKeyCredentialDescriptor] {
        (call.getArray(key, String.self) ?? []).compactMap(Data.init(base64URL:)).map(ASAuthorizationPlatformPublicKeyCredentialDescriptor.init(credentialID:))
    }
}

/// One question to iOS, and its answer.
private final class PasskeyRequest: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private let window: UIWindow
    private let done: (Result<[String: Any], Error>) -> Void

    init(window: UIWindow, done: @escaping (Result<[String: Any], Error>) -> Void) {
        self.window = window
        self.done = done
    }

    func start(_ request: ASAuthorizationRequest) {
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { window }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard #available(iOS 18.0, *) else { return }
        var id: Data?
        var userId: Data?
        var key: SymmetricKey?
        var key2: SymmetricKey?
        if let made = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration {
            id = made.credentialID
            key = made.prf?.first
            key2 = made.prf?.second
        } else if let used = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
            id = used.credentialID
            userId = used.userID
            key = used.prf?.first
            key2 = used.prf?.second
        }
        var answer: [String: Any] = ["id": id?.base64URL ?? ""]
        if let key { answer["prf"] = key.withUnsafeBytes { Data($0) }.base64EncodedString() }
        if let key2 { answer["prf2"] = key2.withUnsafeBytes { Data($0) }.base64EncodedString() }
        if let userId { answer["userId"] = userId.base64EncodedString() }
        done(.success(answer))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        done(.failure(error))
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    init?(base64URL: String) {
        var s = base64URL.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        s += String(repeating: "=", count: (4 - s.count % 4) % 4)
        self.init(base64Encoded: s)
    }
}
