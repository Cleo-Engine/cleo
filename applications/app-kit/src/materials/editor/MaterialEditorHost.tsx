import { createContext, useContext, type ReactNode } from 'react';
import type { ModelNode } from 'cleo';

// What the shared material editor (MaterialEditor.tsx, TextureSlotPicker.tsx) needs from the app it runs in: its
// event bus (texture and scene changes are announced on it), how an image becomes a texture, and the custom-shader
// editor where the app has one. Studio provides its own bus, its atlas import and its shader editor; the Creator
// its bus and an upload that keeps the image with the Material asset being edited.

/** A video a texture slot can show: its picture is the texture `video:<id>` (engine core/assets/videoSources.ts). */
export interface MaterialEditorVideo {
  id: string;
  name: string;
  /** A small frame of it, as a data URL. */
  thumbnail?: string | null;
}

/** The part of an app's event bus the editor uses. */
export interface MaterialEditorBus {
  emit(event: string, ...args: unknown[]): unknown;
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
}

export interface MaterialEditorHostValue {
  bus: MaterialEditorBus;
  /**
   * Make a texture of an image file (decoded, its bytes kept); resolves to its id, or null when it could not be
   * read. Absent: the texture picker offers no upload.
   */
  upload?: (file: File) => Promise<string | null>;
  /** The custom (shader) material's editor, where the app has one; absent, a custom material shows only its type. */
  renderCustom?: (node: ModelNode, submesh: number) => ReactNode;
  /** The app's videos, offered by the texture picker as `video:<id>` (Studio's video assets). Absent: none. */
  videos?: readonly MaterialEditorVideo[];
}

const Host = createContext<MaterialEditorHostValue | null>(null);

export function MaterialEditorHost({ value, children }: { value: MaterialEditorHostValue; children: ReactNode }) {
  return <Host.Provider value={value}>{children}</Host.Provider>;
}

/** The host the editor runs in. */
export function useMaterialEditorHost(): MaterialEditorHostValue {
  const host = useContext(Host);
  if (!host) throw new Error('The material editor needs a MaterialEditorHost above it');
  return host;
}
