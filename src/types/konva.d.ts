declare module 'konva' {
  namespace Konva {
    class Stage {
      constructor(config: any);
      width(val?: number): number;
      height(val?: number): number;
      toDataURL(config?: any): string;
      destroy(): void;
      on(event: string, handler: any): void;
      getPointerPosition(): { x: number; y: number } | null;
      add(node: any): void;
    }
    class Layer {
      constructor();
      destroyChildren(): void;
      add(shape: any): void;
      batchDraw(): void;
    }
    class Line {
      constructor(config: any);
    }
    class Rect {
      constructor(config: any);
    }
    class Circle {
      constructor(config: any);
    }
  }
  const Konva: any;
  export default Konva;
}

declare module 'livekit-client' {
  export class Room {
    constructor(config?: any);
    on(event: string, handler: any): this;
    connect(url: string, token: string): Promise<void>;
    disconnect(): Promise<void>;
    localParticipant: any;
    remoteParticipants: Map<string, any>;
  }
  export const RoomEvent: any;
  export const Track: any;
  export const VideoPresets: any;
  export class LocalVideoTrack {
    constructor(track: any);
  }
  export type Participant = any;
  export type RemoteParticipant = any;
  export type RemoteTrackPublication = any;
  export type LocalParticipant = any;
}
