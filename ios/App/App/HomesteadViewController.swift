import Capacitor
import UIKit

/// The app's web view, with this app's own native pieces (HomesteadKeys, HomesteadPasskey) plugged in.
class HomesteadViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(HomesteadKeysPlugin())
        bridge?.registerPluginInstance(HomesteadPasskeyPlugin())
    }
}
