// The two WebAssembly image decoders the DICOM import starts on first use (codecs.ts). Each package's glue is an
// Emscripten factory: called with where its WebAssembly is, it resolves to the module, whose decoder class takes the
// encoded bytes into its own memory, decodes, and hands back the pixels and their frame.

interface CleoWasmDecoder {
  getEncodedBuffer(length: number): Uint8Array
  decode(): void
  readHeader?(): void
  getDecodedBuffer(): Uint8Array
  getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number; isSigned?: boolean }
  delete(): void
}

interface CleoWasmEncoder {
  getDecodedBuffer(frameInfo: { width: number; height: number; bitsPerSample: number; componentCount: number; isSigned?: boolean }): Uint8Array
  encode(): void
  getEncodedBuffer(): Uint8Array
  setNearLossless?(value: number): void
  setQuality?(lossless: boolean, compressionRatio: number): void
  delete(): void
}

type CleoWasmFactory = (module?: { locateFile?: (path: string, prefix: string) => string; wasmBinary?: ArrayBuffer | Uint8Array }) => Promise<{
  JpegLSDecoder?: new () => CleoWasmDecoder
  J2KDecoder?: new () => CleoWasmDecoder
  JpegLSEncoder?: new () => CleoWasmEncoder
  J2KEncoder?: new () => CleoWasmEncoder
}>

declare module '@cornerstonejs/codec-charls/decodewasmjs' { const factory: CleoWasmFactory; export default factory }
declare module '@cornerstonejs/codec-openjpeg/decodewasmjs' { const factory: CleoWasmFactory; export default factory }
declare module '@cornerstonejs/codec-charls/wasmjs' { const factory: CleoWasmFactory; export default factory }
declare module '@cornerstonejs/codec-openjpeg/wasmjs' { const factory: CleoWasmFactory; export default factory }
