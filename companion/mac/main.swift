import Cocoa
import WebKit
import CoreImage.CIFilterBuiltins
import Security

final class KoreanHarness: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    let state = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/DSH Korea")
    let embedded = Bundle.main.resourceURL?.appendingPathComponent("runtime")
    var bundled: Bool {
        guard let path = embedded?.appendingPathComponent("BUNDLED").path else { return false }
        return FileManager.default.fileExists(atPath: path)
    }
    var repo: URL {
        if bundled, let folder = embedded { return folder }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("deepseek-harness")
    }
    let downloads = URL(string: "https://github.com/hackerhoon/deepseek-harness/releases/latest")!
    var mainWindow: NSWindow!
    var web: WKWebView!
    var updateShortcut: Any?
    var child: Process?
    var pipe: Pipe?
    var lease: Pipe?
    var buffer = Data()
    var origin: URL?
    var quitting = false
    var restarting = false
    let label = NSTextField(labelWithString: "DSH 한국어를 시작하고 있습니다…")
    let progress = NSProgressIndicator()
    var tail: String { (try? String(contentsOf: state.appendingPathComponent("host"), encoding: .utf8))?.trimmingCharacters(in:.whitespacesAndNewlines) ?? "" }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = NSMenu()
        app.addItem(withTitle:"Android 앱 설치 및 연결…", action:#selector(phone), keyEquivalent:"p")
        app.addItem(withTitle:"다른 PC에서 연결…", action:#selector(otherComputer), keyEquivalent:"l")
        app.addItem(withTitle:"새로고침", action:#selector(refresh), keyEquivalent:"r")
        updateItem = app.addItem(withTitle:"업데이트 확인…", action:#selector(updateNow), keyEquivalent:"u")
        if !bundled {
            app.addItem(withTitle:"이전 버전으로 돌아가기…",action:#selector(rollback),keyEquivalent:"")
        }
        app.addItem(.separator())
        app.addItem(withTitle:"DSH 한국어 종료", action:#selector(NSApplication.terminate(_:)), keyEquivalent:"q")
        let rootItem = NSMenuItem();menu.addItem(rootItem);rootItem.submenu = app
        let edit = NSMenu(title:"편집")
        for (title, sel, key) in [("실행 취소","undo:","z"),("오려두기","cut:","x"),("복사","copy:","c"),("붙여넣기","paste:","v"),("전체 선택","selectAll:","a")] {
            edit.addItem(withTitle:title, action:NSSelectorFromString(sel), keyEquivalent:key)
        }
        let editItem = NSMenuItem();menu.addItem(editItem);editItem.submenu = edit
        NSApp.mainMenu = menu
        mainWindow = NSWindow(contentRect:NSRect(x:0,y:0,width:1190,height:810), styleMask:[.titled,.resizable,.closable,.miniaturizable], backing:.buffered, defer:false)
        // Match the physical U key too when a Korean input source is active.
        // Only observe this application's own window, before the rich text editor.
        updateShortcut = NSEvent.addLocalMonitorForEvents(matching:.keyDown) { [weak self] event in
            guard let self, event.window === self.mainWindow, self.mainWindow.attachedSheet == nil,
                  event.modifierFlags.intersection([.command, .control, .option, .shift]) == .command,
                  event.keyCode == 32 || event.charactersIgnoringModifiers?.lowercased() == "u" else {return event}
            if !event.isARepeat { self.updateNow() }
            return nil
        }
        mainWindow.title = "DSH 한국어"
        mainWindow.minSize = NSSize(width:620,height:450)
        mainWindow.setFrameAutosaveName("DSHKoreaMain")
        mainWindow.center()
        mainWindow.isReleasedWhenClosed=false
        mainWindow.delegate=self
        let content = mainWindow.contentView!
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent="DSHKorea/1.0"
        web=WKWebView(frame:content.bounds, configuration:config)
        web.autoresizingMask=[.width,.height];web.navigationDelegate=self;web.uiDelegate=self
        web.allowsBackForwardNavigationGestures=true;web.isHidden=true
        content.addSubview(web)
        label.font = .systemFont(ofSize:16,weight:.medium)
        label.alignment = .center;label.maximumNumberOfLines=3
        progress.style = .spinning;progress.startAnimation(nil)
        for view in [label as NSView,progress as NSView] {
            view.translatesAutoresizingMaskIntoConstraints=false
            content.addSubview(view)
            view.centerXAnchor.constraint(equalTo: content.centerXAnchor).isActive=true
        }
        label.centerYAnchor.constraint(equalTo:content.centerYAnchor,constant:18).isActive=true
        progress.bottomAnchor.constraint(equalTo:label.topAnchor,constant:-14).isActive=true
        mainWindow.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)
        start()
        let lastCheck = UserDefaults.standard.double(forKey:"lastReleaseCheck")
        if !bundled && Date().timeIntervalSince1970 - lastCheck > 86400 {
            UserDefaults.standard.set(Date().timeIntervalSince1970,forKey:"lastReleaseCheck")
            runUpdate(["check"],silent:true)
        }
    }
    var updateBusy = false
    var updateItem: NSMenuItem!
    @objc func updateNow() {
        if bundled { NSWorkspace.shared.open(downloads); return }
        runUpdate(["check"], silent:false)
    }
    @objc func rollback() {
        let box=NSAlert();box.messageText="이전 버전으로 돌아갈까요?"
        box.informativeText="다음 실행부터 이전 서버와 화면을 사용합니다. 진행 중인 작업과 대화 기록은 유지됩니다."
        box.addButton(withTitle:"취소");box.addButton(withTitle:"되돌리기")
        box.beginSheetModal(for:mainWindow){ choice in
            if choice == .alertSecondButtonReturn {self.runUpdate(["rollback"], silent:false)}
        }
    }
    func runUpdate(_ args:[String],silent:Bool) {
        guard !updateBusy else{return}
        updateBusy=true
        updateItem.title=args.first=="prepare" ? "버전 빌드 및 테스트 중…" : "업데이트 확인 중…"
        updateItem.isEnabled=false
        let task=Process()
        let brewPython="/opt/homebrew/bin/python3"
        task.executableURL=URL(fileURLWithPath:FileManager.default.isExecutableFile(atPath:brewPython) ? brewPython : "/usr/bin/python3")
        task.arguments=[repo.appendingPathComponent("companion/update.py").path]+args
        var env=ProcessInfo.processInfo.environment
        env["DSH_MAC_APP_PATH"]=Bundle.main.bundleURL.path
        task.environment=env
        let channel=Pipe();task.standardOutput=channel;task.standardError=FileHandle.nullDevice
        task.terminationHandler={ task in
            let raw=channel.fileHandleForReading.readDataToEndOfFile()
            let text=String(data:raw,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
            DispatchQueue.main.async {
                self.updateBusy=false
                self.updateItem.isEnabled=true
                let available=task.terminationStatus==0 && text.hasPrefix("AVAILABLE ")
                self.updateItem.title=available ? "새 버전 확인 및 업데이트…" : "업데이트 확인…"
                if silent {return}
                let box=NSAlert()
                let lines=text.components(separatedBy:"\n")
                if available, let rev=lines.first?.split(separator:" ").last {
                    box.messageText="업데이트가 준비되어 있습니다"
                    box.informativeText=lines.dropFirst().joined(separator:"\n")+"\n\n기존 DSH 한국어 앱을 유지한 채 제자리에서 업데이트합니다. 병합·빌드·검증이 모두 통과한 경우에만 적용됩니다."
                    box.addButton(withTitle:"나중에");box.addButton(withTitle:"검증하고 업데이트")
                    box.beginSheetModal(for:self.mainWindow){ reply in
                        if reply == .alertSecondButtonReturn {self.runUpdate(["prepare",String(rev)],silent:false)}
                    }
                } else if args.first == "prepare" && task.terminationStatus == 0 && !text.contains("Android 앱 제자리 업데이트 배포 완료") {
                    box.messageText="제자리 업데이트 완료"
                    box.informativeText=text.isEmpty ? "기존 DSH 한국어 앱을 업데이트했습니다. 지금 재시작하면 바로 적용됩니다." : text
                    box.addButton(withTitle:"나중에");box.addButton(withTitle:"지금 재시작")
                    box.beginSheetModal(for:self.mainWindow){ reply in
                        if reply == .alertSecondButtonReturn {self.relaunchInPlace()}
                    }
                } else {
                    box.messageText=task.terminationStatus==0 ? "DSH 업데이트" : "업데이트 확인 필요"
                    box.informativeText=text.isEmpty ? "업데이트 프로그램이 응답하지 않았습니다." : text
                    box.addButton(withTitle:"확인")
                    box.beginSheetModal(for:self.mainWindow)
                }
            }
        }
        do {try task.run()} catch {
            updateBusy=false;updateItem.title="업데이트 확인…";updateItem.isEnabled=true
            if !silent {let box=NSAlert();box.messageText="업데이트 프로그램을 열지 못했습니다.";box.beginSheetModal(for:mainWindow)}
        }
    }
    func relaunchInPlace() {
        let bundlePath = Bundle.main.bundleURL.path
        let pid = ProcessInfo.processInfo.processIdentifier
        let helper = Process()
        helper.executableURL = URL(fileURLWithPath: "/bin/sh")
        helper.arguments = [
            "-c",
            "pid=\"$1\"; app=\"$2\"; i=0; while kill -0 \"$pid\" 2>/dev/null && [ \"$i\" -lt 150 ]; do sleep 0.1; i=$((i+1)); done; sleep 0.4; /usr/bin/open \"$app\"",
            "_",
            String(pid),
            bundlePath,
        ]
        helper.standardInput = FileHandle.nullDevice
        helper.standardOutput = FileHandle.nullDevice
        helper.standardError = FileHandle.nullDevice
        do {
            try helper.run()
            restarting = true
            NSApp.terminate(nil)
        } catch {
            let box = NSAlert()
            box.messageText = "자동 재시작에 실패했습니다"
            box.informativeText = "⌘Q로 앱을 종료한 뒤 기존 DSH 한국어 앱을 다시 열어 주세요."
            box.addButton(withTitle: "확인")
            box.beginSheetModal(for: mainWindow)
        }
    }
    func start() {
        if child?.isRunning == true {return}
        let host = Process()
        host.executableURL = Bundle.main.url(forResource:"node",withExtension:nil)
        host.arguments=[repo.appendingPathComponent("companion/mac/host.mjs").path]
        let io = Pipe();let stdin=Pipe()
        host.standardOutput=io;host.standardInput=stdin;host.standardError=FileHandle.nullDevice
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = Bundle.main.resourcePath! + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        host.environment = env
        self.child=host;self.pipe=io;self.lease=stdin
        io.fileHandleForReading.readabilityHandler = { [weak self] file in
            let bytes=file.availableData
            if bytes.isEmpty { file.readabilityHandler=nil;return }
            DispatchQueue.main.async { self?.consume(bytes) }
        }
        host.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self=self, !self.quitting else {return}
                self.fail("실행을 마쳤습니다. 다른 창에서 실행 중인지 확인하고 ⌘R을 누르세요.")
            }
        }
        do {try host.run()} catch { fail("서버를 시작하지 못했습니다. 프로젝트와 실행 파일을 확인하세요.") }
    }
    func consume(_ data:Data){
        buffer.append(data)
        guard buffer.contains(10) else {return}
        defer {buffer.removeAll()}
        guard let str=String(data:buffer,encoding:.utf8), let url=URL(string:str.trimmingCharacters(in:.whitespacesAndNewlines)),
              url.port==18743, url.user==nil, url.password==nil,
              (url.scheme=="https" && [tail,"127.0.0.1"].contains(url.host ?? "")) ||
              (url.scheme=="http" && url.host=="127.0.0.1") else {return}
        origin = URL(string:url.scheme!+"://"+url.host!+":18743/")
        label.stringValue="세션을 불러오고 있습니다…"
        web.load(URLRequest(url:url))
    }
    func fail(_ message:String){
        web.isHidden=true;progress.isHidden=true;label.isHidden=false;label.stringValue=message
    }
    func webView(_ view:WKWebView,didFinish navigation:WKNavigation!){
        progress.isHidden=true;label.isHidden=true;view.isHidden=false
        mainWindow.makeFirstResponder(view)
    }
    func webView(_ view:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail("연결되지 않았습니다. Tailscale과 인증서를 확인하고 ⌘R을 누르세요. (\((error as NSError).code))") }
    }
    func webView(_ view:WKWebView,didReceive challenge:URLAuthenticationChallenge,completionHandler:@escaping (URLSession.AuthChallengeDisposition, URLCredential?)->Void){
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              challenge.protectionSpace.host == origin?.host, challenge.protectionSpace.port == 18743,
              let trust=challenge.protectionSpace.serverTrust,
              let data=try? Data(contentsOf:state.appendingPathComponent("root.der")),
              let root=SecCertificateCreateWithData(nil,data as CFData) else {completionHandler(.performDefaultHandling,nil);return}
        SecTrustSetAnchorCertificates(trust,[root] as CFArray)
        SecTrustSetAnchorCertificatesOnly(trust,true)
        if SecTrustEvaluateWithError(trust,nil){completionHandler(.useCredential,URLCredential(trust:trust))}
        else {completionHandler(.cancelAuthenticationChallenge,nil)}
    }
    func webView(_ view:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        guard let url=action.request.url else {decisionHandler(.cancel);return}
        if (origin != nil && url.host==origin?.host && url.scheme==origin?.scheme && url.port==18743) || url.scheme=="blob" || url.scheme=="about" {
            decisionHandler(.allow);return
        }
        if action.navigationType == .linkActivated && url.scheme=="https"{NSWorkspace.shared.open(url)}
        decisionHandler(.cancel)
    }
    func webView(_ view:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        let a=NSAlert();a.messageText=message
        a.addButton(withTitle:"취소");a.addButton(withTitle:message.contains("삭제") ? "삭제" : "확인")
        a.beginSheetModal(for:mainWindow) { response in completionHandler(response == .alertSecondButtonReturn) }
    }
    func webView(_ view:WKWebView,runJavaScriptAlertPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping()->Void){
        let a=NSAlert();a.messageText=message;a.addButton(withTitle:"확인")
        a.beginSheetModal(for:mainWindow) { _ in completionHandler() }
    }
    func webView(_ view:WKWebView,runOpenPanelWith p:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void){
        let picker=NSOpenPanel();picker.allowsMultipleSelection=p.allowsMultipleSelection;picker.canChooseDirectories=p.allowsDirectories
        picker.beginSheetModal(for:mainWindow){result in completionHandler(result == .OK ? picker.urls : nil)}
    }
    @objc func refresh(){
        if child?.isRunning != true {label.stringValue="다시 연결 중…";start()}
        else if let url=origin{web.load(URLRequest(url:url))}
    }
    @objc func otherComputer(){
        let box=NSAlert()
        box.messageText="다른 PC에서 연결"
        let direct = origin?.host == tail && !tail.isEmpty
        var copy: String?
        if direct, let address = origin?.absoluteString {
            copy=address
            box.informativeText="두 기기에서 Tailscale을 연결하세요. 다른 PC의 브라우저에서 아래 주소를 열고 페어링을 요청한 뒤 Mac 설정 → 원격 연결에서 코드를 확인하세요. 사설 인증서를 사용하는 경우 신뢰할 수 있는 경로로 공개 루트 인증서를 전달하고 확인하세요.\n\n"+address
        } else if origin?.scheme=="http" {
            copy="tailscale serve --https=8443 http://127.0.0.1:18743"
            box.informativeText="Mac 터미널에서 아래 명령을 실행하고 표시되는 HTTPS 주소를 같은 Tailscale 네트워크의 PC에서 여세요. Mac 설정 → 원격 연결에서 페어링 코드를 확인하세요. 공유를 마치면 터미널에서 Control-C를 누르세요.\n\n"+copy!
        } else {
            box.informativeText="Mac 서버가 준비되었는지, Tailscale이 연결되어 있는지 확인하세요."
        }
        box.addButton(withTitle:"닫기")
        if copy != nil { box.addButton(withTitle:direct ? "주소 복사" : "공유 명령 복사") }
        if direct { box.addButton(withTitle:"공개 인증서 보기") }
        box.beginSheetModal(for:mainWindow) { choice in
            if choice == .alertSecondButtonReturn, let value=copy {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType:.string)
            } else if choice == .alertThirdButtonReturn {
                NSWorkspace.shared.activateFileViewerSelecting([self.state.appendingPathComponent("root.crt")])
            }
        }
    }
    @objc func phone(){
        if bundled && (tail.isEmpty || !FileManager.default.fileExists(atPath:state.appendingPathComponent("dsh-ko.apk").path)) {
            NSWorkspace.shared.open(downloads)
            return
        }
        let a=NSAlert()
        a.messageText="Android 앱 설치 및 업데이트"
        if origin?.host != tail {
            a.informativeText="두 기기의 Tailscale을 연결하고 Mac 앱을 다시 실행하세요."
        } else {
            let location="http://"+tail+":18744/"
            a.informativeText="Tailscale을 켠 휴대폰으로 아래 설치용 QR을 스캔하세요. 기존 앱은 삭제하지 않고 업데이트할 수 있습니다. 첫 연결은 앱에서 요청하고 Mac의 설정 → 원격 연결에서 코드를 확인하세요.\n\n"+location
            let qr=CIFilter.qrCodeGenerator();qr.message=Data(location.utf8)
            if let img=qr.outputImage?.transformed(by:CGAffineTransform(scaleX:6,y:6)),let cg=CIContext().createCGImage(img, from:img.extent) {
                let box=NSView(frame:NSRect(x:0,y:0,width:260,height:260));box.wantsLayer=true;box.layer?.backgroundColor=NSColor.white.cgColor
                let v=NSImageView(frame:NSRect(x:19,y:19,width:222,height:222))
                v.image=NSImage(cgImage:cg,size:v.frame.size);box.addSubview(v);a.accessoryView=box
            }
        }
        a.addButton(withTitle:"닫기");a.beginSheetModal(for:mainWindow)
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        mainWindow.makeKeyAndOrderFront(nil);return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !restarting, child?.isRunning == true else { return .terminateNow }
        guard mainWindow.attachedSheet == nil else { return .terminateCancel }
        mainWindow.makeKeyAndOrderFront(nil)
        let box = NSAlert()
        box.messageText = "하네스를 종료할까요?"
        box.informativeText = "종료하면 진행 중인 작업과 휴대폰 연결이 중단될 수 있습니다. 창만 닫으면 서버는 계속 실행됩니다."
        box.addButton(withTitle: "계속 실행")
        box.addButton(withTitle: "서버 종료")
        box.buttons.first?.keyEquivalent = "\r"
        return box.runModal() == .alertSecondButtonReturn ? .terminateNow : .terminateCancel
    }
    func applicationWillTerminate(_ notification:Notification){
        if let updateShortcut { NSEvent.removeMonitor(updateShortcut) }
        quitting=true
        lease?.fileHandleForWriting.closeFile()
    }
}
let application=NSApplication.shared
let delegate=KoreanHarness()
application.setActivationPolicy(.regular)
application.delegate=delegate
application.run()
