import AppKit
import WebKit

// Run the supplied regression scenario in an isolated WebKit view without taking focus.
final class Probe: NSObject, WKNavigationDelegate {
    let script = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        view.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                print(value)
                exit(0)
            case .failure(let error):
                print(error)
                exit(1)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let probe = Probe()
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
if CommandLine.arguments.contains("--run-hidden-layout") {
    // Hidden WebKit windows suspend animation frames.
    let script = WKUserScript(source: "window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 1);",
                              injectionTime: .atDocumentStart, forMainFrameOnly: true)
    configuration.userContentController.addUserScript(script)
}
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: configuration)
let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = view
view.navigationDelegate = probe
let request = URLRequest(url: URL(string: CommandLine.arguments[1])!)
if let token = ProcessInfo.processInfo.environment["WX_PACKAGED_COOKIE"], !token.isEmpty {
    let cookie = HTTPCookie(properties: [.name:"wxdesktop", .value:token, .domain:"127.0.0.1", .path:"/"])!
    configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { view.load(request) }
} else {
    view.load(request)
}
app.run()
