// Compresse une vidéo de recette pour l'appli (H.264, 960 px sur le grand côté, ~1,2 Mb/s, son AAC 64 kb/s).
// Un reel d'une minute pèse ~10 Mo. Rien à installer (AVFoundation d'Apple).
// Usage : swift scripts/compresser-video.swift <entrée> <sortie.mp4> [débit vidéo en kb/s, défaut 1200]
import AVFoundation

let a = CommandLine.arguments
guard a.count >= 3 else { print("Usage : swift scripts/compresser-video.swift <entrée> <sortie.mp4> [kb/s]"); exit(1) }
let entree = URL(fileURLWithPath: a[1]), sortie = URL(fileURLWithPath: a[2])
let debit = (a.count > 3 ? Int(a[3]) ?? 1200 : 1200) * 1000
try? FileManager.default.removeItem(at: sortie)

let asset = AVURLAsset(url: entree)
let sem = DispatchSemaphore(value: 0)
var pistesV: [AVAssetTrack] = [], pistesA: [AVAssetTrack] = []
var taille = CGSize.zero, transfo = CGAffineTransform.identity
Task {
  pistesV = (try? await asset.loadTracks(withMediaType: .video)) ?? []
  pistesA = (try? await asset.loadTracks(withMediaType: .audio)) ?? []
  if let v = pistesV.first {
    taille = (try? await v.load(.naturalSize)) ?? .zero
    transfo = (try? await v.load(.preferredTransform)) ?? .identity
  }
  sem.signal()
}
sem.wait()
guard let pv = pistesV.first, taille != .zero else { print("Pas de piste vidéo"); exit(1) }

// Taille de sortie : 960 px sur le grand côté, dimensions paires.
let k = min(1, 960 / max(taille.width, taille.height))
func pair(_ x: CGFloat) -> Int { Int((x * k / 2).rounded()) * 2 }
let w = pair(taille.width), h = pair(taille.height)

let lecteur = try AVAssetReader(asset: asset)
let sortieV = AVAssetReaderTrackOutput(track: pv, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
lecteur.add(sortieV)
var sortieA: AVAssetReaderTrackOutput? = nil
if let pa = pistesA.first {
  let o = AVAssetReaderTrackOutput(track: pa, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM])
  lecteur.add(o); sortieA = o
}

let ecrivain = try AVAssetWriter(outputURL: sortie, fileType: .mp4)
ecrivain.shouldOptimizeForNetworkUse = true
let entreeV = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
  AVVideoScalingModeKey: AVVideoScalingModeResizeAspect,
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: debit, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]
])
entreeV.transform = transfo
entreeV.expectsMediaDataInRealTime = false
ecrivain.add(entreeV)
var entreeA: AVAssetWriterInput? = nil
if sortieA != nil {
  let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVNumberOfChannelsKey: 2, AVSampleRateKey: 44100, AVEncoderBitRateKey: 64000])
  i.expectsMediaDataInRealTime = false
  ecrivain.add(i); entreeA = i
}

lecteur.startReading()
ecrivain.startWriting()
ecrivain.startSession(atSourceTime: .zero)

let groupe = DispatchGroup()
func pomper(_ entree: AVAssetWriterInput, _ source: AVAssetReaderTrackOutput, _ file: String) {
  groupe.enter()
  entree.requestMediaDataWhenReady(on: DispatchQueue(label: file)) {
    while entree.isReadyForMoreMediaData {
      if let b = source.copyNextSampleBuffer() { entree.append(b) }
      else { entree.markAsFinished(); groupe.leave(); return }
    }
  }
}
pomper(entreeV, sortieV, "video")
if let ea = entreeA, let sa = sortieA { pomper(ea, sa, "audio") }
groupe.wait()
let fin = DispatchSemaphore(value: 0)
ecrivain.finishWriting { fin.signal() }
fin.wait()
if ecrivain.status != .completed { print("Échec : \(ecrivain.error?.localizedDescription ?? "?")"); exit(1) }
let octets = (try? FileManager.default.attributesOfItem(atPath: sortie.path)[.size] as? Int) ?? 0
print("✓ \(sortie.lastPathComponent) : \(w)×\(h), \(octets / 1_000_000) Mo")
