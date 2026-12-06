package org.mochiapps.glasses.shared

/** Both peers opt in to this exact profile before binary video packets can be sent. */
object VideoProtocol {
    const val WIDTH = 640
    const val HEIGHT = 480
    const val FPS = 15
    const val BIT_RATE = 300_000
    const val HD_CAPABILITY = "avcPreview720pV1"
    const val HD_WIDTH = 1280
    const val HD_HEIGHT = 720
    const val HD_BIT_RATE = 1_000_000
    const val MAX_PACKET = 512 * 1024
}
