// A WebSocket for FTbot's encrypted phone connection. React Native's own WebSocket always sends an Origin header, which
// the computer and the relay refuse (a web page must not be able to dial them), so this one uses URLSessionWebSocketTask,
// which sends none. Bytes cross the bridge as base64; the records are at most 64 KiB, so that costs little.
import ExpoModulesCore
import Foundation
import Network

final class FtbotSocketConnection: NSObject, URLSessionWebSocketDelegate {
  let id: String
  private weak var module: FtbotSocketModule?
  private var session: URLSession?
  private var task: URLSessionWebSocketTask?
  private let lock = NSLock()
  private var pending = 0
  private var finished = false

  init(id: String, module: FtbotSocketModule) {
    self.id = id
    self.module = module
  }

  var bufferedAmount: Int {
    lock.lock(); defer { lock.unlock() }
    return pending
  }

  func start(url: URL, subprotocol: String) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 15
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    let task = session.webSocketTask(with: url, protocols: [subprotocol])
    task.maximumMessageSize = 4 * 1024 * 1024
    self.session = session
    self.task = task
    task.resume()
  }

  func send(_ data: Data) { enqueue(.data(data), size: data.count) }

  func sendText(_ text: String) { enqueue(.string(text), size: text.utf8.count) }

  private func enqueue(_ message: URLSessionWebSocketTask.Message, size: Int) {
    guard let task else { return }
    lock.lock(); pending += size; lock.unlock()
    task.send(message) { [weak self] error in
      guard let self else { return }
      self.lock.lock(); self.pending -= size; self.lock.unlock()
      if error != nil { self.finish(code: 1006) }
    }
  }

  func close(code: Int, reason: String?) {
    let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure
    task?.cancel(with: closeCode, reason: reason?.data(using: .utf8))
    // A close this side starts may end without a delegate call; the app still hears the close it asked for.
    DispatchQueue.global().asyncAfter(deadline: .now() + 1) { [weak self] in self?.finish(code: code) }
  }

  private func receive() {
    task?.receive { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(let message):
        switch message {
        case .data(let data):
          self.module?.emitMessage(id: self.id, base64: data.base64EncodedString(), binary: true)
        case .string(let text):
          self.module?.emitMessage(id: self.id, base64: Data(text.utf8).base64EncodedString(), binary: false)
        @unknown default:
          break
        }
        self.receive()
      case .failure:
        // The delegate reports the close and its code.
        break
      }
    }
  }

  private func finish(code: Int) {
    lock.lock()
    if finished { lock.unlock(); return }
    finished = true
    lock.unlock()
    NSLog("FtbotSocket %@ closed with %d", id, code)
    module?.emitClose(id: id, code: code)
    session?.invalidateAndCancel()
    module?.forget(id: id)
  }

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
    NSLog("FtbotSocket %@ open (%@)", id, `protocol` ?? "no subprotocol")
    module?.emitOpen(id: id)
    receive()
  }

  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
    finish(code: closeCode.rawValue)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let error { NSLog("FtbotSocket %@ failed: %@", id, error.localizedDescription) }
    if let webSocket = task as? URLSessionWebSocketTask, webSocket.closeCode != .invalid {
      finish(code: webSocket.closeCode.rawValue)
    } else {
      finish(code: 1006)
    }
  }
}

public class FtbotSocketModule: Module {
  private var connections: [String: FtbotSocketConnection] = [:]
  private let lock = NSLock()
  private var pathMonitor: NWPathMonitor?

  public func definition() -> ModuleDefinition {
    Name("FtbotSocket")

    Events("onOpen", "onMessage", "onClose", "onNetwork")

    Function("watchNetwork") {
      self.lock.lock(); defer { self.lock.unlock() }
      if self.pathMonitor != nil { return }
      let monitor = NWPathMonitor()
      monitor.pathUpdateHandler = { [weak self] path in
        self?.sendEvent("onNetwork", [
          "online": path.status == .satisfied,
          "wifi": path.usesInterfaceType(.wifi),
          "cellular": path.usesInterfaceType(.cellular),
        ])
      }
      monitor.start(queue: DispatchQueue(label: "ftbot.network"))
      self.pathMonitor = monitor
    }

    Function("connect") { (id: String, url: String, subprotocol: String) in
      guard let target = URL(string: url), target.scheme == "ws" || target.scheme == "wss" else {
        self.emitClose(id: id, code: 1006)
        return
      }
      let connection = FtbotSocketConnection(id: id, module: self)
      self.lock.lock(); self.connections[id] = connection; self.lock.unlock()
      connection.start(url: target, subprotocol: subprotocol)
    }

    Function("send") { (id: String, base64: String) in
      guard let data = Data(base64Encoded: base64) else { return }
      self.connection(id)?.send(data)
    }

    Function("sendText") { (id: String, text: String) in
      self.connection(id)?.sendText(text)
    }

    Function("close") { (id: String, code: Int, reason: String) in
      self.connection(id)?.close(code: code, reason: reason.isEmpty ? nil : reason)
    }

    // Diagnostics: JavaScript's console and uncaught errors, in the system log (Console.app, `log stream`).
    Function("log") { (message: String) in
      NSLog("FtbotJS %@", message)
    }

    Function("bufferedAmount") { (id: String) -> Int in
      self.connection(id)?.bufferedAmount ?? 0
    }
  }

  private func connection(_ id: String) -> FtbotSocketConnection? {
    lock.lock(); defer { lock.unlock() }
    return connections[id]
  }

  func forget(id: String) {
    lock.lock(); connections[id] = nil; lock.unlock()
  }

  func emitOpen(id: String) { sendEvent("onOpen", ["id": id]) }

  func emitMessage(id: String, base64: String, binary: Bool) {
    sendEvent("onMessage", ["id": id, "data": base64, "binary": binary])
  }

  func emitClose(id: String, code: Int) { sendEvent("onClose", ["id": id, "code": code]) }
}
