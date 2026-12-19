import SwiftUI
import WebKit

#if os(iOS)
struct LiveCalls: UIViewRepresentable {
    let stars: Bool
    let visible: Bool

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var visible = false
        var loaded = false
        let origin = URL(string: NetworkService.origin)

        func trusted(_ url: URL?) -> Bool {
            guard let url, let origin else { return false }
            return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
                && url.path == "/calls" && (url.scheme == "https" || url.host == "localhost")
        }

        func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(trusted(action.request.url) ? .allow : .cancel)
        }

        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            loaded = trusted(view.url)
            sync(view)
        }

        func sync(_ view: WKWebView) {
            guard loaded, trusted(view.url) else { return }
            if visible, let token = NetworkService.shared.authToken {
                view.callAsyncJavaScript("await window.startCalls(token)", arguments: ["token": token],
                                         in: nil, in: .page, completionHandler: nil)
            } else {
                view.evaluateJavaScript("window.stopCalls?.()")
            }
        }

        func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(visible && frame.isMainFrame && trusted(frame.request.url) ? .prompt : .deny)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        if let url = URL(string: NetworkService.origin + "/calls#" + (stars ? "stars" : "match")) {
            view.load(URLRequest(url: url))
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard visible != context.coordinator.visible else { return }
        context.coordinator.visible = visible
        context.coordinator.sync(view)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.visible = false
        coordinator.sync(view)
    }
}
#else
struct LiveCalls: View {
    let stars: Bool
    let visible: Bool
    var body: some View { Text("Open the iOS app to use calling.") }
}
#endif
