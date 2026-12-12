import AuthenticationServices
import Capacitor

/// Opens a sign-in page in iOS's secure sign-in window and resolves with the app address it ends on.
/// Google refuses to sign people in inside an app's own web view, and eBay and Whop would otherwise
/// open Safari and leave the session there. Called from lib/phone-app.ts.
@objc(AuthSessionPlugin)
class AuthSessionPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    let identifier = "AuthSessionPlugin"
    let jsName = "AuthSession"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise)]

    private var session: ASWebAuthenticationSession?

    @objc func start(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)), let scheme = call.getString("scheme") else {
            call.reject("url and scheme are required")
            return
        }
        DispatchQueue.main.async { [self] in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [self] back, error in
                self.session = nil
                if let back = back {
                    call.resolve(["url": back.absoluteString])
                } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    call.reject("Sign-in was closed", "CANCELLED")
                } else {
                    call.reject(error?.localizedDescription ?? "Sign-in failed")
                }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("Couldn't open the sign-in window")
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}

/// Capacitor only finds plugins that come from npm packages; ours is registered here.
class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AuthSessionPlugin())
    }
}
