// An image's pixels as stored, its colour kept under zero alpha, for the publish encoder (ktx2Textures.ts). It runs in
// the project worker, where there is no engine and so no RHI device: it reads through a WebGL 2 context of its own, the
// one place in Studio that does (tests/helpers/rhiBoundary.ts allows this file and no other).

/**
 * A bitmap's RGBA8 rows, top-down, its colour kept where alpha is 0. Read through WebGL 2 with premultiplication off:
 * a 2D canvas stores premultiplied colour, so it would zero the RGB of every transparent texel, which a normal map
 * with a mask in alpha, or a six-way lighting map, keeps data in. The 2D canvas is only the fallback.
 */
export function pixelsOf(bitmap: ImageBitmap, width: number, height: number): Uint8Array | null {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext | null
  if (gl) {
    const texture = gl.createTexture()
    const framebuffer = gl.createFramebuffer()
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        const rgba = new Uint8Array(width * height * 4)
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        if (gl.getError() === gl.NO_ERROR) return rgba
      }
    } finally {
      gl.deleteFramebuffer(framebuffer)
      gl.deleteTexture(texture)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(bitmap, 0, 0)
  const data = context.getImageData(0, 0, width, height).data
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}
