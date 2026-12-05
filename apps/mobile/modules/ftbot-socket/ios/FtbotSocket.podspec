Pod::Spec.new do |s|
  s.name           = 'FtbotSocket'
  s.version        = '0.1.0'
  s.summary        = 'A WebSocket without an Origin header, for FTbot phone sessions'
  s.description    = 'URLSessionWebSocketTask bridged to JavaScript for FTbot end-to-end encrypted sessions.'
  s.author         = 'FTbot'
  s.homepage       = 'https://github.com/jihan-socool/FTbot'
  s.license        = 'Apache-2.0'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
end
