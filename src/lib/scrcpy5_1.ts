import { AdbScrcpyOptions3_3_3 } from "@yume-chan/adb-scrcpy";
import type { AdbScrcpyClientOptions } from "@yume-chan/adb-scrcpy";
import type {
  ScrcpyMediaStreamPacket,
  ScrcpyOptions3_3_3,
  ScrcpyVideoStream,
  ScrcpyVideoStreamMetadata,
} from "@yume-chan/scrcpy";
import { ScrcpyVideoCodecId } from "@yume-chan/scrcpy";
import {
  BufferedReadableStream,
  ReadableStream,
  TransformStream,
} from "@yume-chan/stream-extra";
import { decodeUtf8, type AsyncExactReadable } from "@yume-chan/struct";

const PACKET_FLAG_SESSION_HIGH = 0x80000000;
const PACKET_FLAG_CONFIG = 1n << 62n;
const PACKET_FLAG_KEY_FRAME = 1n << 61n;

export const CONTROL_MSG_TYPE_RESIZE_DISPLAY = 21;

export interface ScrcpyOptions5_1Init<CaptureVideo extends boolean = true>
  extends ScrcpyOptions3_3_3.Init<CaptureVideo> {
  flexDisplay?: boolean;
  onSessionSize?: (width: number, height: number, isClientResize: boolean) => void;
}

/**
 * Encodes scrcpy 5.1's TYPE_RESIZE_DISPLAY control message:
 * [type: u8 (21), width: u16 BE, height: u16 BE]
 */
export function createResizeDisplayMessage(width: number, height: number): Uint8Array {
  const buffer = new Uint8Array(5);
  const view = new DataView(buffer.buffer);
  view.setUint8(0, CONTROL_MSG_TYPE_RESIZE_DISPLAY);
  view.setUint16(1, Math.max(1, Math.min(65535, Math.round(width))), false);
  view.setUint16(3, Math.max(1, Math.min(65535, Math.round(height))), false);
  return buffer;
}

function toCodecId(codec: string): ScrcpyVideoCodecId {
  switch (codec) {
    case "h264":
      return ScrcpyVideoCodecId.H264;
    case "h265":
      return ScrcpyVideoCodecId.H265;
    case "av1":
      return ScrcpyVideoCodecId.AV1;
    default:
      throw new Error(`Unknown video codec: ${codec}`);
  }
}

export class AdbScrcpyOptions5_1<
  CaptureVideo extends boolean = true,
> extends AdbScrcpyOptions3_3_3<CaptureVideo> {
  readonly flexDisplay: boolean;
  readonly onSessionSize?: (
    width: number,
    height: number,
    isClientResize: boolean,
  ) => void;

  constructor(
    init: ScrcpyOptions5_1Init<CaptureVideo>,
    clientOptions?: AdbScrcpyClientOptions,
  ) {
    const { flexDisplay = true, onSessionSize, ...baseInit } = init;
    super(baseInit, { version: "5.1", ...clientOptions });
    this.flexDisplay = flexDisplay;
    this.onSessionSize = onSessionSize;

    // When clipboardAutosync is false, @yume-chan/scrcpy omits parsers for
    // TYPE_CLIPBOARD (0) and TYPE_ACK_CLIPBOARD (1). If scrcpy-server still
    // emits either message, AdbScrcpyClient.#parseDeviceMessages throws and
    // cancels the entire bidirectional control stream (closing the WebSocket).
    if (this.value.control) {
      const existing = this.deviceMessageParsers.parsers;
      if (!existing[0]) {
        this.deviceMessageParsers.add({
          id: 0,
          async parse(_id: number, stream: AsyncExactReadable): Promise<undefined> {
            const lenBytes = await stream.readExactly(4);
            const len = new DataView(
              lenBytes.buffer,
              lenBytes.byteOffset,
              lenBytes.byteLength,
            ).getUint32(0, false);
            if (len > 0) {
              await stream.readExactly(len);
            }
          },
          close() {},
          error() {},
        });
      }
      if (!existing[1]) {
        this.deviceMessageParsers.add({
          id: 1,
          async parse(_id: number, stream: AsyncExactReadable): Promise<undefined> {
            await stream.readExactly(8);
          },
          close() {},
          error() {},
        });
      }
    }
  }

  override serialize(): string[] {
    const args = super.serialize();
    if (this.flexDisplay) {
      args.push("flex_display=true");
    }
    return args;
  }

  override async parseVideoStreamMetadata(
    stream: ReadableStream<Uint8Array>,
  ): Promise<ScrcpyVideoStream> {
    if (!this.value.sendDeviceMeta && !this.value.sendCodecMeta) {
      return {
        stream,
        metadata: { codec: toCodecId(this.value.videoCodec) },
      };
    }

    const buffered = new BufferedReadableStream(stream);
    let deviceName: string | undefined;

    if (this.value.sendDeviceMeta) {
      const nameBytes = await buffered.readExactly(64);
      const zeroIndex = nameBytes.indexOf(0);
      deviceName = decodeUtf8(
        zeroIndex === -1 ? nameBytes : nameBytes.subarray(0, zeroIndex),
      );
    }

    let codec: ScrcpyVideoCodecId;
    if (this.value.sendCodecMeta) {
      // scrcpy 5.x writes only the 4-byte codec ID in writeVideoHeader();
      // width & height arrive in the 12-byte writeSessionMeta packet.
      const codecBytes = await buffered.readExactly(4);
      const view = new DataView(
        codecBytes.buffer,
        codecBytes.byteOffset,
        codecBytes.byteLength,
      );
      codec = view.getUint32(0, false) as ScrcpyVideoCodecId;
    } else {
      codec = toCodecId(this.value.videoCodec);
    }

    const metadata: ScrcpyVideoStreamMetadata = {
      deviceName,
      codec,
    };

    return {
      stream: buffered.release(),
      metadata,
    };
  }

  override createMediaStreamTransformer(): TransformStream<
    Uint8Array,
    ScrcpyMediaStreamPacket
  > {
    if (!this.value.sendFrameMeta) {
      return new TransformStream<Uint8Array, ScrcpyMediaStreamPacket>({
        transform(chunk, controller) {
          controller.enqueue({
            type: "data",
            data: chunk,
          });
        },
      });
    }

    let buffer: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    const onSessionSize = this.onSessionSize;

    return new TransformStream<Uint8Array, ScrcpyMediaStreamPacket>({
      transform(chunk, controller) {
        if (buffer.byteLength === 0) {
          buffer = chunk;
        } else {
          const merged = new Uint8Array(buffer.byteLength + chunk.byteLength);
          merged.set(buffer, 0);
          merged.set(chunk, buffer.byteLength);
          buffer = merged;
        }

        let offset = 0;
        while (buffer.byteLength - offset >= 12) {
          const view = new DataView(
            buffer.buffer,
            buffer.byteOffset + offset,
            buffer.byteLength - offset,
          );

          const word0 = view.getUint32(0, false);
          if ((word0 & PACKET_FLAG_SESSION_HIGH) !== 0) {
            const isClientResize = (word0 & 1) !== 0;
            const width = view.getUint32(4, false);
            const height = view.getUint32(8, false);
            offset += 12;
            onSessionSize?.(width, height, isClientResize);
            continue;
          }

          const packetSize = view.getUint32(8, false);
          if (buffer.byteLength - offset < 12 + packetSize) {
            break;
          }

          const ptsAndFlags = view.getBigUint64(0, false);
          const payload = buffer.slice(offset + 12, offset + 12 + packetSize);
          offset += 12 + packetSize;

          if ((ptsAndFlags & PACKET_FLAG_CONFIG) !== 0n) {
            controller.enqueue({
              type: "configuration",
              data: payload,
            });
          } else if ((ptsAndFlags & PACKET_FLAG_KEY_FRAME) !== 0n) {
            controller.enqueue({
              type: "data",
              keyframe: true,
              pts: ptsAndFlags & ~PACKET_FLAG_KEY_FRAME,
              data: payload,
            });
          } else {
            controller.enqueue({
              type: "data",
              keyframe: false,
              pts: ptsAndFlags,
              data: payload,
            });
          }
        }

        if (offset > 0) {
          buffer = offset === buffer.byteLength ? new Uint8Array(0) : buffer.slice(offset);
        }
      },
    });
  }
}
